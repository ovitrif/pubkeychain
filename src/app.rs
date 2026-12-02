//! The API behind the desktop and web apps: one JSON `call(method, params)` used by both
//! the Tauri command and the `pkc web` HTTP server.
//!
//! The UI is a human surface: after the user unlocks with the master password it may read
//! secret values. Unlocking also hosts the agent socket (unless another agent already runs),
//! so `pkc run`, `pkc http` and `pkc mcp` share the same in-memory vault.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use base64::Engine as _;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::Mutex;
use zeroize::Zeroizing;

use crate::config::{self, Config, IdentityKind};
use crate::daemon::{self, Shared};
use crate::onboard::{self, IdentityChoice, Plan, VaultChoice};
use crate::vault::{self, EntryInput};
use crate::{identity, secrets, unlock};

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

enum Ring {
    Pending,
    Approved(String),
    Failed(String),
}

#[derive(Default)]
struct Inner {
    active_vault: Option<String>,
    select_gen: u64,
    unlocked: Option<Shared>,
    hosting_agent: bool,
    ring: Option<Arc<Mutex<Ring>>>,
}

pub struct App {
    inner: Mutex<Inner>,
    host_agent: bool,
}

fn param<T: for<'de> Deserialize<'de>>(params: &Value, key: &str) -> Result<T> {
    serde_json::from_value(params.get(key).cloned().unwrap_or(Value::Null))
        .with_context(|| format!("bad or missing parameter `{key}`"))
}

fn opt_str(params: &Value, key: &str) -> Option<String> {
    params
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

impl App {
    pub fn new(host_agent: bool) -> Self {
        Self {
            inner: Mutex::new(Inner::default()),
            host_agent,
        }
    }

    /// Load config for the currently open vault (if unlocked) or the selected vault (if locked).
    pub async fn active_config(&self) -> Result<Config> {
        if let Ok(shared) = self.shared().await {
            let name = shared.lock().await.cfg.vault.clone();
            return Config::load_vault(&name);
        }
        let selected = self.inner.lock().await.active_vault.clone();
        if let Some(name) = selected {
            if let Ok(cfg) = Config::load_vault(&name) {
                return Ok(cfg);
            }
            self.inner.lock().await.active_vault = None;
        }
        Config::load()
    }

    pub async fn call(&self, method: &str, params: Value) -> Result<Value> {
        match method {
            "state" => self.state().await,
            "setup.ring_start" => self.ring_start(&params).await,
            "setup.ring_poll" => self.ring_poll().await,
            "setup.run" => self.setup(&params).await,
            "connect" => self.connect(&params).await,
            "unlock" => self.unlock(&params).await,
            "lock" => self.lock().await,
            "vault.select" => self.vault_select(&params).await,
            "vault.create" => self.vault_create(&params).await,
            "vault.set_default" => self.vault_set_default(&params).await,
            "profile.reset" => self.profile_reset().await,
            "generate" => {
                let length: Option<usize> = param(&params, "length")?;
                let symbols: Option<bool> = param(&params, "symbols")?;
                Ok(
                    json!({ "password": generate(length.unwrap_or(24), symbols.unwrap_or(true)).as_str() }),
                )
            }
            "qr.decode" => {
                let bytes = B64.decode(param::<String>(&params, "b64")?).context("image data")?;
                Ok(json!({ "text": crate::qr::decode(&bytes)? }))
            }
            "icon.fetch" => {
                let url: String = param(&params, "url")?;
                let f = crate::favicon::fetch(&url).await?;
                Ok(json!({ "b64": B64.encode(&f.data), "mime": f.mime }))
            }
            "qr.scan_screen" => Ok(json!({ "text": crate::qr::scan_screen().await? })),
            "clipboard.schedule_clear" => {
                let expected: String = param(&params, "expected_sha256")?;
                let delay = params
                    .get("delay_secs")
                    .and_then(Value::as_u64)
                    .unwrap_or(30)
                    .clamp(1, 120);
                schedule_clipboard_clear(expected, Duration::from_secs(delay));
                Ok(json!({ "scheduled": true }))
            }
            "audit" => {
                let limit: Option<usize> = param(&params, "limit")?;
                let text =
                    std::fs::read_to_string(config::home()?.join("audit.log")).unwrap_or_default();
                let lines: Vec<&str> = text.lines().collect();
                let start = lines.len().saturating_sub(limit.unwrap_or(200));
                Ok(json!({ "lines": lines[start..] }))
            }
            _ => self.with_vault(method, &params).await,
        }
    }

    /// The unlocked state, or an error once it was locked (by TTL, `pkc lock` or the UI).
    async fn shared(&self) -> Result<Shared> {
        let mut inner = self.inner.lock().await;
        let Some(shared) = inner.unlocked.clone() else {
            bail!("locked");
        };
        let mut st = shared.lock().await;
        if !st.closed && !st.ttl.is_zero() && st.last_used.elapsed() > st.ttl {
            daemon::audit("LOCK idle timeout");
            st.close();
            st.stop.notify_one();
        }
        if st.closed {
            drop(st);
            inner.unlocked = None;
            inner.hosting_agent = false;
            bail!("locked");
        }
        drop(st);
        Ok(shared)
    }

    async fn state(&self) -> Result<Value> {
        let configured = Config::exists();
        let unlocked = self.shared().await.ok();
        let cfg = if let Some(shared) = &unlocked {
            let vault_name = shared.lock().await.cfg.vault.clone();
            Config::load_vault(&vault_name).ok()
        } else if configured {
            self.active_config().await.ok()
        } else {
            None
        };
        let hosting = self.inner.lock().await.hosting_agent;
        let agent_running = match &cfg {
            Some(c) => daemon::is_running_for(c).await,
            None => daemon::is_running().await,
        };
        let mut out = json!({
            "version": env!("CARGO_PKG_VERSION"),
            "configured": configured,
            "home": config::home()?.display().to_string(),
            "unlocked": unlocked.is_some(),
            "agent": { "running": agent_running, "hosted": hosting },
            "can_scan_screen": cfg!(target_os = "macos"),
        });
        if let Some(cfg) = &cfg {
            out["pubky"] = json!(cfg.pubky);
            out["homeserver"] = json!(cfg.homeserver);
            out["homeserver_key"] = json!(cfg.homeserver_key().ok());
            out["identity"] = json!(match cfg.identity {
                Some(IdentityKind::Key) => "key",
                Some(IdentityKind::Grant) => "ring",
                None => "none",
            });
            out["testnet"] = json!(cfg.testnet);
            out["vault_path"] = json!(cfg.vault_path.display().to_string());
            out["remote_path"] = json!(cfg.remote_path);
            out["auto_sync"] = json!(cfg.auto_sync);
            out["synced"] = json!(crate::sync::SyncState::load(cfg).is_ok_and(|s| s.base_hash.is_some()));
            out["unlock_ttl_secs"] = json!(cfg.unlock_ttl_secs);
            out["allow_totp"] = json!(cfg.agent.allow_totp);
            out["bind_to_entry_host"] = json!(cfg.agent.bind_to_entry_host);
            out["vault"] = json!(cfg.vault);
            out["default_vault"] = json!(cfg.default_name());
            out["vaults"] = json!(cfg.vault_names());
        }
        if let Some(shared) = unlocked {
            let st = shared.lock().await;
            out["entries"] = json!(vault::list(&st.db, None).len());
            out["trash_count"] = json!(vault::list_trash(&st.db).len());
            out["last_sync"] = json!(st.last_sync);
            out["vault_rev"] = json!(st.vault_rev);
            out["idle_lock_in_secs"] = json!(if st.ttl.is_zero() {
                0
            } else {
                st.ttl.saturating_sub(st.last_used.elapsed()).as_secs()
            });
        }
        Ok(out)
    }

    fn setup_config(params: &Value) -> Result<Config> {
        let mut cfg = Config::new("production", Config::default_vault_path()?);
        Self::apply_homeserver(&mut cfg, params)?;
        Ok(cfg)
    }

    /// The `homeserver` (preset or key) and `testnet` params of setup and connect.
    fn apply_homeserver(cfg: &mut Config, params: &Value) -> Result<()> {
        let homeserver = opt_str(params, "homeserver").unwrap_or_else(|| "production".into());
        let testnet = params
            .get("testnet")
            .and_then(Value::as_bool)
            .unwrap_or(homeserver == "testnet");
        cfg.homeserver = if testnet {
            config::TESTNET_HOMESERVER.to_string()
        } else {
            config::resolve_homeserver(&homeserver)?
        };
        cfg.testnet = testnet;
        Ok(())
    }

    /// A Ring sign-in for setup, or with `connect` for a vault that was set up on this device only.
    async fn ring_start(&self, params: &Value) -> Result<Value> {
        let connect = params.get("connect").and_then(Value::as_bool).unwrap_or(false);
        let cfg = if connect {
            let mut cfg = self.active_config().await?;
            Self::apply_homeserver(&mut cfg, params)?;
            cfg
        } else {
            if Config::exists() {
                bail!("already set up");
            }
            config::ensure_private_dir(&config::home()?)?;
            Self::setup_config(params)?
        };
        let flow = identity::start_ring_flow(&cfg, opt_str(params, "invite"))?;
        let url = flow.authorization_url().to_string();
        let svg = qrcode::QrCode::new(url.as_bytes())
            .map(|c| {
                c.render::<qrcode::render::svg::Color<'_>>()
                    .min_dimensions(240, 240)
                    .quiet_zone(true)
                    .build()
            })
            .unwrap_or_default();
        let ring = Arc::new(Mutex::new(Ring::Pending));
        self.inner.lock().await.ring = Some(ring.clone());
        tokio::spawn(async move {
            let result = identity::finish_ring_flow(flow).await;
            *ring.lock().await = match result {
                Ok((pk, _)) => Ring::Approved(pk.to_string()),
                Err(e) => Ring::Failed(format!("{e:#}")),
            };
        });
        Ok(json!({ "url": url, "svg": svg }))
    }

    async fn ring_poll(&self) -> Result<Value> {
        let Some(ring) = self.inner.lock().await.ring.clone() else {
            bail!("no Ring sign-in in progress");
        };
        Ok(match &*ring.lock().await {
            Ring::Pending => json!({ "status": "pending" }),
            Ring::Approved(pk) => json!({ "status": "approved", "pubky": pk }),
            Ring::Failed(e) => json!({ "status": "failed", "error": e }),
        })
    }

    async fn setup(&self, params: &Value) -> Result<Value> {
        if Config::exists() {
            bail!("already set up ({})", Config::path()?.display());
        }
        let cfg = Self::setup_config(params)?;
        config::ensure_private_dir(&config::home()?)?;
        let offline = params
            .get("offline")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let invite = opt_str(params, "invite");
        let password: String = param(params, "password")?;
        let kind = opt_str(params, "identity").unwrap_or_else(|| {
            if offline {
                "none".into()
            } else {
                "new".into()
            }
        });
        let identity = match kind.as_str() {
            "none" => IdentityChoice::None,
            "new" => IdentityChoice::New { invite },
            "phrase" => IdentityChoice::Phrase {
                phrase: Zeroizing::new(
                    opt_str(params, "phrase")
                        .ok_or_else(|| anyhow!("enter the 12-word recovery phrase"))?
                        .split_whitespace()
                        .collect::<Vec<_>>()
                        .join(" ")
                        .to_lowercase(),
                ),
                invite,
            },
            "ring" => {
                let pubky = match self.ring_poll().await?.get("pubky").and_then(Value::as_str) {
                    Some(p) => p.to_string(),
                    None => bail!("approve the sign-in in Pubky Ring first"),
                };
                IdentityChoice::RingGrant { pubky }
            }
            other => bail!("unknown identity choice `{other}`"),
        };
        let mut import_path: Option<PathBuf> = None;
        let vault_choice = match opt_str(params, "import_b64") {
            Some(b64) => {
                let path = config::home()?.join("import.kdbx");
                config::write_private(&path, &B64.decode(b64).context("import file")?)?;
                import_path = Some(path.clone());
                VaultChoice::Import(path)
            }
            None => VaultChoice::Auto,
        };
        let plan = Plan {
            homeserver: cfg.homeserver.clone(),
            testnet: cfg.testnet,
            vault_path: cfg.vault_path.clone(),
            keyfile: None,
            identity,
            vault: vault_choice,
            password: Zeroizing::new(password),
            sync: !offline,
        };
        let result = onboard::run(plan).await;
        if let Some(p) = import_path {
            let _ = std::fs::remove_file(p);
        }
        let outcome = match result {
            Ok(o) => o,
            Err(e) => {
                // Leave no half-made profile behind so the user can retry.
                let _ = std::fs::remove_file(Config::path()?);
                return Err(e);
            }
        };
        self.inner.lock().await.ring = None;
        Ok(json!({
            "pubky": outcome.pubky,
            "recovery_phrase": outcome.recovery_phrase.as_ref().map(|p| p.as_str()),
            "vault_source": outcome.vault_source,
            "sync": outcome.sync,
        }))
    }

    /// Put a vault kept on this device only onto a homeserver: sign in (or sign up) with this
    /// device's identity, a recovery phrase or Pubky Ring, then sync. Nothing changes if it fails.
    async fn connect(&self, params: &Value) -> Result<Value> {
        let shared = self.shared().await?;
        let vault_name = shared.lock().await.cfg.vault.clone();
        let mut cfg = Config::load_vault(&vault_name)?;
        Self::apply_homeserver(&mut cfg, params)?;
        let invite = opt_str(params, "invite");
        let old_keypair = identity::load_keypair()?;
        let kind = opt_str(params, "identity").unwrap_or_else(|| {
            if old_keypair.is_some() {
                "key".into()
            } else {
                "new".into()
            }
        });
        let mut phrase = None;
        let mut created_phrase = None;
        match kind.as_str() {
            "key" => {
                let kp = old_keypair.clone().context("this device has no identity key; create one, restore a phrase, or use Pubky Ring")?;
                if identity::session(&cfg).await.is_err() {
                    identity::signup(&cfg, &kp, invite.as_deref()).await?;
                }
            }
            "new" => {
                let (words, kp) = identity::generate()?;
                cfg.identity = Some(IdentityKind::Key);
                cfg.pubky = Some(kp.public_key().to_string());
                identity::signup(&cfg, &kp, invite.as_deref()).await?;
                identity::store_keypair(&kp)?;
                created_phrase = Some(words.clone());
                phrase = Some(words);
            }
            "phrase" => {
                let words = opt_str(params, "phrase").ok_or_else(|| anyhow!("enter the 12-word recovery phrase"))?;
                let words = Zeroizing::new(words.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase());
                let kp = identity::keypair_from_phrase(&words)?;
                cfg.identity = Some(IdentityKind::Key);
                cfg.pubky = Some(kp.public_key().to_string());
                if let Err(e) = onboard::adopt_keypair(&cfg, &kp, invite.as_deref()).await {
                    if let Some(old) = &old_keypair {
                        let _ = identity::store_keypair(old);
                    } else {
                        let _ = secrets::delete(secrets::IDENTITY_SECRET);
                    }
                    return Err(e);
                }
                phrase = Some(words);
            }
            "ring" => {
                let pubky = match self.ring_poll().await?.get("pubky").and_then(Value::as_str) {
                    Some(p) => p.to_string(),
                    None => bail!("approve the sign-in in Pubky Ring first"),
                };
                cfg.identity = Some(IdentityKind::Grant);
                cfg.pubky = Some(pubky);
            }
            other => bail!("unknown identity choice `{other}`"),
        }
        cfg.auto_sync = true;

        let before = {
            let mut st = shared.lock().await;
            let before = st.cfg.clone();
            st.set_cfg(cfg.clone());
            before
        };
        let synced = daemon::sync_shared(&shared).await;
        let message = match synced {
            Ok(m) => m,
            Err(e) => {
                shared.lock().await.set_cfg(before);
                if matches!(kind.as_str(), "new" | "phrase") {
                    if let Some(old) = &old_keypair {
                        let _ = identity::store_keypair(old);
                    } else {
                        let _ = secrets::delete(secrets::IDENTITY_SECRET);
                    }
                }
                return Err(e);
            }
        };
        cfg.save()?;
        let cur_pw = {
            let mut st = shared.lock().await;
            st.cfg_mtime = daemon::config_mtime();
            st.creds.password.clone()
        };
        if let Some(words) = &phrase {
            if let Some(pw) = cur_pw {
                secrets::store_recovery_phrase(words, &pw)?;
            } else {
                secrets::store(secrets::RECOVERY_PHRASE, words)?;
            }
        }
        self.inner.lock().await.ring = None;
        Ok(json!({
            "pubky": cfg.pubky,
            "sync": message,
            "recovery_phrase": created_phrase.as_ref().map(|p| p.as_str()),
        }))
    }

    async fn unlock(&self, params: &Value) -> Result<Value> {
        if self.shared().await.is_ok() {
            return Ok(json!({ "unlocked": true }));
        }
        let start_gen = self.inner.lock().await.select_gen;
        let cfg = self.active_config().await?;
        let password: String = param(params, "password")?;
        let creds = unlock::credentials(&cfg, Zeroizing::new(password))?;
        let ttl = Duration::from_secs(match cfg.unlock_ttl_secs {
            0 => 0,
            s => s.max(60),
        });
        let (_, recovered) = unlock::open_or_recover_remote(&cfg, &creds)
            .await
            .inspect_err(|_| daemon::audit("UNLOCK-FAILED app"))?;
        let shared =
            daemon::open(cfg.clone(), creds, ttl).inspect_err(|_| daemon::audit("UNLOCK-FAILED app"))?;
        {
            let mut inner = self.inner.lock().await;
            if inner.select_gen != start_gen {
                shared.lock().await.close();
                bail!("vault selection changed while unlocking; try again");
            }
            if inner.unlocked.is_some() {
                shared.lock().await.close();
                return Ok(json!({ "unlocked": true, "hosting_agent": inner.hosting_agent }));
            }
            inner.active_vault = Some(cfg.vault.clone());
            inner.unlocked = Some(shared.clone());
        }
        let mut hosting = false;
        if self.host_agent && !daemon::is_running_for(&cfg).await {
            let (tx, rx) = tokio::sync::oneshot::channel();
            let s = shared.clone();
            tokio::spawn(async move {
                let _ = daemon::serve_shared(s, move |r| {
                    let _ = tx.send(r.is_ok());
                })
                .await;
            });
            hosting = rx.await.unwrap_or(false);
        } else {
            daemon::audit("UNLOCK app");
        }
        self.inner.lock().await.hosting_agent = hosting;
        Ok(json!({ "unlocked": true, "hosting_agent": hosting, "recovered": recovered }))
    }

    async fn vault_select(&self, params: &Value) -> Result<Value> {
        let name: String = param(params, "name")?;
        let cfg = Config::load_vault(&name)?;
        let current = self.active_config().await.ok().map(|c| c.vault);
        if current.as_deref() == Some(cfg.vault.as_str()) {
            let unlocked = self.shared().await.is_ok();
            return Ok(json!({ "vault": cfg.vault, "unlocked": unlocked }));
        }
        let _ = self.lock().await;
        let mut inner = self.inner.lock().await;
        inner.active_vault = Some(cfg.vault.clone());
        inner.select_gen = inner.select_gen.wrapping_add(1);
        Ok(json!({ "vault": cfg.vault, "unlocked": false }))
    }

    async fn vault_create(&self, params: &Value) -> Result<Value> {
        if !Config::exists() {
            bail!("not configured");
        }
        let name: String = param(params, "name")?;
        let password: String = param(params, "password")?;
        let import = match opt_str(params, "import_b64") {
            Some(b64) => Some(B64.decode(b64).context("import file")?),
            None => None,
        };
        let select = params.get("select").and_then(Value::as_bool).unwrap_or(true);
        let created = crate::vaults::create(&name, Zeroizing::new(password.clone()), import).await?;
        let mut unlocked = false;
        if select {
            let _ = self.lock().await;
            {
                let mut inner = self.inner.lock().await;
                inner.active_vault = Some(created.name.clone());
                inner.select_gen = inner.select_gen.wrapping_add(1);
            }
            self.unlock(&json!({ "password": password })).await?;
            unlocked = true;
        }
        Ok(json!({
            "name": created.name,
            "source": created.source,
            "sync": created.sync,
            "unlocked": unlocked,
        }))
    }

    async fn vault_set_default(&self, params: &Value) -> Result<Value> {
        let _ = self.shared().await?;
        let name: String = param(params, "name")?;
        crate::vaults::set_default(&name)?;
        Ok(json!({ "default_vault": name }))
    }

    /// Archive the current profile files (`config.toml`, vaults, sync state) into
    /// `<home>/backups/<timestamp>/` without deleting any KDBX file or touching Keychain items,
    /// returning the app to the setup flow.
    async fn profile_reset(&self) -> Result<Value> {
        let _ = self.lock().await;
        let home = config::home()?;
        let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S").to_string();
        let mut backup = home.join("backups").join(&stamp);
        let mut suffix = 1u32;
        while backup.exists() {
            backup = home.join("backups").join(format!("{stamp}-{suffix}"));
            suffix += 1;
        }
        config::ensure_private_dir(&backup)?;

        let entries = std::fs::read_dir(&home)?;
        for entry in entries.flatten() {
            let name = entry.file_name();
            let s = name.to_string_lossy();
            let should_move = s == "config.toml"
                || s == "vaults"
                || s.ends_with(".kdbx")
                || (s.starts_with("sync") && s.ends_with(".json"))
                || s == "audit.log";
            if should_move {
                let dst = backup.join(&name);
                std::fs::rename(entry.path(), &dst).with_context(|| {
                    format!("archive {} to {}", entry.path().display(), dst.display())
                })?;
            }
        }
        {
            let mut inner = self.inner.lock().await;
            inner.active_vault = None;
            inner.ring = None;
            inner.select_gen = inner.select_gen.wrapping_add(1);
        }
        Ok(json!({ "backup_dir": backup.display().to_string() }))
    }

    async fn lock(&self) -> Result<Value> {
        let mut inner = self.inner.lock().await;
        if let Some(shared) = inner.unlocked.take() {
            let mut st = shared.lock().await;
            if !st.closed {
                st.close();
                st.stop.notify_one();
                if !inner.hosting_agent {
                    daemon::audit("LOCK app");
                }
            }
        }
        inner.hosting_agent = false;
        Ok(json!({ "unlocked": false }))
    }

    async fn with_vault(&self, method: &str, params: &Value) -> Result<Value> {
        let shared = self.shared().await?;
        if method == "sync" {
            {
                let mut st = shared.lock().await;
                st.last_used = Instant::now();
                st.refresh_from_disk()?;
            }
            return Ok(json!({ "message": daemon::sync_shared(&shared).await? }));
        }
        if method == "passwd" {
            return self.passwd(&shared, params).await;
        }
        if method == "vault.remove" {
            let name: String = param(params, "name")?;
            let removing_active = shared.lock().await.cfg.vault == name;
            crate::vaults::remove(&name).await?;
            if removing_active {
                let _ = self.lock().await;
                let mut inner = self.inner.lock().await;
                inner.active_vault = Some(config::MAIN_VAULT.to_string());
                inner.select_gen = inner.select_gen.wrapping_add(1);
            }
            return Ok(json!({ "removed": name }));
        }
        let mut need_sync = false;
        let out = {
            let mut st = shared.lock().await;
            // Background TOTP refreshes must not defeat the inactivity auto-lock timer.
            if method != "entry.totp" {
                st.last_used = Instant::now();
            }
            st.refresh_from_disk()?;
            let id = || -> Result<String> { param(params, "id") };
            match method {
                "entries" => json!({
                    "entries": vault::list(&st.db, opt_str(params, "filter").as_deref()),
                    "groups": vault::groups(&st.db),
                    "icons": vault::icons(&st.db)
                        .into_iter()
                        .map(|(id, data)| (id, B64.encode(data)))
                        .collect::<std::collections::BTreeMap<_, _>>(),
                }),
                "entry.set_icon" => {
                    let png = match opt_str(params, "png_b64") {
                        Some(b) => Some(B64.decode(b).context("icon data")?),
                        None => None,
                    };
                    vault::set_icon(&mut st.db, &id()?, png)?;
                    st.persist()?;
                    need_sync = true;
                    json!({})
                }
                "entry.get" => json!(vault::entry_detail(&vault::find_entry(&st.db, &id()?)?)),
                "entry.history" => json!({ "versions": vault::entry_history(&vault::find_entry(&st.db, &id()?)?) }),
                "entry.restore" => {
                    let modified = opt_str(params, "modified");
                    let index: Option<usize> = params
                        .get("index")
                        .and_then(Value::as_u64)
                        .map(|n| n as usize);
                    let eid = vault::restore_version(
                        &mut st.db,
                        &id()?,
                        modified.as_deref(),
                        index,
                    )?;
                    st.persist()?;
                    let path = st
                        .db
                        .entry(eid)
                        .map(|e| vault::entry_path(&e))
                        .unwrap_or_default();
                    daemon::audit(&format!("RESTORE {path} (app)"));
                    need_sync = true;
                    json!({})
                }
                "entry.save" => {
                    let input: EntryInput = param(params, "entry")?;
                    let eid = vault::save_entry(&mut st.db, &input)?;
                    st.persist()?;
                    let path = st
                        .db
                        .entry(eid)
                        .map(|e| vault::entry_path(&e))
                        .unwrap_or_default();
                    daemon::audit(&format!("WRITE {path} (app)"));
                    need_sync = true;
                    json!({ "uuid": eid.uuid().to_string() })
                }
                "entry.delete" => {
                    let id = id()?;
                    vault::remove(&mut st.db, &id)?;
                    st.persist()?;
                    daemon::audit(&format!("REMOVE {id} (app)"));
                    need_sync = true;
                    json!({})
                }
                "trash.list" => json!({
                    "entries": vault::list_trash(&st.db),
                    "icons": vault::icons(&st.db)
                        .into_iter()
                        .map(|(id, data)| (id, B64.encode(data)))
                        .collect::<std::collections::BTreeMap<_, _>>(),
                }),
                "trash.restore" => {
                    let id = id()?;
                    let eid = vault::restore_from_trash(&mut st.db, &id)?;
                    st.persist()?;
                    daemon::audit(&format!("RESTORE-TRASH {id} (app)"));
                    need_sync = true;
                    json!({ "uuid": eid.uuid().to_string() })
                }
                "trash.delete" => {
                    let id = id()?;
                    vault::purge_from_trash(&mut st.db, &id)?;
                    st.persist()?;
                    daemon::audit(&format!("PURGE-TRASH {id} (app)"));
                    need_sync = true;
                    json!({})
                }
                "entry.totp" => {
                    let entry = vault::find_entry(&st.db, &id()?)?;
                    let otp = entry
                        .get_otp()
                        .map_err(|e| anyhow!("no usable TOTP: {e}"))?;
                    let code = otp.value_now().map_err(|e| anyhow!("{e}"))?;
                    json!({
                        "code": code.code,
                        "remaining": code.valid_for.as_secs(),
                        "period": code.period.as_secs(),
                    })
                }
                "attachment.get" => {
                    let name: String = param(params, "name")?;
                    let v = vault::resolve(
                        &st.db,
                        &vault::SecretRef {
                            entry: id()?,
                            field: format!("attachment:{name}"),
                        },
                    )?;
                    json!({ "b64": B64.encode(v.as_slice()) })
                }
                "attachment.add" => {
                    let name: String = param(params, "name")?;
                    let data = B64.decode(param::<String>(params, "b64")?)?;
                    vault::add_attachment(&mut st.db, &id()?, &name, data)?;
                    st.persist()?;
                    need_sync = true;
                    json!({})
                }
                "attachment.remove" => {
                    let name: String = param(params, "name")?;
                    vault::remove_attachment(&mut st.db, &id()?, &name)?;
                    st.persist()?;
                    need_sync = true;
                    json!({})
                }
                "settings.set" => {
                    let key: String = param(params, "key")?;
                    let value: String = param(params, "value")?;
                    let mut cfg = Config::load_vault(&st.cfg.vault)?;
                    cfg.set_key(&key, &value)?;
                    cfg.save()?;
                    if key == "unlock_ttl" {
                        st.ttl = Duration::from_secs(match cfg.unlock_ttl_secs {
                            0 => 0,
                            s => s.max(60),
                        });
                    }
                    if matches!(key.as_str(), "homeserver" | "remote_path") {
                        st.set_cfg(cfg);
                    } else {
                        st.cfg = cfg;
                        st.cfg_mtime = daemon::config_mtime();
                    }
                    json!({ "saved": key })
                }
                "vault.export" => {
                    let bytes = std::fs::read(&st.cfg.vault_path)
                        .with_context(|| format!("read {}", st.cfg.vault_path.display()))?;
                    let filename = if st.cfg.vault == config::MAIN_VAULT {
                        "pubkeychain-backup.kdbx".to_string()
                    } else {
                        format!("{}-backup.kdbx", st.cfg.vault)
                    };
                    json!({ "filename": filename, "b64": B64.encode(&bytes) })
                }
                "identity.phrase" => {
                    let password: String = param(params, "password")?;
                    let ok = st.creds.password.as_ref().is_some_and(|p| {
                        daemon::constant_time_eq(p.as_bytes(), password.as_bytes())
                    });
                    if !ok {
                        bail!("wrong master password");
                    }
                    let phrase = secrets::load_recovery_phrase(&password)?.ok_or_else(|| {
                        anyhow!("no recovery phrase on this device (signed in with Ring?)")
                    })?;
                    json!({ "phrase": phrase.as_str() })
                }
                other => bail!("unknown method `{other}`"),
            }
        };
        if need_sync {
            let sync_val = auto_sync(&shared).await;
            let mut obj = out;
            if let Some(map) = obj.as_object_mut() {
                map.insert("sync".into(), sync_val);
            }
            return Ok(obj);
        }
        Ok(out)
    }

    async fn passwd(&self, shared: &Shared, params: &Value) -> Result<Value> {
        let current: String = param(params, "current")?;
        let new: String = param(params, "new")?;
        let cfg = {
            let st = shared.lock().await;
            let ok = st
                .creds
                .password
                .as_ref()
                .is_some_and(|p| daemon::constant_time_eq(p.as_bytes(), current.as_bytes()));
            if !ok {
                bail!("wrong current master password");
            }
            if new.len() < 8 && st.cfg.keyfile.is_none() {
                bail!("choose a master password of at least 8 characters");
            }
            st.cfg.clone()
        };
        let has_remote = cfg.identity.is_some()
            && (cfg.auto_sync
                || crate::sync::SyncState::load(&cfg).is_ok_and(|s| s.base_hash.is_some()));
        if has_remote {
            let _ = daemon::sync_shared(shared).await?;
        }
        let new_creds = unlock::credentials(&cfg, Zeroizing::new(new.clone()))?;
        let bytes = {
            let mut st = shared.lock().await;
            st.last_used = Instant::now();
            let lock_path = st.cfg.vault_file("vault.lock")?;
            let _lock = config::FileLock::acquire(&lock_path)?;
            // Re-read under vault.lock and merge any external writes (KeePassXC / CLI) before re-keying.
            let disk_bytes = std::fs::read(&st.cfg.vault_path)?;
            let disk_hash = vault::sha256_hex(&disk_bytes);
            if disk_hash != st.disk_hash {
                let disk_db = vault::open_bytes(&disk_bytes, &st.creds)?;
                vault::merge(&mut st.db, &disk_db)?;
            }
            let bytes = vault::save_bytes(&mut st.db, &new_creds)?;
            config::write_private(&st.cfg.vault_path, &bytes)?;
            st.creds = new_creds;
            st.disk_hash = vault::sha256_hex(&bytes);
            st.write_gen = st.write_gen.wrapping_add(1);
            st.vault_rev = st.vault_rev.wrapping_add(1);
            bytes
        };
        if !self.inner.lock().await.hosting_agent && daemon::is_running_for(&cfg).await {
            let _ = daemon::request_to(&cfg, &crate::proto::Request::Lock).await;
        }
        if cfg.vault == config::MAIN_VAULT
            && let Err(e) = secrets::reencrypt_recovery_phrase(&current, &new)
        {
            daemon::audit(&format!("WARN phrase-reencrypt-failed: {e}"));
        }
        let remembered = secrets::master_password(&cfg);
        if secrets::load(&remembered)?.is_some() {
            let _ = secrets::store(&remembered, &new);
        }
        let touch_id_item = secrets::touch_id_master_password(&cfg);
        if secrets::load(&touch_id_item)?.is_some() {
            let _ = secrets::store(&touch_id_item, &new);
        }
        daemon::audit(&format!("PASSWD {} (app)", cfg.vault));
        let mut sync_msg = None;
        let mut sync_error = None;
        if has_remote {
            match identity::session(&cfg).await {
                Ok(session) => match crate::sync::push_bytes(&session, cfg.remote_path()?, bytes.clone()).await {
                    Ok(()) => {
                        let mut sync_state = crate::sync::SyncState::load(&cfg)?;
                        sync_state.base_hash = Some(vault::sha256_hex(&bytes));
                        sync_state.save(&cfg)?;
                        sync_msg = Some("homeserver copy updated".to_string());
                    }
                    Err(e) => sync_error = Some(format!("{e:#}")),
                },
                Err(e) => sync_error = Some(format!("{e:#}")),
            }
        }
        Ok(json!({ "changed": true, "sync": sync_msg, "sync_error": sync_error }))
    }
}

/// Clear the OS clipboard after `delay` only if its contents still match `expected_sha256`.
/// Works even when the browser tab is unfocused/closed or the desktop app is hidden to tray.
fn schedule_clipboard_clear(expected_sha256: String, delay: Duration) {
    tokio::spawn(async move {
        tokio::time::sleep(delay).await;
        let _ = tokio::task::spawn_blocking(move || clear_clipboard_if_match(&expected_sha256)).await;
    });
}

fn clear_clipboard_if_match(expected_sha256: &str) {
    #[cfg(target_os = "macos")]
    {
        use std::io::Write;
        use std::process::{Command, Stdio};
        let Ok(out) = Command::new("/usr/bin/pbpaste").output() else {
            return;
        };
        if !out.status.success() {
            return;
        }
        if vault::sha256_hex(&out.stdout) == expected_sha256
            && let Ok(mut child) = Command::new("/usr/bin/pbcopy")
                .stdin(Stdio::piped())
                .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(b"");
            }
            let _ = child.wait();
        }
    }
    #[cfg(target_os = "linux")]
    {
        use std::io::Write;
        use std::process::{Command, Stdio};
        let read = Command::new("wl-paste")
            .arg("-n")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .or_else(|| {
                Command::new("xclip")
                    .args(["-o", "-selection", "clipboard"])
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
            });
        let Some(out) = read else { return };
        if vault::sha256_hex(&out.stdout) != expected_sha256 {
            return;
        }
        let clear = Command::new("wl-copy")
            .stdin(Stdio::piped())
            .spawn()
            .or_else(|_| {
                Command::new("xclip")
                    .args(["-i", "-selection", "clipboard"])
                    .stdin(Stdio::piped())
                    .spawn()
            });
        if let Ok(mut child) = clear {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(b"");
            }
            let _ = child.wait();
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = expected_sha256;
    }
}

async fn auto_sync(shared: &Shared) -> Value {
    let should = {
        let st = shared.lock().await;
        st.cfg.auto_sync && st.cfg.identity.is_some()
    };
    if !should {
        return Value::Null;
    }
    match daemon::sync_shared(shared).await {
        Ok(m) => json!({ "ok": true, "message": m }),
        Err(e) => json!({ "ok": false, "message": format!("{e:#}") }),
    }
}

fn generate(len: usize, symbols: bool) -> Zeroizing<String> {
    use rand::Rng;
    const ALNUM: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const SYMS: &[u8] = b"-_.!@#%+=?";
    let set: Vec<u8> = if symbols {
        [ALNUM, SYMS].concat()
    } else {
        ALNUM.to_vec()
    };
    let mut rng = rand::rngs::OsRng;
    Zeroizing::new(
        (0..len.clamp(8, 128))
            .map(|_| set[rng.gen_range(0..set.len())] as char)
            .collect(),
    )
}
