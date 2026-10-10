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
    if let Some(parent) = path.parent() {
        ensure_private_dir(parent)?;
    }
    let tmp = path.with_extension("tmp-pkc");
    {
        use std::io::Write;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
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
    }
    std::fs::rename(&tmp, path)?;
    Ok(())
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
        }
    }

    pub fn path() -> Result<PathBuf> {
        Ok(home()?.join("config.toml"))
    }

    pub fn default_vault_path() -> Result<PathBuf> {
        Ok(home()?.join("vault.kdbx"))
    }

    pub fn load() -> Result<Self> {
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
        let raw = toml::to_string_pretty(self)?;
        write_private(&Self::path()?, raw.as_bytes())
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
        if !self.remote_path.starts_with("/priv/") && !self.remote_path.starts_with("/pub/") {
            bail!("remote_path must start with /priv/ or /pub/");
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
