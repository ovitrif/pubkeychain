//! Vault sync with the homeserver: pull, KeePass merge on divergence, push.

use anyhow::{Context, Result, anyhow, bail};
use keepass::Database;
use pubky::PubkySession;
use serde::{Deserialize, Serialize};

use crate::config::{self, Config};
use crate::vault::{self, Credentials};

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct SyncState {
    /// SHA-256 of the vault bytes last seen on (or pushed to) the homeserver.
    pub base_hash: Option<String>,
    pub last_sync_unix: Option<u64>,
}

impl SyncState {
    fn path(cfg: &Config) -> Result<std::path::PathBuf> {
        cfg.vault_file("sync.json")
    }
    pub fn load(cfg: &Config) -> Result<Self> {
        let p = Self::path(cfg)?;
        if !p.exists() {
            return Ok(Self::default());
        }
        Ok(serde_json::from_slice(&std::fs::read(p)?)?)
    }
    pub fn save(&self, cfg: &Config) -> Result<()> {
        config::write_private(&Self::path(cfg)?, &serde_json::to_vec_pretty(self)?)
    }
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub async fn pull_bytes(session: &PubkySession, path: &str) -> Result<Option<Vec<u8>>> {
    let storage = session.storage();
    if !storage
        .exists(path)
        .await
        .map_err(|e| anyhow!("homeserver: {e}"))?
    {
        return Ok(None);
    }
    let resp = storage
        .get(path)
        .await
        .map_err(|e| anyhow!("homeserver GET {path}: {e}"))?;
    let status = resp.status();
    if status.as_u16() == 404 {
        return Ok(None);
    }
    if !status.is_success() {
        bail!("homeserver GET {path}: HTTP {status}");
    }
    Ok(Some(resp.bytes().await?.to_vec()))
}

pub async fn push_bytes(session: &PubkySession, path: &str, data: Vec<u8>) -> Result<()> {
    let resp = session
        .storage()
        .put(path, data)
        .await
        .map_err(|e| anyhow!("homeserver PUT {path}: {e}"))?;
    if !resp.status().is_success() {
        bail!("homeserver PUT {path}: HTTP {}", resp.status());
    }
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
pub enum SyncOutcome {
    UpToDate,
    Pushed,
    Pulled,
    Merged { changes: usize },
}

impl std::fmt::Display for SyncOutcome {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::UpToDate => write!(f, "up to date"),
            Self::Pushed => write!(f, "pushed local changes"),
            Self::Pulled => write!(f, "pulled remote changes"),
            Self::Merged { changes } => write!(
                f,
                "merged remote changes ({changes} merge events) and pushed"
            ),
        }
    }
}

/// Two-way sync of the local vault file with the homeserver copy.
///
/// `db` is the unlocked local database; it is updated in place when remote changes arrive.
pub async fn sync(
    cfg: &Config,
    session: &PubkySession,
    db: &mut Database,
    creds: &Credentials,
) -> Result<SyncOutcome> {
    let path = cfg.remote_path()?;
    let mut state = SyncState::load(cfg)?;
    let local_bytes = std::fs::read(&cfg.vault_path)
        .with_context(|| format!("read {}", cfg.vault_path.display()))?;
    let local_hash = vault::sha256_hex(&local_bytes);
    let remote = pull_bytes(session, path).await?;

    let outcome = match remote {
        None => {
            push_bytes(session, path, local_bytes).await?;
            state.base_hash = Some(local_hash);
            SyncOutcome::Pushed
        }
        Some(remote_bytes) => {
            let remote_hash = vault::sha256_hex(&remote_bytes);
            let remote_changed = state.base_hash.as_deref() != Some(remote_hash.as_str());
            let local_changed = state.base_hash.as_deref() != Some(local_hash.as_str());
            if remote_hash == local_hash {
                state.base_hash = Some(local_hash);
                SyncOutcome::UpToDate
            } else if !remote_changed {
                push_bytes(session, path, local_bytes).await?;
                state.base_hash = Some(local_hash);
                SyncOutcome::Pushed
            } else if !local_changed {
                *db = vault::open_bytes(&remote_bytes, creds)
                    .context("the homeserver copy does not open with this master password")?;
                config::write_private(&cfg.vault_path, &remote_bytes)?;
                state.base_hash = Some(remote_hash);
                SyncOutcome::Pulled
            } else {
                let remote_db = vault::open_bytes(&remote_bytes, creds)
                    .context("the homeserver copy does not open with this master password")?;
                let changes = vault::merge(db, &remote_db)?;
                let merged = vault::save_bytes(db, creds)?;
                config::write_private(&cfg.vault_path, &merged)?;
                push_bytes(session, path, merged.clone()).await?;
                state.base_hash = Some(vault::sha256_hex(&merged));
                SyncOutcome::Merged { changes }
            }
        }
    };
    state.last_sync_unix = Some(now());
    state.save(cfg)?;
    Ok(outcome)
}

/// Fetch the homeserver copy into the local vault path (fresh device / restore).
pub async fn clone_remote(cfg: &Config, session: &PubkySession) -> Result<bool> {
    let path = cfg.remote_path()?;
    match pull_bytes(session, path).await? {
        None => Ok(false),
        Some(bytes) => {
            config::write_private(&cfg.vault_path, &bytes)?;
            let mut state = SyncState::load(cfg)?;
            state.base_hash = Some(vault::sha256_hex(&bytes));
            state.last_sync_unix = Some(now());
            state.save(cfg)?;
            Ok(true)
        }
    }
}
