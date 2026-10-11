//! The agent daemon: holds the unlocked vault in memory and answers requests on a Unix socket.

use std::io::Write as _;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use base64::Engine as _;
use keepass::Database;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};
use tokio::sync::Mutex;
use zeroize::Zeroizing;

use crate::config::{self, Config};
use crate::proto::{NewEntry, Purpose, Request, Response, Status};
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
    disk_hash: String,
    /// When the config file was last read; a newer one is picked up live (`pkc config set`, the app).
    cfg_mtime: Option<std::time::SystemTime>,
    /// Set once the vault is locked; holders must drop their handle.
    pub(crate) closed: bool,
    pub(crate) stop: Arc<tokio::sync::Notify>,
}

pub type Shared = Arc<Mutex<State>>;

const SYNC_EVERY: Duration = Duration::from_secs(60);

/// Open the vault into a shared unlocked state.
pub fn open(cfg: Config, creds: Credentials, ttl: Duration) -> Result<Shared> {
    let disk_hash = file_hash(&cfg.vault_path);
    let db = vault::open_file(&cfg.vault_path, &creds)?;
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
        cfg_mtime,
        closed: false,
        stop: Arc::new(tokio::sync::Notify::new()),
    })))
}

fn config_mtime() -> Option<std::time::SystemTime> {
    std::fs::metadata(Config::path().ok()?).and_then(|m| m.modified()).ok()
}

fn file_hash(path: &std::path::Path) -> String {
    std::fs::read(path)
        .map(|b| vault::sha256_hex(&b))
        .unwrap_or_default()
}

impl State {
    /// Pick up edits made to the vault file by another program (KeePassXC, a sync from another pkc).
    pub(crate) fn refresh_from_disk(&mut self) -> Result<()> {
        let mtime = config_mtime();
        if mtime != self.cfg_mtime {
            self.cfg_mtime = mtime;
            if let Ok(cfg) = Config::load_vault(&self.cfg.vault) {
                self.ttl = Duration::from_secs(match cfg.unlock_ttl_secs {
                    0 => 0,
                    s => s.max(60),
                });
                if cfg.identity != self.cfg.identity || cfg.homeserver != self.cfg.homeserver {
                    self.session = None;
                }
                self.cfg = cfg;
            }
        }
        let now = file_hash(&self.cfg.vault_path);
        if now != self.disk_hash && !now.is_empty() {
            self.db = vault::open_file(&self.cfg.vault_path, &self.creds).context(
                "the vault file changed on disk and no longer opens with the unlocked credentials",
            )?;
            self.disk_hash = now;
            audit("RELOAD vault changed on disk");
        }
        Ok(())
    }

    /// Switch to another identity or homeserver; the next sync signs in again.
    pub(crate) fn set_cfg(&mut self, cfg: Config) {
        self.cfg = cfg;
        self.session = None;
    }

    pub(crate) async fn session(&mut self) -> Result<pubky::PubkySession> {
        if let Some(s) = &self.session {
            return Ok(s.clone());
        }
        let s = identity::session(&self.cfg).await?;
        self.session = Some(s.clone());
        Ok(s)
    }

    pub(crate) async fn sync_now(&mut self) -> Result<String> {
        let session = match self.session().await {
            Ok(s) => s,
            Err(e) => return Err(e),
        };
        let mut db = std::mem::replace(&mut self.db, Database::new());
        let result = sync::sync(&self.cfg, &session, &mut db, &self.creds).await;
        self.db = db;
        let outcome = match result {
            Ok(o) => o,
            Err(e) => {
                // A stale session is the usual cause; retry once with a fresh one.
                self.session = None;
                let session = self.session().await?;
                let mut db = std::mem::replace(&mut self.db, Database::new());
                let r = sync::sync(&self.cfg, &session, &mut db, &self.creds).await;
                self.db = db;
                r.map_err(|e2| anyhow!("{e2} (first attempt: {e})"))?
            }
        };
        self.disk_hash = file_hash(&self.cfg.vault_path);
        let msg = outcome.to_string();
        self.last_sync = Some(format!("{} ({msg})", unix_now()));
        Ok(msg)
    }

    pub(crate) fn persist(&mut self) -> Result<()> {
        let bytes = vault::save_bytes(&mut self.db, &self.creds)?;
        config::write_private(&self.cfg.vault_path, &bytes)?;
        self.disk_hash = vault::sha256_hex(&bytes);
        Ok(())
    }
}

fn unix_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub(crate) fn audit(line: &str) {
    let Ok(home) = config::home() else { return };
    let path = home.join("audit.log");
    let mut opts = std::fs::OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    if let Ok(mut f) = opts.open(path) {
        let _ = writeln!(f, "{} {line}", unix_now());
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
    let host = host.to_lowercase();
    allowed.iter().any(|a| {
        let a = a.to_lowercase();
        match a.strip_prefix("*.") {
            Some(suffix) => host == suffix || host.ends_with(&format!(".{suffix}")),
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

fn check_policy(state: &State, r: &SecretRef, purpose: &Purpose) -> Result<()> {
    let entry = vault::find_entry(&state.db, &r.entry)?;
    match purpose {
        Purpose::Run { program } => {
            if let Some(allowed) = vault::policy_list(&entry, vault::POLICY_CMDS) {
                let name = std::path::Path::new(program)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or(program);
                if !allowed.iter().any(|a| a == name) {
                    bail!(
                        "policy: `{}` may only be passed to {:?}, not `{name}`",
                        r.entry,
                        allowed
                    );
                }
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

async fn handle(state: &Arc<Mutex<State>>, req: Request) -> (Response, bool) {
    let mut st = state.lock().await;
    st.last_used = Instant::now();
    let result: Result<Response> = async {
        if st.closed {
            bail!(locked_msg(&st.cfg));
        }
        st.refresh_from_disk()?;
        Ok(match req {
            Request::Status => Response::Status(Status {
                vault: st.cfg.vault_path.display().to_string(),
                pubky: st.cfg.pubky.clone(),
                homeserver: st.cfg.homeserver_key().unwrap_or_default(),
                remote_path: st.cfg.remote_path.clone(),
                entries: vault::list(&st.db, None).len(),
                idle_lock_in_secs: st.ttl.as_secs(),
                last_sync: st.last_sync.clone(),
            }),
            Request::List { filter } => Response::Entries {
                entries: vault::list(&st.db, filter.as_deref()),
            },
            Request::Show { entry } => Response::Entry {
                entry: vault::entry_info(&vault::find_entry(&st.db, &entry)?),
            },
            Request::Resolve { refs, purpose } => {
                let label = match &purpose {
                    Purpose::Run { program } => format!("run:{program}"),
                    Purpose::Http { host } => format!("http:{host}"),
                    Purpose::Totp => "totp".into(),
                    Purpose::Reveal { master_password } => {
                        format!(
                            "reveal{}",
                            if master_password.is_some() {
                                "+password"
                            } else {
                                ""
                            }
                        )
                    }
                };
                let mut values = Vec::new();
                for raw in &refs {
                    let r = SecretRef::parse(raw)?;
                    if let Err(e) = check_policy(&st, &r, &purpose) {
                        audit(&format!("DENY {label} {}: {e}", vault_ref(&st.cfg, &r.to_string())));
                        return Err(e);
                    }
                    let v = vault::resolve(&st.db, &r)?;
                    values.push(base64::engine::general_purpose::STANDARD.encode(v.as_slice()));
                }
                audit(&format!(
                    "ALLOW {label} {}",
                    refs.iter().map(|r| vault_ref(&st.cfg, r)).collect::<Vec<_>>().join(" ")
                ));
                Response::Secrets { values }
            }
            Request::Upsert { entry } => {
                let update = to_update(&entry);
                vault::upsert(&mut st.db, &entry.path, update)?;
                st.persist()?;
                audit(&format!("WRITE {}", vault_ref(&st.cfg, &entry.path)));
                let mut message = format!("saved `{}`", entry.path);
                if st.cfg.auto_sync {
                    match st.sync_now().await {
                        Ok(m) => message.push_str(&format!("; sync: {m}")),
                        Err(e) => message.push_str(&format!("; sync failed (kept locally): {e}")),
                    }
                }
                Response::Ok { message }
            }
            Request::Remove { entry } => {
                vault::remove(&mut st.db, &entry)?;
                st.persist()?;
                audit(&format!("REMOVE {}", vault_ref(&st.cfg, &entry)));
                let mut message = format!("removed `{entry}`");
                if st.cfg.auto_sync {
                    match st.sync_now().await {
                        Ok(m) => message.push_str(&format!("; sync: {m}")),
                        Err(e) => message.push_str(&format!("; sync failed (kept locally): {e}")),
                    }
                }
                Response::Ok { message }
            }
            Request::Attach {
                entry,
                name,
                data_b64,
            } => {
                let data = base64::engine::general_purpose::STANDARD.decode(data_b64)?;
                vault::add_attachment(&mut st.db, &entry, &name, data)?;
                st.persist()?;
                audit(&format!("ATTACH {} {name}", vault_ref(&st.cfg, &entry)));
                Response::Ok {
                    message: format!("attached `{name}` to `{entry}`"),
                }
            }
            Request::Sync => Response::Ok {
                message: st.sync_now().await?,
            },
            Request::Lock => Response::Ok {
                message: "locked".into(),
            },
        })
    }
    .await;
    let lock = matches!(result, Ok(Response::Ok { ref message }) if message == "locked");
    (
        result.unwrap_or_else(|e| Response::Error {
            message: format!("{e:#}"),
        }),
        lock,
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
    if sock.exists() {
        if UnixStream::connect(&sock).await.is_ok() {
            let e = anyhow!("an agent is already running at {}", sock.display());
            ready(Err(anyhow!("{e}")));
            return Err(e);
        }
        std::fs::remove_file(&sock)?;
    }
    // SAFETY: umask only affects this process's file creation mode.
    let old = unsafe { libc::umask(0o077) };
    let listener = UnixListener::bind(&sock);
    unsafe { libc::umask(old) };
    let listener = match listener.with_context(|| format!("bind {}", sock.display())) {
        Ok(l) => l,
        Err(e) => {
            ready(Err(anyhow!("{e:#}")));
            return Err(e);
        }
    };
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
                background_sync(&state).await;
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
    let mut st = state.lock().await;
    if !st.cfg.auto_sync || st.cfg.identity.is_none() || Instant::now() < st.next_sync {
        return;
    }
    st.next_sync = Instant::now() + SYNC_EVERY;
    if st.refresh_from_disk().is_err() {
        return;
    }
    let _ = tokio::time::timeout(Duration::from_secs(30), st.sync_now()).await;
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
