use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};

pub const STAGING_HOMESERVER: &str = "ufibwbmed6jeq9k4p583go95wofakh9fwpp4k734trq79pd9u1uy";
pub const PRODUCTION_HOMESERVER: &str = "8um71us3fyw6h8wbcxb5ar3rwusy1a6u49956ikzojg3gcwd1dty";
/// Fixed homeserver key of a local `pubky-testnet`.
pub const TESTNET_HOMESERVER: &str = "8pinxxgqs41n4aididenw5apqp1urfmzdztr8jt4abrkdn435ewo";
pub const DEFAULT_REMOTE_PATH: &str = "/priv/pubkeychain/vault.kdbx";
pub const CLIENT_ID: &str = "pubkeychain";

/// Root directory for pkc state. `PKC_HOME` overrides the default `~/.config/pkc`.
pub fn home() -> Result<PathBuf> {
    if let Some(dir) = std::env::var_os("PKC_HOME") {
        return Ok(PathBuf::from(dir));
    }
    let base = dirs::home_dir().context("cannot resolve home directory")?;
    Ok(base.join(".config").join("pkc"))
}

pub fn ensure_private_dir(dir: &Path) -> Result<()> {
    std::fs::create_dir_all(dir).with_context(|| format!("create {}", dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// Write a file readable only by the owner, replacing it atomically.
pub fn write_private(path: &Path, data: &[u8]) -> Result<()> {
    use rand::RngCore;
    if let Some(parent) = path.parent() {
        ensure_private_dir(parent)?;
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let mut nonce = [0u8; 8];
    rand::rngs::OsRng.fill_bytes(&mut nonce);
    let tmp = path.with_file_name(format!(
        ".{name}.{}.{}.tmp-pkc",
        std::process::id(),
        hex::encode(nonce)
    ));
    let write_res = (|| -> Result<()> {
        use std::io::Write;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts
            .open(&tmp)
            .with_context(|| format!("write {}", tmp.display()))?;
        f.write_all(data)?;
        f.sync_all()?;
        Ok(())
    })();
    if let Err(e) = write_res {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    if let Err(e) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e).with_context(|| format!("replace {}", path.display()));
    }
    Ok(())
}

/// Advisory exclusive lock file next to a vault so concurrent processes never race on disk writes.
pub struct FileLock {
    _file: std::fs::File,
}

impl FileLock {
    pub fn acquire(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            ensure_private_dir(parent)?;
        }
        let mut opts = std::fs::OpenOptions::new();
        opts.read(true).write(true).create(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let file = opts
            .open(path)
            .with_context(|| format!("open lock {}", path.display()))?;
        #[cfg(unix)]
        {
            use std::os::unix::io::AsRawFd;
            // SAFETY: file is an open, valid fd; LOCK_EX blocks until acquired.
            let rc = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX) };
            if rc != 0 {
                return Err(std::io::Error::last_os_error())
                    .with_context(|| format!("lock {}", path.display()));
            }
        }
        Ok(Self { _file: file })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum IdentityKind {
    /// pkc holds the identity secret key (created here or restored from a recovery phrase/file).
    Key,
    /// pkc holds only a Pubky Ring-approved grant session (no secret key on this machine).
    Grant,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Config {
    /// Homeserver public key: a preset name (`staging`, `production`) or a z-base-32 key.
    pub homeserver: String,
    /// Path of the vault on the homeserver.
    #[serde(default = "default_remote_path")]
    pub remote_path: String,
    /// Local working copy of the vault.
    pub vault_path: PathBuf,
    /// Optional KeePass key file.
    #[serde(default)]
    pub keyfile: Option<PathBuf>,
    /// User's pubky (z-base-32), filled once an identity exists.
    #[serde(default)]
    pub pubky: Option<String>,
    #[serde(default)]
    pub identity: Option<IdentityKind>,
    /// Push to the homeserver automatically after each local write.
    #[serde(default = "yes")]
    pub auto_sync: bool,
    /// Agent daemon idle timeout, in seconds.
    #[serde(default = "default_ttl")]
    pub unlock_ttl_secs: u64,
    /// Use the local pubky testnet (development only).
    #[serde(default)]
    pub testnet: bool,
    #[serde(default)]
    pub agent: AgentPolicy,
    /// Vaults besides the main one (whose paths are the fields above), under the same identity.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub vaults: Vec<VaultSpec>,
    /// The vault commands and unprefixed references use; the main vault when unset.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_vault: Option<String>,
    /// The vault this config is resolved for: `vault_path`, `remote_path` and `keyfile` are its own.
    #[serde(skip, default = "main_vault")]
    pub vault: String,
    /// The main vault's paths while resolved for another vault, so `save` writes them back.
    #[serde(skip)]
    main: Option<VaultSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultSpec {
    pub name: String,
    pub vault_path: PathBuf,
    pub remote_path: String,
    #[serde(default)]
    pub keyfile: Option<PathBuf>,
}

pub const MAIN_VAULT: &str = "main";

fn main_vault() -> String {
    MAIN_VAULT.to_string()
}

static SELECTED_VAULT: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// Choose the vault for this process (`--vault`); `PKC_VAULT` does the same from the environment.
pub fn select_vault(name: &str) {
    let _ = SELECTED_VAULT.set(name.to_string());
}

fn selected_vault() -> Option<String> {
    SELECTED_VAULT
        .get()
        .cloned()
        .or_else(|| std::env::var("PKC_VAULT").ok().filter(|s| !s.is_empty()))
}

pub fn validate_vault_name(name: &str) -> Result<()> {
    if name.is_empty()
        || name.len() > 32
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        bail!("vault names use 1-32 letters, digits, `-` or `_`");
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentPolicy {
    /// Allow `pkc totp` to print one-time codes.
    #[serde(default = "yes")]
    pub allow_totp: bool,
    /// When an entry has a URL and no `pkc.hosts`, only send its secrets to that URL's host.
    #[serde(default = "yes")]
    pub bind_to_entry_host: bool,
}

impl Default for AgentPolicy {
    fn default() -> Self {
        Self {
            allow_totp: true,
            bind_to_entry_host: true,
        }
    }
}

fn yes() -> bool {
    true
}
fn default_ttl() -> u64 {
    8 * 3600
}
fn default_remote_path() -> String {
    DEFAULT_REMOTE_PATH.to_string()
}

impl Config {
    pub fn new(homeserver: &str, vault_path: PathBuf) -> Self {
        Self {
            homeserver: homeserver.to_string(),
            remote_path: default_remote_path(),
            vault_path,
            keyfile: None,
            pubky: None,
            identity: None,
            auto_sync: true,
            unlock_ttl_secs: default_ttl(),
            testnet: false,
            agent: AgentPolicy::default(),
            vaults: Vec::new(),
            default_vault: None,
            vault: main_vault(),
            main: None,
        }
    }

    pub fn path() -> Result<PathBuf> {
        Ok(home()?.join("config.toml"))
    }

    pub fn default_vault_path() -> Result<PathBuf> {
        Ok(home()?.join("vault.kdbx"))
    }

    /// Load the config resolved for the selected vault (`--vault`, `PKC_VAULT`, then the default).
    pub fn load() -> Result<Self> {
        let cfg = Self::load_raw()?;
        let name = cfg.selected_name();
        cfg.for_vault(&name)
    }

    /// Load the config resolved for one vault.
    pub fn load_vault(name: &str) -> Result<Self> {
        Self::load_raw()?.for_vault(name)
    }

    fn load_raw() -> Result<Self> {
        let path = Self::path()?;
        let raw = std::fs::read_to_string(&path).with_context(|| {
            format!(
                "no pkc config at {} — run `pkc setup` (or `pkc init`) first",
                path.display()
            )
        })?;
        toml::from_str(&raw).with_context(|| format!("parse {}", path.display()))
    }

    pub fn exists() -> bool {
        Self::path().map(|p| p.exists()).unwrap_or(false)
    }

    pub fn save(&self) -> Result<()> {
        let mut out = self.clone();
        if let Some(main) = &self.main {
            if let Some(v) = out.vaults.iter_mut().find(|v| v.name == self.vault) {
                v.vault_path = self.vault_path.clone();
                v.remote_path = self.remote_path.clone();
                v.keyfile = self.keyfile.clone();
            }
            out.vault_path = main.vault_path.clone();
            out.remote_path = main.remote_path.clone();
            out.keyfile = main.keyfile.clone();
        }
        let raw = toml::to_string_pretty(&out)?;
        write_private(&Self::path()?, raw.as_bytes())
    }

    /// The vault this process works on: `--vault`, `PKC_VAULT`, then `default_vault`.
    pub fn selected_name(&self) -> String {
        selected_vault()
            .or_else(|| self.default_vault.clone())
            .unwrap_or_else(main_vault)
    }

    pub fn default_name(&self) -> String {
        self.default_vault.clone().unwrap_or_else(main_vault)
    }

    /// Every vault name, main first.
    pub fn vault_names(&self) -> Vec<String> {
        std::iter::once(main_vault())
            .chain(self.vaults.iter().map(|v| v.name.clone()))
            .collect()
    }

    pub fn has_vault(&self, name: &str) -> bool {
        name == MAIN_VAULT || self.vaults.iter().any(|v| v.name == name)
    }

    /// This config with the vault fields of `name`.
    pub fn for_vault(&self, name: &str) -> Result<Self> {
        let mut base = self.clone();
        if let Some(main) = base.main.take() {
            base.vault_path = main.vault_path;
            base.remote_path = main.remote_path;
            base.keyfile = main.keyfile;
        }
        base.vault = main_vault();
        if name == MAIN_VAULT {
            return Ok(base);
        }
        let spec = base
            .vaults
            .iter()
            .find(|v| v.name == name)
            .cloned()
            .ok_or_else(|| anyhow::anyhow!("no vault named `{name}` (see `pkc vault list`)"))?;
        base.main = Some(VaultSpec {
            name: main_vault(),
            vault_path: std::mem::replace(&mut base.vault_path, spec.vault_path),
            remote_path: std::mem::replace(&mut base.remote_path, spec.remote_path),
            keyfile: std::mem::replace(&mut base.keyfile, spec.keyfile),
        });
        base.vault = spec.name;
        Ok(base)
    }

    /// Where a new vault lives, locally and on the homeserver.
    pub fn new_vault_spec(name: &str) -> Result<VaultSpec> {
        validate_vault_name(name)?;
        if name == MAIN_VAULT {
            bail!("`{MAIN_VAULT}` is the first vault's name");
        }
        Ok(VaultSpec {
            name: name.to_string(),
            vault_path: home()?.join("vaults").join(format!("{name}.kdbx")),
            remote_path: format!("/priv/pubkeychain/vaults/{name}.kdbx"),
            keyfile: None,
        })
    }

    /// A file name next to the config that belongs to this vault (`sync.json` → `sync-Work.json`).
    pub fn vault_file(&self, base: &str) -> Result<PathBuf> {
        let name = if self.vault == MAIN_VAULT {
            base.to_string()
        } else {
            match base.rsplit_once('.') {
                Some((stem, ext)) => format!("{stem}-{}.{ext}", self.vault),
                None => format!("{base}-{}", self.vault),
            }
        };
        Ok(home()?.join(name))
    }

    /// Split `Work:Dev/GitHub` into the vault and the reference, when `Work` is a vault here.
    pub fn split_ref<'a>(&self, raw: &'a str) -> (Option<String>, &'a str) {
        if let Some((prefix, rest)) = raw.split_once(':')
            && self.has_vault(prefix)
        {
            return (Some(prefix.to_string()), rest);
        }
        (None, raw)
    }

    /// Resolve the homeserver preset to a public key string.
    /// Change one setting by name, as `pkc config set` and the app settings screen do.
    pub fn set_key(&mut self, key: &str, value: &str) -> Result<()> {
        match key {
            "homeserver" => self.homeserver = resolve_homeserver(value)?,
            "remote_path" => self.remote_path = value.to_string(),
            "vault_path" => self.vault_path = PathBuf::from(value),
            "keyfile" => {
                self.keyfile = (!value.is_empty()).then(|| PathBuf::from(value));
            }
            "auto_sync" => self.auto_sync = value.parse()?,
            "unlock_ttl" => self.unlock_ttl_secs = crate::unlock::parse_duration(value)?.as_secs(),
            "allow_totp" => self.agent.allow_totp = value.parse()?,
            "bind_to_entry_host" => self.agent.bind_to_entry_host = value.parse()?,
            other => anyhow::bail!("unknown config key `{other}`"),
        }
        self.remote_path()?;
        Ok(())
    }

    pub fn homeserver_key(&self) -> Result<String> {
        resolve_homeserver(&self.homeserver)
    }

    pub fn remote_path(&self) -> Result<&str> {
        if !self.remote_path.starts_with("/priv/") {
            bail!("remote_path must start with /priv/");
        }
        Ok(&self.remote_path)
    }
}

pub fn resolve_homeserver(value: &str) -> Result<String> {
    let key = match value {
        "staging" => STAGING_HOMESERVER,
        "production" | "prod" => PRODUCTION_HOMESERVER,
        "testnet" => TESTNET_HOMESERVER,
        other => other.strip_prefix("pubky").unwrap_or(other),
    };
    pubky::PublicKey::try_from(key).with_context(|| format!("invalid homeserver key `{value}`"))?;
    Ok(key.to_string())
}
