//! First-run setup shared by `pkc init` (flags) and `pkc setup` (TUI).

use std::path::PathBuf;

use anyhow::{Context, Result, bail};
use pubky::Keypair;
use zeroize::Zeroizing;

use crate::config::{self, Config, IdentityKind};
use crate::vault::{self, Credentials};
use crate::{identity, secrets, sync};

pub enum IdentityChoice {
    /// Local vault only: no Pubky identity yet; connect a homeserver and identity later.
    None,
    /// Create a new pubky and sign it up with an invite code.
    New { invite: Option<String> },
    /// Restore from a 12-word recovery phrase (Pubky Ring compatible).
    Phrase {
        phrase: Zeroizing<String>,
        invite: Option<String>,
    },
    /// Restore from an encrypted `.pkarr` recovery file.
    RecoveryFile {
        path: PathBuf,
        passphrase: Zeroizing<String>,
        invite: Option<String>,
    },
    /// A Ring grant was already stored by `identity::finish_ring_flow`.
    RingGrant { pubky: String },
}

pub enum VaultChoice {
    /// Use the homeserver copy if present, otherwise create a new vault.
    Auto,
    New,
    Import(PathBuf),
}

pub struct Plan {
    pub homeserver: String,
    pub testnet: bool,
    pub vault_path: PathBuf,
    pub keyfile: Option<PathBuf>,
    pub identity: IdentityChoice,
    pub vault: VaultChoice,
    pub password: Zeroizing<String>,
    pub sync: bool,
}

pub struct Outcome {
    pub pubky: Option<String>,
    /// Present only when a new identity was created here.
    pub recovery_phrase: Option<Zeroizing<String>>,
    pub vault_source: &'static str,
    pub sync: Option<String>,
}

/// Store the keypair and sign in, or sign up when the homeserver does not know it yet.
pub(crate) async fn adopt_keypair(cfg: &Config, kp: &Keypair, invite: Option<&str>) -> Result<()> {
    identity::store_keypair(kp)?;
    // Probe the homeserver: an existing account signs in; a new one needs signup.
    match identity::session(cfg).await {
        Ok(_) => Ok(()),
        Err(signin_err) => match invite {
            Some(code) => identity::signup(cfg, kp, Some(code)).await,
            None if cfg.testnet => identity::signup(cfg, kp, None).await,
            None => Err(signin_err
                .context("this pubky is not signed up on the homeserver; pass an invite code")),
        },
    }
}

pub async fn run(plan: Plan) -> Result<Outcome> {
    let mut cfg = Config::new(&plan.homeserver, plan.vault_path.clone());
    cfg.homeserver = config::resolve_homeserver(&plan.homeserver).or_else(|e| {
        if plan.testnet {
            Ok(plan.homeserver.clone())
        } else {
            Err(e)
        }
    })?;
    cfg.testnet = plan.testnet;
    cfg.keyfile = plan.keyfile.clone();
    cfg.auto_sync = plan.sync;
    config::ensure_private_dir(&config::home()?)?;

    if matches!(plan.identity, IdentityChoice::None) && plan.sync {
        bail!("a Pubky identity is required to sync with a homeserver");
    }

    // Validate password & any local import BEFORE generating keys or burning an invite code.
    let creds = Credentials {
        password: Some(plan.password.clone()),
        keyfile: None,
    }
    .with_keyfile_path(plan.keyfile.as_deref())?;
    match &plan.vault {
        VaultChoice::Import(path) => {
            vault::open_file(path, &creds)
                .context("the KeePass file does not open with this password")?;
        }
        VaultChoice::New => {
            if plan.password.len() < 8 && plan.keyfile.is_none() {
                bail!("choose a master password of at least 8 characters");
            }
        }
        VaultChoice::Auto => {
            // Only enforce minimum length up-front for brand-new/local vaults; restored accounts
            // may be opening an existing remote vault with an older password.
            if matches!(plan.identity, IdentityChoice::New { .. } | IdentityChoice::None)
                && plan.password.len() < 8
                && plan.keyfile.is_none()
            {
                bail!("choose a master password of at least 8 characters");
            }
        }
    }

    let mut wrote_identity = false;
    let mut wrote_phrase = false;
    let mut wrote_vault = false;
    let mut recovery_phrase = None;
    let id_res: Result<()> = async {
        match &plan.identity {
            IdentityChoice::None => {}
            IdentityChoice::New { invite } => {
                let (phrase, kp) = identity::generate()?;
                if plan.sync {
                    identity::signup(&cfg, &kp, invite.as_deref()).await?;
                }
                identity::store_keypair(&kp)?;
                wrote_identity = true;
                if !plan.password.is_empty() {
                    secrets::store_recovery_phrase(&phrase, &plan.password)?;
                    wrote_phrase = true;
                }
                cfg.pubky = Some(kp.public_key().to_string());
                cfg.identity = Some(IdentityKind::Key);
                recovery_phrase = Some(phrase);
            }
            IdentityChoice::Phrase { phrase, invite } => {
                let kp = identity::keypair_from_phrase(phrase)?;
                cfg.identity = Some(IdentityKind::Key);
                if plan.sync {
                    adopt_keypair(&cfg, &kp, invite.as_deref()).await?;
                } else {
                    identity::store_keypair(&kp)?;
                }
                wrote_identity = true;
                if !plan.password.is_empty() {
                    secrets::store_recovery_phrase(phrase, &plan.password)?;
                    wrote_phrase = true;
                }
                cfg.pubky = Some(kp.public_key().to_string());
            }
            IdentityChoice::RecoveryFile {
                path,
                passphrase,
                invite,
            } => {
                let bytes =
                    std::fs::read(path).with_context(|| format!("read {}", path.display()))?;
                let kp = identity::keypair_from_recovery_file(&bytes, passphrase)?;
                cfg.identity = Some(IdentityKind::Key);
                if plan.sync {
                    adopt_keypair(&cfg, &kp, invite.as_deref()).await?;
                } else {
                    identity::store_keypair(&kp)?;
                }
                wrote_identity = true;
                cfg.pubky = Some(kp.public_key().to_string());
            }
            IdentityChoice::RingGrant { pubky } => {
                cfg.identity = Some(IdentityKind::Grant);
                cfg.pubky = Some(pubky.clone());
            }
        }
        Ok(())
    }
    .await;
    if let Err(e) = id_res {
        if wrote_identity {
            let _ = secrets::delete(secrets::IDENTITY_SECRET);
        }
        if wrote_phrase {
            let _ = secrets::delete(secrets::RECOVERY_PHRASE);
        }
        return Err(e);
    }

    let finish_res: Result<Outcome> = async {
        let session = if plan.sync {
            Some(identity::session(&cfg).await?)
        } else {
            None
        };

        let mut vault_source = "new";
        let mut have_vault = false;
        if let (VaultChoice::Auto, Some(s)) = (&plan.vault, &session)
            && sync::clone_remote(&cfg, s).await?
        {
            wrote_vault = true;
            vault::open_file(&cfg.vault_path, &creds)
                .context("the vault on the homeserver does not open with this master password")?;
            vault_source = "homeserver";
            have_vault = true;
        }
        if !have_vault {
            match &plan.vault {
                VaultChoice::Import(path) => {
                    vault::open_file(path, &creds)?;
                    let bytes = std::fs::read(path)?;
                    config::write_private(&cfg.vault_path, &bytes)?;
                    wrote_vault = true;
                    vault_source = "imported";
                }
                VaultChoice::New | VaultChoice::Auto => {
                    if plan.password.len() < 8 && plan.keyfile.is_none() {
                        bail!("choose a master password of at least 8 characters");
                    }
                    let mut db = vault::new_database("pubkeychain");
                    let bytes = vault::save_bytes(&mut db, &creds)?;
                    config::write_private(&cfg.vault_path, &bytes)?;
                    wrote_vault = true;
                }
            }
        }
        cfg.save()?;

        // Once config and vault are saved, a transient push error must not destroy a freshly
        // created identity or hide its 12-word recovery phrase; background/manual sync retries it.
        let mut sync_msg = None;
        if let Some(s) = &session {
            let mut db = vault::open_file(&cfg.vault_path, &creds)?;
            sync_msg = Some(match sync::sync(&cfg, s, &mut db, &creds).await {
                Ok(o) => o.to_string(),
                Err(e) => format!("not synced yet: {e:#}"),
            });
        }
        Ok(Outcome {
            pubky: cfg.pubky.clone(),
            recovery_phrase,
            vault_source,
            sync: sync_msg,
        })
    }
    .await;
    if let Err(e) = finish_res {
        if wrote_identity {
            let _ = secrets::delete(secrets::IDENTITY_SECRET);
        }
        if wrote_phrase {
            let _ = secrets::delete(secrets::RECOVERY_PHRASE);
        }
        if wrote_vault {
            let _ = std::fs::remove_file(&cfg.vault_path);
        }
        return Err(e);
    }
    finish_res
}
