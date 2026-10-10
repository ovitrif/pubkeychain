//! Machine-local secret storage: macOS Keychain, or an owner-only file under `PKC_HOME/secrets`.
//!
//! `PKC_SECRET_BACKEND=file` forces the file backend (headless boxes, tests).

use anyhow::{Context, Result};
use zeroize::Zeroizing;

use crate::config;

const SERVICE: &str = "pubkeychain";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Backend {
    Keychain,
    File,
}

pub fn backend() -> Backend {
    if std::env::var("PKC_SECRET_BACKEND").as_deref() == Ok("file") {
        return Backend::File;
    }
    if cfg!(target_os = "macos") {
        Backend::Keychain
    } else {
        Backend::File
    }
}

fn account(name: &str) -> Result<String> {
    // Scope keychain items per PKC_HOME so separate profiles never collide.
    let home = config::home()?;
    Ok(format!("{name}@{}", home.display()))
}

fn file_path(name: &str) -> Result<std::path::PathBuf> {
    Ok(config::home()?.join("secrets").join(name))
}

pub fn store(name: &str, value: &str) -> Result<()> {
    match backend() {
        Backend::File => config::write_private(&file_path(name)?, value.as_bytes()),
        Backend::Keychain => keychain_set(&account(name)?, value),
    }
}

pub fn load(name: &str) -> Result<Option<Zeroizing<String>>> {
    match backend() {
        Backend::File => {
            let path = file_path(name)?;
            if !path.exists() {
                return Ok(None);
            }
            let raw = std::fs::read_to_string(&path)
                .with_context(|| format!("read {}", path.display()))?;
            Ok(Some(Zeroizing::new(raw.trim().to_string())))
        }
        Backend::Keychain => keychain_get(&account(name)?),
    }
}

pub fn delete(name: &str) -> Result<()> {
    match backend() {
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
pub const RECOVERY_PHRASE: &str = "recovery-phrase";
