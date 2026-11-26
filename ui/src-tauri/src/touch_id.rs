//! Touch ID unlock. The app keeps a copy of the master password in the profile's secret store
//! (the macOS Keychain by default) and reads it only after a fingerprint check.

use anyhow::{Context, Result, bail};
use pubkeychain::{config::Config, secrets, unlock, vault};
use zeroize::Zeroizing;

fn item(cfg: &Config) -> String {
    secrets::touch_id_master_password(cfg)
}

pub fn enabled() -> bool {
    if secrets::backend() != secrets::Backend::Keychain {
        return false;
    }
    Config::load()
        .ok()
        .and_then(|cfg| secrets::load(&item(&cfg)).ok().flatten())
        .is_some()
}

/// Save the master password for Touch ID after checking that it opens the vault.
pub fn enable(password: &str) -> Result<()> {
    if secrets::backend() != secrets::Backend::Keychain {
        bail!("Touch ID unlock requires the macOS Keychain secret backend");
    }
    let cfg = Config::load()?;
    let creds = unlock::credentials(&cfg, Zeroizing::new(password.to_string()))?;
    vault::open_file(&cfg.vault_path, &creds).context("wrong master password")?;
    secrets::store(&item(&cfg), password)
}

pub fn disable() -> Result<()> {
    secrets::delete(&item(&Config::load()?))
}

/// Ask for a fingerprint, then hand back the saved master password.
pub fn password() -> Result<Zeroizing<String>> {
    if secrets::backend() != secrets::Backend::Keychain {
        bail!("Touch ID unlock requires the macOS Keychain secret backend");
    }
    let cfg = Config::load()?;
    if secrets::load(&item(&cfg))?.is_none() {
        bail!("Touch ID unlock is off");
    }
    platform::authenticate("unlock your vault")?;
    secrets::load(&item(&cfg))?.context("Touch ID unlock is off")
}

pub fn available() -> bool {
    secrets::backend() == secrets::Backend::Keychain && platform::available()
}

#[cfg(target_os = "macos")]
mod platform {
    use anyhow::{Result, bail};
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_local_authentication::{LAContext, LAError, LAPolicy};

    const POLICY: LAPolicy = LAPolicy::DeviceOwnerAuthenticationWithBiometrics;

    pub fn available() -> bool {
        unsafe { LAContext::new().canEvaluatePolicy_error(POLICY).is_ok() }
    }

    /// Blocks until the system Touch ID sheet is answered.
    pub fn authenticate(reason: &str) -> Result<()> {
        let ctx = unsafe { LAContext::new() };
        unsafe { ctx.setLocalizedFallbackTitle(Some(&NSString::from_str("Use Master Password"))) };
        let (tx, rx) = std::sync::mpsc::channel();
        let reply = RcBlock::new(move |ok: Bool, err: *mut NSError| {
            let code = if err.is_null() { 0 } else { unsafe { (*err).code() } };
            let _ = tx.send((ok.as_bool(), code));
        });
        unsafe { ctx.evaluatePolicy_localizedReason_reply(POLICY, &NSString::from_str(reason), &reply) };
        let (ok, code) = rx.recv()?;
        if ok {
            Ok(())
        } else if [LAError::UserCancel.0, LAError::UserFallback.0, LAError::SystemCancel.0, LAError::AppCancel.0].contains(&code) {
            bail!("cancelled")
        } else {
            bail!("Touch ID failed ({code})")
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    pub fn available() -> bool {
        false
    }

    pub fn authenticate(_: &str) -> anyhow::Result<()> {
        anyhow::bail!("Touch ID needs macOS")
    }
}
