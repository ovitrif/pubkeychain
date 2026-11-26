//! Machine-local secret storage: macOS Keychain, or an owner-only file under `PKC_HOME/secrets`.
//!
//! `PKC_SECRET_BACKEND=file` forces the file backend (headless boxes, tests).

use anyhow::{Context, Result};
use zeroize::Zeroizing;

use crate::config;

#[cfg(target_os = "macos")]
const SERVICE: &str = "pubkeychain";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Backend {
    Keychain,
    File,
}

fn marker() -> Result<std::path::PathBuf> {
    Ok(config::home()?.join("secret-backend"))
}

/// Backend selection: `PKC_SECRET_BACKEND`, then the profile's `secret-backend` file, then the platform default.
pub fn backend() -> Backend {
    let chosen = std::env::var("PKC_SECRET_BACKEND")
        .ok()
        .or_else(|| marker().ok().and_then(|p| std::fs::read_to_string(p).ok()))
        .map(|s| s.trim().to_lowercase());
    match chosen.as_deref() {
        Some("file") => Backend::File,
        _ if cfg!(target_os = "macos") => Backend::Keychain,
        _ => Backend::File,
    }
}

const ALL: [&str; 4] = [
    IDENTITY_SECRET,
    GRANT_SECRET,
    MASTER_PASSWORD,
    RECOVERY_PHRASE,
];

/// Move every stored secret to `target` and record the choice for this profile.
pub fn migrate(target: Backend) -> Result<usize> {
    let current = backend();
    let mut moved = 0;
    if current != target {
        let mut names: Vec<String> = ALL.iter().map(|s| s.to_string()).collect();
        names.push(format!("touch-id-{MASTER_PASSWORD}"));
        if let Ok(cfg) = config::Config::load() {
            for v in cfg.vault_names() {
                if let Ok(c) = cfg.for_vault(&v) {
                    let mp = master_password(&c);
                    names.push(touch_id_master_password(&c));
                    names.push(mp);
                }
            }
        }
        names.sort();
        names.dedup();
        for name in &names {
            if let Some(v) = load_in(current, name)? {
                // Never copy Touch ID passwords onto the plaintext file backend.
                if target == Backend::File && name.starts_with("touch-id-") {
                    delete_in(current, name)?;
                    continue;
                }
                store_in(target, name, &v)?;
                delete_in(current, name)?;
                moved += 1;
            }
        }
    }
    let label = match target {
        Backend::File => "file",
        Backend::Keychain => "keychain",
    };
    config::write_private(&marker()?, label.as_bytes())?;
    Ok(moved)
}

fn account(name: &str) -> Result<String> {
    // Scope keychain items per PKC_HOME so separate profiles never collide.
    let home = config::home()?;
    Ok(format!("{name}@{}", home.display()))
}

fn file_path(name: &str) -> Result<std::path::PathBuf> {
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
    {
        anyhow::bail!("invalid secret item name `{name}`");
    }
    Ok(config::home()?.join("secrets").join(name))
}

fn store_in(b: Backend, name: &str, value: &str) -> Result<()> {
    match b {
        Backend::File => config::write_private(&file_path(name)?, value.as_bytes()),
        Backend::Keychain => keychain_set(&account(name)?, value),
    }
}

fn load_in(b: Backend, name: &str) -> Result<Option<Zeroizing<String>>> {
    match b {
        Backend::File => {
            let path = file_path(name)?;
            if !path.exists() {
                return Ok(None);
            }
            let raw = std::fs::read_to_string(&path)
                .with_context(|| format!("read {}", path.display()))?;
            Ok(Some(Zeroizing::new(raw)))
        }
        Backend::Keychain => keychain_get(&account(name)?),
    }
}

fn delete_in(b: Backend, name: &str) -> Result<()> {
    match b {
        Backend::File => {
            let path = file_path(name)?;
            if path.exists() {
                std::fs::remove_file(path)?;
            }
            Ok(())
        }
        Backend::Keychain => keychain_delete(&account(name)?),
    }
}

pub fn store(name: &str, value: &str) -> Result<()> {
    store_in(backend(), name, value)
}

pub fn load(name: &str) -> Result<Option<Zeroizing<String>>> {
    load_in(backend(), name)
}

pub fn delete(name: &str) -> Result<()> {
    delete_in(backend(), name)
}

#[cfg(target_os = "macos")]
fn keychain_set(account: &str, value: &str) -> Result<()> {
    keyring::Entry::new(SERVICE, account)?
        .set_password(value)
        .context("write macOS Keychain item")
}

#[cfg(target_os = "macos")]
fn keychain_get(account: &str) -> Result<Option<Zeroizing<String>>> {
    match keyring::Entry::new(SERVICE, account)?.get_password() {
        Ok(v) => Ok(Some(Zeroizing::new(v))),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e).context("read macOS Keychain item"),
    }
}

#[cfg(target_os = "macos")]
fn keychain_delete(account: &str) -> Result<()> {
    match keyring::Entry::new(SERVICE, account)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e).context("delete macOS Keychain item"),
    }
}

#[cfg(not(target_os = "macos"))]
fn keychain_set(_: &str, _: &str) -> Result<()> {
    anyhow::bail!("no OS keychain on this platform; use PKC_SECRET_BACKEND=file")
}

#[cfg(not(target_os = "macos"))]
fn keychain_get(_: &str) -> Result<Option<Zeroizing<String>>> {
    anyhow::bail!("no OS keychain on this platform; use PKC_SECRET_BACKEND=file")
}

#[cfg(not(target_os = "macos"))]
fn keychain_delete(_: &str) -> Result<()> {
    Ok(())
}

pub const IDENTITY_SECRET: &str = "identity-secret";
pub const GRANT_SECRET: &str = "grant-secret";
pub const MASTER_PASSWORD: &str = "master-password";

/// The remembered master password's item for one vault (`pkc unlock --remember`).
pub fn master_password(cfg: &config::Config) -> String {
    if cfg.vault == config::MAIN_VAULT {
        MASTER_PASSWORD.to_string()
    } else {
        format!("{MASTER_PASSWORD}-{}", cfg.vault)
    }
}

/// The Touch ID master password item for one vault.
pub fn touch_id_master_password(cfg: &config::Config) -> String {
    format!("touch-id-{}", master_password(cfg))
}

pub const RECOVERY_PHRASE: &str = "recovery-phrase";
