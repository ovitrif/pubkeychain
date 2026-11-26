//! The agent daemon: holds the unlocked vault in memory and answers requests on a Unix socket.

use std::collections::BTreeMap;
use std::io::Write as _;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use base64::Engine as _;
use keepass::Database;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};
use tokio::sync::Mutex;
use zeroize::Zeroizing;

use crate::config::{self, Config};
use crate::ops::{placeholders, substitute, validate_http_url, verify_final_http_url};
use crate::proto::{NewEntry, Purpose, Request, Response, Status};
use crate::redact::Redactor;
use crate::vault::{self, Credentials, EntryUpdate, SecretRef};
use crate::{identity, sync};

/// The agent socket of the selected vault.
pub fn socket_path() -> Result<PathBuf> {
    match Config::load() {
        Ok(cfg) => socket_for(&cfg),
        Err(_) => Ok(config::home()?.join("agent.sock")),
    }
}

/// Each vault has its own agent socket (`agent.sock` for the main vault, `agent-<name>.sock`).
pub fn socket_for(cfg: &Config) -> Result<PathBuf> {
    cfg.vault_file("agent.sock")
}

/// An unlocked vault in memory, shared by the agent socket and the desktop/web UI.
pub struct State {
    pub(crate) cfg: Config,
    pub(crate) db: Database,
    pub(crate) creds: Credentials,
    pub(crate) last_used: Instant,
    pub(crate) ttl: Duration,
    session: Option<pubky::PubkySession>,
    pub(crate) last_sync: Option<String>,
    /// When the background sync runs next; edits made offline are pushed (and merged) once it succeeds.
    next_sync: Instant,
    /// Hash of the vault file as this daemon last read or wrote it.
    pub(crate) disk_hash: String,
    /// Root group UUID of the opened database; guards against ever persisting an empty replacement.
    root_uuid: keepass::db::GroupId,
    /// Monotonic counter incremented on every local write so off-lock syncs detect concurrent edits.
    pub(crate) write_gen: u64,
    /// Monotonic counter incremented only when the vault contents actually change (writes, reloads, pulls/merges).
    pub(crate) vault_rev: u64,
    /// Single-flight guard serializing concurrent syncs without blocking vault operations.
    sync_lock: Arc<Mutex<()>>,
    /// When the config file was last read; a newer one is picked up live (`pkc config set`, the app).
    pub(crate) cfg_mtime: Option<std::time::SystemTime>,
    /// Set once the vault is locked; holders must drop their handle.
    pub(crate) closed: bool,
    pub(crate) stop: Arc<tokio::sync::Notify>,
}

pub type Shared = Arc<Mutex<State>>;

const SYNC_EVERY: Duration = Duration::from_secs(60);
const SYNC_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_OUTPUT_BYTES: usize = 16 * 1024 * 1024;

/// Open the vault into a shared unlocked state.
pub fn open(cfg: Config, creds: Credentials, ttl: Duration) -> Result<Shared> {
    let disk_hash = file_hash(&cfg.vault_path);
    let db = vault::open_file(&cfg.vault_path, &creds)?;
    let root_uuid = db.root().id();
    let cfg_mtime = config_mtime();
    Ok(Arc::new(Mutex::new(State {
        cfg,
        db,
        creds,
        last_used: Instant::now(),
        ttl,
        session: None,
        last_sync: None,
        next_sync: Instant::now() + SYNC_EVERY,
        disk_hash,
        root_uuid,
        write_gen: 0,
        vault_rev: 0,
        sync_lock: Arc::new(Mutex::new(())),
        cfg_mtime,
        closed: false,
        stop: Arc::new(tokio::sync::Notify::new()),
    })))
}

pub(crate) fn config_mtime() -> Option<std::time::SystemTime> {
    std::fs::metadata(Config::path().ok()?).and_then(|m| m.modified()).ok()
}

fn file_hash(path: &std::path::Path) -> String {
    std::fs::read(path)
        .map(|b| vault::sha256_hex(&b))
        .unwrap_or_default()
}

fn clone_creds(creds: &Credentials) -> Credentials {
    Credentials {
        password: creds.password.clone(),
        keyfile: creds.keyfile.clone(),
    }
}

impl State {
    /// Pick up edits made to the vault file by another program (KeePassXC, a sync from another pkc).
    pub(crate) fn refresh_from_disk(&mut self) -> Result<()> {
        let mtime = config_mtime();
        if mtime != self.cfg_mtime {
            self.cfg_mtime = mtime;
            if let Ok(cfg) = Config::load_vault(&self.cfg.vault) {
                // Only override the live idle TTL when `unlock_ttl_secs` actually changed in config,
                // preserving any per-unlock `--ttl` passed to `pkc unlock`.
                if cfg.unlock_ttl_secs != self.cfg.unlock_ttl_secs {
                    self.ttl = Duration::from_secs(match cfg.unlock_ttl_secs {
                        0 => 0,
                        s => s.max(60),
                    });
                }
                if cfg.identity != self.cfg.identity
                    || cfg.homeserver != self.cfg.homeserver
                    || cfg.remote_path != self.cfg.remote_path
                {
                    self.session = None;
                }
                self.cfg = cfg;
            }
        }
        let now = file_hash(&self.cfg.vault_path);
        if now != self.disk_hash && !now.is_empty() {
            let db = vault::open_file(&self.cfg.vault_path, &self.creds).context(
                "the vault file changed on disk and no longer opens with the unlocked credentials",
            )?;
            self.root_uuid = db.root().id();
            self.db = db;
            self.disk_hash = now;
            self.vault_rev = self.vault_rev.wrapping_add(1);
            audit("RELOAD vault changed on disk");
        }
        Ok(())
    }

    /// Switch to another identity or homeserver; the next sync signs in again.
    pub(crate) fn set_cfg(&mut self, cfg: Config) {
        self.cfg = cfg;
        self.session = None;
        self.cfg_mtime = config_mtime();
    }

    pub(crate) fn persist(&mut self) -> Result<()> {
        if self.closed {
            bail!(locked_msg(&self.cfg));
        }
        if self.db.root().id() != self.root_uuid {
            bail!("refusing to persist unexpected database state");
        }
        let lock_path = self.cfg.vault_file("vault.lock")?;
        let _lock = config::FileLock::acquire(&lock_path)?;
        // If another process (KeePassXC, CLI) updated the vault file while we held it in memory,
        // merge those on-disk changes first so we never clobber external writes.
        let on_disk = file_hash(&self.cfg.vault_path);
        if on_disk != self.disk_hash && !on_disk.is_empty() {
            let disk_db = vault::open_file(&self.cfg.vault_path, &self.creds).context(
                "the vault file changed on disk and no longer opens with the unlocked credentials",
            )?;
            vault::merge(&mut self.db, &disk_db)?;
        }
        let bytes = vault::save_bytes(&mut self.db, &self.creds)?;
        config::write_private(&self.cfg.vault_path, &bytes)?;
        self.disk_hash = vault::sha256_hex(&bytes);
        self.write_gen = self.write_gen.wrapping_add(1);
        self.vault_rev = self.vault_rev.wrapping_add(1);
        Ok(())
    }
}

/// Cancel-safe, single-flight, off-lock sync of a shared unlocked state.
///
/// The database is cloned before awaiting the network and never moved out of `State`, so a
/// timeout or dropped request future can never wipe the live vault in memory, and slow homeservers
/// never freeze agent requests, UI locks or app quit.
pub(crate) async fn sync_shared(state: &Shared) -> Result<String> {
    let sync_lock = {
        let st = state.lock().await;
        if st.closed {
            bail!(locked_msg(&st.cfg));
        }
        st.sync_lock.clone()
    };
    let _sync_guard = sync_lock.lock().await;

    let (cfg, creds, mut work_db, cached_session, start_gen) = {
        let mut st = state.lock().await;
        if st.closed {
            bail!(locked_msg(&st.cfg));
        }
        st.refresh_from_disk()?;
        (
            st.cfg.clone(),
            clone_creds(&st.creds),
            st.db.clone(),
            st.session.clone(),
            st.write_gen,
        )
    };

    let run_once = async |session: Option<pubky::PubkySession>, db: &mut Database| -> Result<(sync::SyncOutcome, String, pubky::PubkySession)> {
        let s = match session {
            Some(s) => s,
            None => identity::session(&cfg).await?,
        };
        match sync::sync_with_hash(&cfg, &s, db, &creds).await {
            Ok((o, h)) => Ok((o, h, s)),
            Err(e) => {
                // A stale session is the usual cause; retry once with a fresh one.
                let fresh = identity::session(&cfg).await?;
                let (o, h) = sync::sync_with_hash(&cfg, &fresh, db, &creds)
                    .await
                    .map_err(|e2| anyhow!("{e2} (first attempt: {e})"))?;
                Ok((o, h, fresh))
            }
        }
    };

    let (outcome, synced_hash, session) =
        tokio::time::timeout(SYNC_TIMEOUT, run_once(cached_session, &mut work_db))
            .await
            .map_err(|_| anyhow!("sync timed out after {}s", SYNC_TIMEOUT.as_secs()))??;

    let changed = matches!(
        outcome,
        sync::SyncOutcome::Pulled | sync::SyncOutcome::Merged { .. }
    );
    let msg = outcome.to_string();
    let mut st = state.lock().await;
    if st.closed {
        return Ok(msg);
    }
    st.session = Some(session);
    if st.write_gen == start_gen {
        let hash_changed = synced_hash != st.disk_hash;
        st.root_uuid = work_db.root().id();
        st.db = work_db;
        // Record the exact hash of `work_db` (not whatever is on disk now) so any external
        // write that landed during the push is still detected and merged on the next operation.
        st.disk_hash = synced_hash;
        if changed || hash_changed {
            st.vault_rev = st.vault_rev.wrapping_add(1);
        }
    } else {
        // Local writes landed while this sync was in flight; merge the remote copy into live state
        // and persist locally, then let the next sync push the combined result. Never swallow a
        // merge failure (that would risk overwriting remote edits on the next push).
        vault::merge(&mut st.db, &work_db)
            .context("failed to merge remote sync with concurrent local edits")?;
        st.persist()?;
        st.next_sync = Instant::now();
    }
    st.last_sync = Some(format!("{} ({msg})", unix_now()));
    Ok(msg)
}

fn unix_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn audit(line: &str) {
    let Ok(home) = config::home() else { return };
    let path = home.join("audit.log");
    let clean: String = line
        .chars()
        .map(|c| if c == '\n' || c == '\r' || c.is_control() { ' ' } else { c })
        .collect();
    let mut opts = std::fs::OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    if let Ok(mut f) = opts.open(path) {
        let _ = writeln!(f, "{} {clean}", unix_now());
    }
}

/// A reference as agents write it: `Work:Dev/GitHub` outside the main vault.
pub(crate) fn vault_ref(cfg: &Config, r: &str) -> String {
    if cfg.vault == config::MAIN_VAULT {
        r.to_string()
    } else {
        format!("{}:{r}", cfg.vault)
    }
}

fn host_allowed(host: &str, allowed: &[String]) -> bool {
    let host = host.trim_end_matches('.').to_lowercase();
    if host.is_empty() {
        return false;
    }
    allowed.iter().any(|a| {
        let a = a.trim_end_matches('.').to_lowercase();
        if a.is_empty() {
            return false;
        }
        match a.strip_prefix("*.") {
            Some(suffix) if !suffix.is_empty() => {
                host == suffix || host.ends_with(&format!(".{suffix}"))
            }
            Some(_) => false,
            None => host == a,
        }
    })
}

fn entry_url_host(entry: &keepass::db::EntryRef<'_>) -> Option<String> {
    let raw = entry.get_url()?.trim();
    if raw.is_empty() {
        return None;
    }
    let with_scheme = if raw.contains("://") {
        raw.to_string()
    } else {
        format!("https://{raw}")
    };
    url::Url::parse(&with_scheme)
        .ok()?
        .host_str()
        .map(str::to_string)
}

fn command_allowed(program: &str, allowed: &[String]) -> bool {
    let has_sep = program.contains('/') || program.contains('\\');
    allowed.iter().any(|a| {
        if a.contains('/') || a.contains('\\') {
            a == program
        } else if !has_sep {
            // Bare command names in policy match only bare program names resolved through the
            // daemon's own PATH (never `./gh` or `/tmp/gh`).
            a == program
        } else {
            false
        }
    })
}

fn check_policy(state: &State, r: &SecretRef, purpose: &Purpose) -> Result<()> {
    let entry = vault::find_entry(&state.db, &r.entry)?;
    match purpose {
        Purpose::Run { program } => {
            if let Some(allowed) = vault::policy_list(&entry, vault::POLICY_CMDS)
                && !command_allowed(program, &allowed)
            {
                bail!(
                    "policy: `{}` may only be passed to {:?}, not `{program}`",
                    r.entry,
                    allowed
                );
            }
        }
        Purpose::Http { host } => {
            let allowed = vault::policy_list(&entry, vault::POLICY_HOSTS).or_else(|| {
                if state.cfg.agent.bind_to_entry_host {
                    entry_url_host(&entry).map(|h| vec![h])
                } else {
                    None
                }
            });
            if let Some(allowed) = allowed
                && !host_allowed(host, &allowed)
            {
                bail!(
                    "policy: `{}` may only be sent to {:?}, not `{host}`",
                    r.entry,
                    allowed
                );
            }
        }
        Purpose::Totp => {
            if !state.cfg.agent.allow_totp {
                bail!("policy: printing TOTP codes is disabled (agent.allow_totp=false)");
            }
            if !matches!(r.field.to_lowercase().as_str(), "totp" | "otp") {
                bail!("`pkc totp` only returns TOTP codes");
            }
        }
        Purpose::Reveal { master_password } => {
            let flagged = vault::policy_flag(&entry, vault::POLICY_REVEAL);
            let proven = match (master_password, &state.creds.password) {
                (Some(given), Some(held)) => constant_time_eq(given.as_bytes(), held.as_bytes()),
                _ => false,
            };
            if !flagged && !proven {
                bail!(
                    "policy: `{}` is not revealable; it can be used via `pkc run`/`pkc http`, \
                     or revealed by a human with the master password (`pkc get --reveal`)",
                    r.entry
                );
            }
        }
    }
    Ok(())
}

pub(crate) fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub(crate) fn generate_password(len: usize) -> Zeroizing<String> {
    use rand::Rng;
    const CHARS: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_.!@#%+=";
    let mut rng = rand::rngs::OsRng;
    Zeroizing::new(
        (0..len.clamp(12, 128))
            .map(|_| CHARS[rng.gen_range(0..CHARS.len())] as char)
            .collect(),
    )
}

fn to_update(e: &NewEntry) -> EntryUpdate {
    let password = match (&e.password, e.generate) {
        (Some(p), _) => Some(Zeroizing::new(p.clone())),
        (None, Some(n)) => Some(generate_password(n)),
        _ => None,
    };
    EntryUpdate {
        username: e.username.clone(),
        password,
        url: e.url.clone(),
        notes: e.notes.clone(),
        otp: e.otp.clone(),
        fields: e.fields.clone(),
        tags: e.tags.clone(),
    }
}

fn is_policy_field(name: &str) -> bool {
    matches!(
        name,
        vault::POLICY_CMDS | vault::POLICY_HOSTS | vault::POLICY_REVEAL
    ) || name.to_ascii_lowercase().starts_with("pkc.")
}

fn is_reserved_standard_field(name: &str) -> bool {
    matches!(
        name,
        "Title" | "UserName" | "Password" | "URL" | "Notes" | "otp"
    )
}

/// Loader/hook/proxy/CA env vars stripped when spawning the daemon itself (preserves HOME/PATH).
pub(crate) fn is_loader_env_var(name: &str) -> bool {
    let u = name.to_ascii_uppercase();
    u.starts_with("DYLD_")
        || u.starts_with("LD_")
        || u.starts_with("GIT_")
        || u.starts_with("BASH_FUNC_")
        || matches!(
            u.as_str(),
            "IFS"
                | "ENV"
                | "BASH_ENV"
                | "ZDOTDIR"
                | "CDPATH"
                | "SSH_ASKPASS"
                | "NODE_OPTIONS"
                | "NODE_EXTRA_CA_CERTS"
                | "PYTHONSTARTUP"
                | "PYTHONPATH"
                | "RUBYOPT"
                | "PERL5OPT"
                | "PERL5LIB"
                | "CLASSPATH"
                | "JAVA_TOOL_OPTIONS"
                | "HTTP_PROXY"
                | "HTTPS_PROXY"
                | "ALL_PROXY"
                | "NO_PROXY"
                | "SSL_CERT_FILE"
                | "SSL_CERT_DIR"
                | "CURL_CA_BUNDLE"
                | "REQUESTS_CA_BUNDLE"
                | "XDG_CONFIG_HOME"
                | "XDG_DATA_HOME"
                | "XDG_CACHE_HOME"
        )
}

/// Env var names blocked from `-e NAME=ref` secret injection in `pkc run`.
pub(crate) fn is_dangerous_env_var(name: &str) -> bool {
    if is_loader_env_var(name) {
        return true;
    }
    let u = name.to_ascii_uppercase();
    matches!(
        u.as_str(),
        "PATH" | "HOME" | "SHELL" | "PAGER" | "EDITOR" | "VISUAL"
    )
}

const CHILD_ENV_ALLOWLIST: &[&str] = &[
    "HOME",
    "USER",
    "LOGNAME",
    "TMPDIR",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "TERM",
    "XDG_RUNTIME_DIR",
    "PKC_HOME",
    "PKC_SECRET_BACKEND",
    "PKC_VAULT",
];

// System directories come first so user-writable Homebrew dirs cannot shadow `/usr/bin/git` etc.
#[cfg(target_os = "macos")]
const TRUSTED_PATH: &str = "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin";
#[cfg(not(target_os = "macos"))]
const TRUSTED_PATH: &str = "/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/sbin:/usr/local/bin";

fn check_upsert_policy(
    st: &State,
    entry: &NewEntry,
    create_only: bool,
    master_password: Option<&str>,
) -> Result<()> {
    for (k, _, _) in &entry.fields {
        if is_reserved_standard_field(k) {
            bail!("`{k}` is a standard KeePass field; use its dedicated option instead of --field");
        }
    }
    let path = entry.path.trim_matches('/');
    let existing = vault::find_entry(&st.db, path)
        .ok()
        .filter(|e| vault::entry_path(e).eq_ignore_ascii_case(path));
    if create_only {
        if existing.is_some() {
            bail!("entry `{path}` already exists; `pkc_create` only creates new entries");
        }
        if entry.fields.iter().any(|(k, _, _)| is_policy_field(k)) {
            bail!("policy: agents cannot set pkc.* policy fields");
        }
        return Ok(());
    }
    let Some(existing) = existing else {
        return Ok(());
    };
    let touches_policy = entry.fields.iter().any(|(k, _, _)| is_policy_field(k));
    let changes_url = entry
        .url
        .as_deref()
        .is_some_and(|u| existing.get_url() != Some(u));
    let changes_secret = entry.password.is_some()
        || entry.generate.is_some()
        || entry.otp.is_some()
        || entry.fields.iter().any(|(k, _, protected)| {
            *protected
                || existing
                    .fields
                    .get(k)
                    .is_some_and(|cur| cur.is_protected())
        });
    if touches_policy || changes_url || changes_secret {
        verify_master_password(
            st,
            master_password,
            &format!("policy: modifying `{path}` policy fields, URL or secrets requires the master password"),
        )?;
    }
    Ok(())
}

fn verify_master_password(st: &State, given: Option<&str>, msg: &str) -> Result<()> {
    let proven = match (given, &st.creds.password) {
        (Some(g), Some(held)) => constant_time_eq(g.as_bytes(), held.as_bytes()),
        _ => false,
    };
    if !proven {
        bail!("{msg}");
    }
    Ok(())
}

async fn read_redacted_stream(
    mut src: impl tokio::io::AsyncRead + Unpin,
    secrets: &[Zeroizing<Vec<u8>>],
) -> Vec<u8> {
    let mut red = Redactor::new(secrets.iter().map(|v| v.as_slice()));
    let mut buf = vec![0u8; 8192];
    let mut out = Vec::new();
    loop {
        match src.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let chunk = red.feed(&buf[..n]);
                if out.len() < MAX_OUTPUT_BYTES {
                    let room = MAX_OUTPUT_BYTES - out.len();
                    out.extend_from_slice(&chunk[..chunk.len().min(room)]);
                }
            }
        }
    }
    let tail = red.finish();
    if out.len() < MAX_OUTPUT_BYTES {
        let room = MAX_OUTPUT_BYTES - out.len();
        out.extend_from_slice(&tail[..tail.len().min(room)]);
    }
    out
}

async fn exec_run(
    state: &Shared,
    env: Vec<(String, String)>,
    stdin_ref: Option<String>,
    stdin_b64: Option<String>,
    argv: Vec<String>,
    cwd: Option<String>,
) -> Result<Response> {
    let program = argv
        .first()
        .ok_or_else(|| anyhow!("missing command after `--`"))?
        .clone();
    for (name, _) in &env {
        if name.is_empty() || name.contains('=') || name.contains('\0') {
            bail!("invalid environment variable name `{name}`");
        }
        if is_dangerous_env_var(name) {
            bail!("policy: refusing to inject secret into restricted environment variable `{name}`");
        }
    }
    let mut refs: Vec<String> = env.iter().map(|(_, r)| r.clone()).collect();
    if let Some(s) = &stdin_ref
        && !refs.contains(s)
    {
        refs.push(s.clone());
    }
    for a in &argv[1..] {
        for p in placeholders(a) {
            if !refs.contains(&p) {
                refs.push(p);
            }
        }
    }
    if refs.is_empty() {
        bail!("agent run requires at least one secret reference");
    }

    let purpose = Purpose::Run {
        program: program.clone(),
    };
    let map: BTreeMap<String, Zeroizing<Vec<u8>>> = {
        let mut st = state.lock().await;
        if st.closed {
            bail!(locked_msg(&st.cfg));
        }
        st.last_used = Instant::now();
        st.refresh_from_disk()?;
        let mut m = BTreeMap::new();
        for raw in &refs {
            let r = SecretRef::parse(raw)?;
            if let Err(e) = check_policy(&st, &r, &purpose) {
                audit(&format!(
                    "DENY run:{program} {}: {e}",
                    vault_ref(&st.cfg, &r.to_string())
                ));
                return Err(e);
            }
            let v = vault::resolve(&st.db, &r)?;
            m.insert(raw.clone(), v);
        }
        audit(&format!(
            "ALLOW run:{program} {}",
            refs.iter()
                .map(|r| vault_ref(&st.cfg, r))
                .collect::<Vec<_>>()
                .join(" ")
        ));
        m
    };

    let mut args = Vec::with_capacity(argv.len().saturating_sub(1));
    for a in &argv[1..] {
        args.push(substitute(a, &map)?);
    }
    let mut cmd = tokio::process::Command::new(&program);
    cmd.env_clear();
    cmd.env("PATH", TRUSTED_PATH);
    for key in CHILD_ENV_ALLOWLIST {
        if let Ok(val) = std::env::var(key) {
            cmd.env(key, val);
        }
    }
    cmd.args(args.iter().map(|a| a.as_str()));
    if let Some(dir) = &cwd {
        cmd.current_dir(dir);
    }
    for (name, r) in &env {
        let v = &map[r];
        let s =
            std::str::from_utf8(v).with_context(|| format!("{r} is not UTF-8; use --stdin"))?;
        cmd.env(name, s);
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let stdin_payload: Option<Zeroizing<Vec<u8>>> = if let Some(r) = &stdin_ref {
        Some(map[r].clone())
    } else if let Some(b64) = stdin_b64 {
        Some(Zeroizing::new(
            base64::engine::general_purpose::STANDARD
                .decode(b64)
                .context("stdin data")?,
        ))
    } else {
        None
    };
    cmd.stdin(if stdin_payload.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    });

    let mut child = cmd
        .spawn()
        .with_context(|| format!("cannot start `{program}`"))?;

    if let Some(data) = stdin_payload {
        let mut stdin = child.stdin.take().expect("piped stdin");
        tokio::spawn(async move {
            let _ = stdin.write_all(&data).await;
            let _ = stdin.shutdown().await;
        });
    }

    let secrets: Arc<Vec<Zeroizing<Vec<u8>>>> = Arc::new(map.into_values().collect());
    let s1 = secrets.clone();
    let stdout = child.stdout.take().expect("stdout");
    let so = tokio::spawn(async move { read_redacted_stream(stdout, &s1).await });
    let s2 = secrets;
    let stderr = child.stderr.take().expect("stderr");
    let se = tokio::spawn(async move { read_redacted_stream(stderr, &s2).await });

    let status = child.wait().await?;
    let stdout_bytes = so.await.unwrap_or_default();
    let stderr_bytes = se.await.unwrap_or_default();
    Ok(Response::RunResult {
        exit_code: status.code().unwrap_or(1),
        stdout_b64: base64::engine::general_purpose::STANDARD.encode(stdout_bytes),
        stderr_b64: base64::engine::general_purpose::STANDARD.encode(stderr_bytes),
    })
}

async fn exec_http(
    state: &Shared,
    method: String,
    url_template: String,
    headers: Vec<String>,
    body: Option<String>,
    include_headers: bool,
) -> Result<Response> {
    let url_probe = validate_http_url(&url_template)?;
    let host = url_probe
        .host_str()
        .ok_or_else(|| anyhow!("URL has no host"))?
        .to_string();

    let mut refs = placeholders(&url_template);
    for h in &headers {
        for p in placeholders(h) {
            if !refs.contains(&p) {
                refs.push(p);
            }
        }
    }
    if let Some(b) = &body {
        for p in placeholders(b) {
            if !refs.contains(&p) {
                refs.push(p);
            }
        }
    }

    let purpose = Purpose::Http { host: host.clone() };
    let map: BTreeMap<String, Zeroizing<Vec<u8>>> = {
        let mut st = state.lock().await;
        if st.closed {
            bail!(locked_msg(&st.cfg));
        }
        st.last_used = Instant::now();
        st.refresh_from_disk()?;
        let mut m = BTreeMap::new();
        for raw in &refs {
            let r = SecretRef::parse(raw)?;
            if let Err(e) = check_policy(&st, &r, &purpose) {
                audit(&format!(
                    "DENY http:{host} {}: {e}",
                    vault_ref(&st.cfg, &r.to_string())
                ));
                return Err(e);
            }
            let v = vault::resolve(&st.db, &r)?;
            m.insert(raw.clone(), v);
        }
        audit(&format!(
            "ALLOW http:{host} {}",
            refs.iter()
                .map(|r| vault_ref(&st.cfg, r))
                .collect::<Vec<_>>()
                .join(" ")
        ));
        m
    };

    let final_url = substitute(&url_template, &map)?;
    verify_final_http_url(&url_probe, &final_url)?;

    let client = reqwest::Client::builder()
        .user_agent(concat!("pkc/", env!("CARGO_PKG_VERSION")))
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(60))
        .build()?;
    let method = reqwest::Method::from_bytes(method.to_uppercase().as_bytes())?;
    let mut req = client.request(method, final_url.as_str());
    for h in &headers {
        let h = substitute(h, &map)?;
        if h.contains('\r') || h.contains('\n') {
            bail!("header cannot contain CR or LF");
        }
        let (k, v) = h
            .split_once(':')
            .ok_or_else(|| anyhow!("header must be `Name: value`"))?;
        req = req.header(k.trim(), v.trim());
    }
    if let Some(b) = &body {
        req = req.body(substitute(b, &map)?.to_string());
    }
    let resp = req.send().await?;
    let status = resp.status();
    let reason = status.canonical_reason().unwrap_or("").to_string();
    let mut red = Redactor::new(map.values().map(|v| v.as_slice()));
    let mut out = Vec::new();
    if include_headers {
        out.extend_from_slice(format!("HTTP {status}\n").as_bytes());
        for (k, v) in resp.headers() {
            out.extend_from_slice(
                format!("{k}: {}\n", v.to_str().unwrap_or("<binary>")).as_bytes(),
            );
        }
        out.push(b'\n');
    }
    out.extend_from_slice(&resp.bytes().await?);
    let redacted = red.redact_all(&out);
    Ok(Response::HttpResult {
        status: status.as_u16(),
        reason,
        body_b64: base64::engine::general_purpose::STANDARD.encode(redacted),
    })
}

async fn handle(state: &Shared, req: Request) -> (Response, bool) {
    let is_lock = matches!(req, Request::Lock);
    let result: Result<Response> = match req {
        // Lock and Status must always work even if the vault file on disk was re-keyed.
        Request::Lock => {
            let mut st = state.lock().await;
            st.close();
            Ok(Response::Ok {
                message: "locked".into(),
            })
        }
        Request::Status => {
            let st = state.lock().await;
            if st.closed {
                Err(anyhow!(locked_msg(&st.cfg)))
            } else {
                let remaining = if st.ttl.is_zero() {
                    0
                } else {
                    st.ttl.saturating_sub(st.last_used.elapsed()).as_secs()
                };
                Ok(Response::Status(Status {
                    vault: st.cfg.vault_path.display().to_string(),
                    pubky: st.cfg.pubky.clone(),
                    homeserver: st.cfg.homeserver_key().unwrap_or_default(),
                    remote_path: st.cfg.remote_path.clone(),
                    entries: vault::list(&st.db, None).len(),
                    idle_lock_in_secs: remaining,
                    last_sync: st.last_sync.clone(),
                }))
            }
        }
        Request::Sync => {
            {
                let mut st = state.lock().await;
                if st.closed {
                    return (
                        Response::Error {
                            message: locked_msg(&st.cfg),
                        },
                        false,
                    );
                }
                st.last_used = Instant::now();
                if let Err(e) = st.refresh_from_disk() {
                    return (Response::Error { message: format!("{e:#}") }, false);
                }
            }
            sync_shared(state)
                .await
                .map(|message| Response::Ok { message })
        }
        Request::Run {
            env,
            stdin_ref,
            stdin_b64,
            argv,
            cwd,
        } => exec_run(state, env, stdin_ref, stdin_b64, argv, cwd).await,
        Request::Http {
            method,
            url,
            headers,
            body,
            include_headers,
        } => exec_http(state, method, url, headers, body, include_headers).await,
        other => {
            let mut need_sync = false;
            let mut st = state.lock().await;
            st.last_used = Instant::now();
            let res: Result<Response> = (|| {
                if st.closed {
                    bail!(locked_msg(&st.cfg));
                }
                st.refresh_from_disk()?;
                Ok(match other {
                    Request::List { filter } => Response::Entries {
                        entries: vault::list(&st.db, filter.as_deref()),
                    },
                    Request::Show { entry } => Response::Entry {
                        entry: vault::entry_info(&vault::find_entry(&st.db, &entry)?),
                    },
                    Request::Resolve { refs, purpose } => {
                        match &purpose {
                            Purpose::Run { .. } | Purpose::Http { .. } => {
                                audit("DENY resolve raw-secret request for run/http");
                                bail!("raw secret resolution is only allowed for `totp` and `reveal`; use `run` or `http` operations instead");
                            }
                            Purpose::Totp | Purpose::Reveal { .. } => {}
                        }
                        let label = match &purpose {
                            Purpose::Totp => "totp".to_string(),
                            Purpose::Reveal { master_password } => format!(
                                "reveal{}",
                                if master_password.is_some() {
                                    "+password"
                                } else {
                                    ""
                                }
                            ),
                            _ => unreachable!(),
                        };
                        let mut values = Vec::new();
                        for raw in &refs {
                            let r = SecretRef::parse(raw)?;
                            if let Err(e) = check_policy(&st, &r, &purpose) {
                                audit(&format!(
                                    "DENY {label} {}: {e}",
                                    vault_ref(&st.cfg, &r.to_string())
                                ));
                                return Err(e);
                            }
                            let v = vault::resolve(&st.db, &r)?;
                            values.push(
                                base64::engine::general_purpose::STANDARD.encode(v.as_slice()),
                            );
                        }
                        audit(&format!(
                            "ALLOW {label} {}",
                            refs.iter()
                                .map(|r| vault_ref(&st.cfg, r))
                                .collect::<Vec<_>>()
                                .join(" ")
                        ));
                        Response::Secrets { values }
                    }
                    Request::Upsert {
                        entry,
                        create_only,
                        master_password,
                    } => {
                        check_upsert_policy(&st, &entry, create_only, master_password.as_deref())?;
                        let update = to_update(&entry);
                        vault::upsert(&mut st.db, &entry.path, update)?;
                        st.persist()?;
                        audit(&format!("WRITE {}", vault_ref(&st.cfg, &entry.path)));
                        need_sync = st.cfg.auto_sync && st.cfg.identity.is_some();
                        Response::Ok {
                            message: format!("saved `{}`", entry.path),
                        }
                    }
                    Request::Remove {
                        entry,
                        master_password,
                    } => {
                        verify_master_password(
                            &st,
                            master_password.as_deref(),
                            &format!("policy: removing `{entry}` requires the master password"),
                        )?;
                        vault::remove(&mut st.db, &entry)?;
                        st.persist()?;
                        audit(&format!("REMOVE {}", vault_ref(&st.cfg, &entry)));
                        need_sync = st.cfg.auto_sync && st.cfg.identity.is_some();
                        Response::Ok {
                            message: format!("removed `{entry}`"),
                        }
                    }
                    Request::Attach {
                        entry,
                        name,
                        data_b64,
                        master_password,
                    } => {
                        let overwriting = vault::find_entry(&st.db, &entry)
                            .ok()
                            .is_some_and(|e| e.attachments_named().any(|(n, _)| n == name));
                        if overwriting {
                            verify_master_password(
                                &st,
                                master_password.as_deref(),
                                &format!(
                                    "policy: overwriting attachment `{name}` on `{entry}` requires the master password"
                                ),
                            )?;
                        }
                        let data = base64::engine::general_purpose::STANDARD.decode(data_b64)?;
                        vault::add_attachment(&mut st.db, &entry, &name, data)?;
                        st.persist()?;
                        audit(&format!("ATTACH {} {name}", vault_ref(&st.cfg, &entry)));
                        need_sync = st.cfg.auto_sync && st.cfg.identity.is_some();
                        Response::Ok {
                            message: format!("attached `{name}` to `{entry}`"),
                        }
                    }
                    Request::Lock
                    | Request::Status
                    | Request::Sync
                    | Request::Run { .. }
                    | Request::Http { .. } => unreachable!(),
                })
            })();
            drop(st);
            match res {
                Ok(Response::Ok { mut message }) if need_sync => {
                    match sync_shared(state).await {
                        Ok(m) => message.push_str(&format!("; sync: {m}")),
                        Err(e) => message.push_str(&format!("; sync failed (kept locally): {e}")),
                    }
                    Ok(Response::Ok { message })
                }
                other => other,
            }
        }
    };
    (
        result.unwrap_or_else(|e| Response::Error {
            message: format!("{e:#}"),
        }),
        is_lock,
    )
}

async fn serve_conn(
    state: Arc<Mutex<State>>,
    stream: UnixStream,
    shutdown: tokio::sync::mpsc::Sender<()>,
) -> Result<()> {
    // Liveness probes connect and hang up immediately; that is not an error.
    let Ok(cred) = stream.peer_cred() else {
        return Ok(());
    };
    // SAFETY: getuid has no preconditions.
    let me = unsafe { libc::getuid() };
    if cred.uid() != me {
        bail!("rejecting connection from uid {}", cred.uid());
    }
    let (r, mut w) = stream.into_split();
    let mut lines = BufReader::new(r).lines();
    while let Some(line) = lines.next_line().await? {
        let req: Request = match serde_json::from_str(&line) {
            Ok(r) => r,
            Err(e) => {
                let resp = Response::Error {
                    message: format!("bad request: {e}"),
                };
                w.write_all(format!("{}\n", serde_json::to_string(&resp)?).as_bytes())
                    .await?;
                continue;
            }
        };
        let (resp, lock) = handle(&state, req).await;
        w.write_all(format!("{}\n", serde_json::to_string(&resp)?).as_bytes())
            .await?;
        if lock {
            let _ = shutdown.send(()).await;
            break;
        }
    }
    Ok(())
}

/// Run the daemon in the foreground until locked or idle past the TTL.
pub async fn serve(
    cfg: Config,
    creds: Credentials,
    ttl: Duration,
    ready: impl FnOnce(Result<()>),
) -> Result<()> {
    let shared = match open(cfg, creds, ttl) {
        Ok(s) => s,
        Err(e) => {
            let msg = format!("{e:#}");
            ready(Err(e));
            bail!(msg);
        }
    };
    serve_shared(shared, ready).await
}

/// Serve an already unlocked state on the agent socket until it is locked or idles past its TTL.
pub async fn serve_shared(state: Shared, ready: impl FnOnce(Result<()>)) -> Result<()> {
    let sock = socket_for(&state.lock().await.cfg)?;
    config::ensure_private_dir(sock.parent().context("socket dir")?)?;
    let sock_lock = config::FileLock::acquire(&state.lock().await.cfg.vault_file("agent.lock")?)?;
    if sock.exists() {
        if UnixStream::connect(&sock).await.is_ok() {
            let e = anyhow!("an agent is already running at {}", sock.display());
            ready(Err(anyhow!("{e}")));
            return Err(e);
        }
        std::fs::remove_file(&sock)?;
    }
    // Parent directory is already 0700 (owner-only); bind without mutating process-wide umask,
    // then explicitly restrict the socket file to 0600.
    let listener = match UnixListener::bind(&sock).with_context(|| format!("bind {}", sock.display())) {
        Ok(l) => l,
        Err(e) => {
            ready(Err(anyhow!("{e:#}")));
            return Err(e);
        }
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&sock, std::fs::Permissions::from_mode(0o600));
    }
    drop(sock_lock);
    let (ttl, stop, tag) = {
        let st = state.lock().await;
        let tag = if st.cfg.vault == config::MAIN_VAULT { String::new() } else { format!(" vault={}", st.cfg.vault) };
        (st.ttl, st.stop.clone(), tag)
    };
    audit(&format!("UNLOCK ttl={}s{tag}", ttl.as_secs()));
    ready(Ok(()));

    let (tx, mut rx) = tokio::sync::mpsc::channel::<()>(1);
    let mut tick = tokio::time::interval(Duration::from_secs(5));
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                if let Ok((stream, _)) = accepted {
                    let st = state.clone();
                    let tx = tx.clone();
                    tokio::spawn(async move {
                        if let Err(e) = serve_conn(st, stream, tx).await {
                            audit(&format!("CONN-ERROR {e}"));
                        }
                    });
                }
            }
            _ = rx.recv() => { audit(&format!("LOCK by request{tag}")); break; }
            _ = stop.notified() => { audit(&format!("LOCK from the app{tag}")); break; }
            _ = tick.tick() => {
                let st = state.lock().await;
                if st.closed {
                    break;
                }
                if !st.ttl.is_zero() && st.last_used.elapsed() > st.ttl {
                    audit(&format!("LOCK idle timeout{tag}"));
                    break;
                }
                drop(st);
                let bg = state.clone();
                tokio::spawn(async move {
                    background_sync(&bg).await;
                });
            }
            _ = tokio::signal::ctrl_c() => { audit(&format!("LOCK signal{tag}")); break; }
        }
    }
    let _ = std::fs::remove_file(&sock);
    state.lock().await.close();
    Ok(())
}

/// Sync when due, so remote changes arrive and offline edits go out without waiting for a write.
async fn background_sync(state: &Shared) {
    let sync_lock = {
        let mut st = state.lock().await;
        if st.closed
            || !st.cfg.auto_sync
            || st.cfg.identity.is_none()
            || Instant::now() < st.next_sync
        {
            return;
        }
        st.next_sync = Instant::now() + SYNC_EVERY;
        st.sync_lock.clone()
    };
    // Skip if another sync is already in flight so timer ticks never pile up.
    if sync_lock.try_lock().is_err() {
        return;
    }
    let _ = sync_shared(state).await;
}

impl State {
    /// Lock: forget the decrypted vault and credentials.
    pub(crate) fn close(&mut self) {
        self.closed = true;
        self.db = Database::new();
        self.creds = Credentials {
            password: None,
            keyfile: None,
        };
        self.session = None;
    }
}

/// Client side: send one request to the selected vault's agent.
pub async fn request(req: &Request) -> Result<Response> {
    match Config::load() {
        Ok(cfg) => request_to(&cfg, req).await,
        Err(_) => bail!(LOCKED_MSG),
    }
}

/// Client side: send one request to a vault's agent.
pub async fn request_to(cfg: &Config, req: &Request) -> Result<Response> {
    let sock = socket_for(cfg)?;
    let stream = UnixStream::connect(&sock)
        .await
        .map_err(|_| anyhow!(locked_msg(cfg)))?;
    let (r, mut w) = stream.into_split();
    w.write_all(format!("{}\n", serde_json::to_string(req)?).as_bytes())
        .await?;
    let mut lines = BufReader::new(r).lines();
    let line = lines
        .next_line()
        .await?
        .ok_or_else(|| anyhow!("agent closed the connection"))?;
    Ok(serde_json::from_str(&line)?)
}

pub const LOCKED_MSG: &str = "the vault is locked: a human must run `pkc unlock` (or enable headless unlock with `pkc unlock --remember`)";

/// The message for a locked vault, naming it when it is not the main one.
pub fn locked_msg(cfg: &Config) -> String {
    if cfg.vault == config::MAIN_VAULT {
        LOCKED_MSG.to_string()
    } else {
        format!(
            "the vault `{0}` is locked: a human must run `pkc unlock --vault {0}` (or enable headless unlock with `--remember`)",
            cfg.vault
        )
    }
}

pub async fn is_running() -> bool {
    match socket_path() {
        Ok(p) => UnixStream::connect(p).await.is_ok(),
        Err(_) => false,
    }
}

pub async fn is_running_for(cfg: &Config) -> bool {
    match socket_for(cfg) {
        Ok(p) => UnixStream::connect(p).await.is_ok(),
        Err(_) => false,
    }
}
