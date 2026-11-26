//! More vaults under the same identity: create, find on the homeserver, remove.

use anyhow::{Context, Result, bail};
use zeroize::Zeroizing;

use crate::config::{self, Config};
use crate::proto::Request;
use crate::{daemon, identity, secrets, sync, unlock, vault};

const REMOTE_DIR: &str = "/priv/pubkeychain/vaults/";

pub struct Created {
    pub name: String,
    /// `created`, `imported` or `homeserver` (an existing vault of this name was downloaded).
    pub source: &'static str,
    pub sync: Option<String>,
}

/// Add a vault. If the homeserver already has a vault of this name it is downloaded and must
/// open with `password`; otherwise the vault starts empty or from `import` (KDBX bytes).
pub async fn create(name: &str, password: Zeroizing<String>, import: Option<Vec<u8>>) -> Result<Created> {
    let mut cfg = Config::load_vault(config::MAIN_VAULT)?;
    if cfg.has_vault(name) {
        bail!("a vault named `{name}` already exists");
    }
    let spec = Config::new_vault_spec(name)?;
    if password.len() < 8 && import.is_none() {
        bail!("choose a master password of at least 8 characters");
    }
    cfg.vaults.push(spec);
    let vc = cfg.for_vault(name)?;
    let creds = unlock::credentials(&vc, password)?;
    // Offline profiles (auto-sync off) never contact the homeserver; `pkc sync` can publish later.
    let session = match vc.identity {
        Some(_) if vc.auto_sync => Some(identity::session(&vc).await?),
        _ => None,
    };
    let fail = |e: anyhow::Error| {
        let _ = std::fs::remove_file(&vc.vault_path);
        let _ = vc.vault_file("sync.json").map(std::fs::remove_file);
        e
    };
    let source = if let Some(bytes) = import {
        vault::open_bytes(&bytes, &creds).context("the KeePass file does not open with this password")?;
        if let Some(s) = &session
            && let Some(remote) = sync::pull_bytes(s, vc.remote_path()?).await?
        {
            vault::open_bytes(&remote, &creds).context(format!(
                "the homeserver already has a vault named `{name}` and it does not open with this password"
            ))?;
        }
        config::write_private(&vc.vault_path, &bytes)?;
        "imported"
    } else if let Some(s) = &session
        && sync::clone_remote(&vc, s).await?
    {
        vault::open_file(&vc.vault_path, &creds)
            .context(format!("the homeserver already has a vault named `{name}` and it does not open with this password"))
            .map_err(fail)?;
        "homeserver"
    } else {
        let mut db = vault::new_database(name);
        config::write_private(&vc.vault_path, &vault::save_bytes(&mut db, &creds)?)?;
        "created"
    };
    cfg.save().map_err(fail)?;
    let mut sync_msg = None;
    if let Some(s) = &session
        && source != "homeserver"
    {
        let mut db = vault::open_file(&vc.vault_path, &creds)?;
        sync_msg = Some(match sync::sync(&vc, s, &mut db, &creds).await {
            Ok(o) => o.to_string(),
            Err(e) => format!("not synced yet: {e:#}"),
        });
    }
    daemon::audit(&format!("VAULT-NEW {name} ({source})"));
    Ok(Created { name: name.to_string(), source, sync: sync_msg })
}

/// Vault names on the homeserver that this device has not added yet.
pub async fn remote_only(cfg: &Config) -> Result<Vec<String>> {
    if cfg.identity.is_none() || !cfg.auto_sync {
        return Ok(Vec::new());
    }
    let session = identity::session(cfg).await?;
    let list = match session.storage().list(REMOTE_DIR)?.shallow(true).send().await {
        Ok(l) => l,
        Err(_) => return Ok(Vec::new()),
    };
    Ok(list
        .into_iter()
        .filter_map(|r| {
            let path = r.path.as_str().to_string();
            let file = path.strip_prefix(REMOTE_DIR)?.strip_suffix(".kdbx")?.to_string();
            (config::validate_vault_name(&file).is_ok() && !cfg.has_vault(&file)).then_some(file)
        })
        .collect())
}

/// Forget a vault on this device: lock it, delete the local copy. The homeserver copy stays.
///
/// Refuses to discard unsynced local changes on a synced vault.
pub async fn remove(name: &str) -> Result<()> {
    if name == config::MAIN_VAULT {
        bail!("the main vault cannot be removed");
    }
    let vc = Config::load_vault(name)?;
    if vc.auto_sync
        && vc.identity.is_some()
        && vc.vault_path.exists()
        && let Ok(bytes) = std::fs::read(&vc.vault_path)
    {
        let local_hash = vault::sha256_hex(&bytes);
        let base_hash = sync::SyncState::load(&vc).ok().and_then(|s| s.base_hash);
        if base_hash.as_deref() != Some(local_hash.as_str()) {
            if daemon::is_running_for(&vc).await {
                match daemon::request_to(&vc, &Request::Sync).await? {
                    crate::proto::Response::Ok { .. } => {}
                    crate::proto::Response::Error { message } => {
                        bail!("vault `{name}` has unsynced local changes and sync failed: {message}");
                    }
                    _ => bail!("vault `{name}` has unsynced local changes"),
                }
            } else {
                bail!("vault `{name}` has unsynced local changes; run `pkc --vault {name} sync` first");
            }
        }
    }
    if daemon::is_running_for(&vc).await {
        let _ = daemon::request_to(&vc, &Request::Lock).await;
    }
    let _ = std::fs::remove_file(&vc.vault_path);
    let _ = std::fs::remove_file(vc.vault_file("sync.json")?);
    secrets::delete(&secrets::master_password(&vc))?;
    secrets::delete(&secrets::touch_id_master_password(&vc))?;
    let mut cfg = Config::load_vault(config::MAIN_VAULT)?;
    cfg.vaults.retain(|v| v.name != name);
    if cfg.default_vault.as_deref() == Some(name) {
        cfg.default_vault = None;
    }
    cfg.save()?;
    daemon::audit(&format!("VAULT-REMOVE {name}"));
    Ok(())
}

/// Make `name` the vault that commands and unprefixed references use.
pub fn set_default(name: &str) -> Result<()> {
    let mut cfg = Config::load_vault(config::MAIN_VAULT)?;
    if !cfg.has_vault(name) {
        bail!("no vault named `{name}` (see `pkc vault list`)");
    }
    cfg.default_vault = (name != config::MAIN_VAULT).then(|| name.to_string());
    cfg.save()
}
