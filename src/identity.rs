//! Pubky identities and sessions.

use anyhow::{Context, Result, anyhow, bail};
use bip39::{Language, Mnemonic};
use pubky::{Capabilities, ClientId, Keypair, Pubky, PubkySession, PublicKey};
use zeroize::Zeroizing;

use crate::config::{self, Config, IdentityKind};
use crate::secrets;

/// Generate a 12-word recovery phrase and its keypair, derived the way Pubky Ring does
/// (BIP39 seed with an empty passphrase; the first 32 bytes are the ed25519 secret key).
pub fn generate() -> Result<(Zeroizing<String>, Keypair)> {
    let mnemonic = Mnemonic::generate_in(Language::English, 12)?;
    let phrase = Zeroizing::new(mnemonic.to_string());
    let kp = keypair_from_phrase(&phrase)?;
    Ok((phrase, kp))
}

pub fn keypair_from_phrase(phrase: &str) -> Result<Keypair> {
    let normalized = phrase
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    let mnemonic =
        Mnemonic::parse_in(Language::English, &normalized).context("invalid recovery phrase")?;
    let seed = Zeroizing::new(mnemonic.to_seed(""));
    let mut secret = Zeroizing::new([0u8; 32]);
    secret.copy_from_slice(&seed[..32]);
    Ok(Keypair::from_secret(&secret))
}

pub fn keypair_from_recovery_file(bytes: &[u8], passphrase: &str) -> Result<Keypair> {
    pubky::recovery_file::decrypt_recovery_file(bytes, passphrase)
        .map_err(|e| anyhow!("cannot decrypt recovery file: {e}"))
}

pub fn recovery_file(kp: &Keypair, passphrase: &str) -> Vec<u8> {
    pubky::recovery_file::create_recovery_file(kp, passphrase)
}

pub fn sdk(cfg: &Config) -> Result<Pubky> {
    if cfg.testnet {
        Ok(Pubky::testnet()?)
    } else {
        Ok(Pubky::new()?)
    }
}

pub fn store_keypair(kp: &Keypair) -> Result<()> {
    secrets::store(secrets::IDENTITY_SECRET, &hex::encode(kp.secret()))
}

pub fn load_keypair() -> Result<Option<Keypair>> {
    let Some(hexed) = secrets::load(secrets::IDENTITY_SECRET)? else {
        return Ok(None);
    };
    let bytes = Zeroizing::new(hex::decode(hexed.as_str()).context("corrupt stored identity")?);
    let secret: [u8; 32] = bytes
        .as_slice()
        .try_into()
        .map_err(|_| anyhow!("corrupt stored identity"))?;
    Ok(Some(Keypair::from_secret(&secret)))
}

/// Capabilities pkc needs: read/write of the directory holding the vault.
pub fn capabilities(cfg: &Config) -> Result<Capabilities> {
    let path = cfg.remote_path()?;
    let dir = match path.rfind('/') {
        Some(i) => &path[..=i],
        None => bail!("bad remote path"),
    };
    format!("{dir}:rw")
        .parse::<Capabilities>()
        .map_err(|e| anyhow!("{e}"))
}

/// Sign up `kp` on the configured homeserver (needs an invite code on staging/production).
pub async fn signup(cfg: &Config, kp: &Keypair, invite: Option<&str>) -> Result<()> {
    let hs = PublicKey::try_from(cfg.homeserver_key()?.as_str())?;
    let signer = sdk(cfg)?.signer(kp.clone());
    signer
        .signup(&hs, invite)
        .await
        .map_err(|e| anyhow!("signup failed: {e}"))?;
    Ok(())
}

/// Open an authenticated session using whatever identity this machine holds.
pub async fn session(cfg: &Config) -> Result<PubkySession> {
    let pubky = sdk(cfg)?;
    match cfg.identity {
        Some(IdentityKind::Key) => {
            let kp = load_keypair()?.ok_or_else(|| {
                anyhow!("identity secret missing from the secret store; run `pkc setup`")
            })?;
            let signer = pubky.signer(kp);
            signer
                .signin(ClientId::new(config::CLIENT_ID)?)
                .await
                .map_err(|e| anyhow!("sign-in failed: {e}"))
        }
        Some(IdentityKind::Grant) => {
            let token = secrets::load(secrets::GRANT_SECRET)?.ok_or_else(|| {
                anyhow!("Ring grant missing from the secret store; run `pkc login --ring`")
            })?;
            pubky
                .restore_session(&token)
                .await
                .map_err(|e| anyhow!("Ring session restore failed: {e}"))
        }
        None => bail!("no pubky identity configured; run `pkc setup`"),
    }
}

/// Start a Pubky Ring grant flow. Returns the authorization URL and a future that resolves
/// once the user approves it in Ring.
pub fn start_ring_flow(
    cfg: &Config,
    signup_invite: Option<String>,
) -> Result<pubky::PubkyGrantAuthFlow> {
    let pubky = sdk(cfg)?;
    let caps = capabilities(cfg)?.normalize();
    let kind = match signup_invite {
        Some(code) => {
            let hs = PublicKey::try_from(cfg.homeserver_key()?.as_str())?;
            pubky::AuthFlowKind::signup(hs, Some(code))
        }
        None => pubky::AuthFlowKind::signin(),
    };
    let mut builder =
        pubky::PubkyGrantAuthFlow::builder(&caps, kind, ClientId::new(config::CLIENT_ID)?)
            .client(pubky.client().clone());
    if let Ok(relay) = std::env::var("PKC_AUTH_RELAY") {
        builder = builder.relay(relay.parse()?);
    } else if cfg.testnet {
        builder = builder.relay("http://localhost:15412/inbox".parse()?);
    }
    Ok(builder.start()?)
}

pub async fn finish_ring_flow(
    flow: pubky::PubkyGrantAuthFlow,
) -> Result<(PublicKey, PubkySession)> {
    let session = flow
        .await_approval()
        .await
        .map_err(|e| anyhow!("Ring approval failed: {e}"))?;
    let grant = session
        .as_grant()
        .ok_or_else(|| anyhow!("expected a grant session"))?;
    let token = grant
        .export_local_secret()
        .await
        .ok_or_else(|| anyhow!("grant session is not exportable"))?;
    secrets::store(secrets::GRANT_SECRET, &token)?;
    Ok((session.public_key(), session))
}

/// Render a URL as a terminal QR code (two rows per character).
pub fn qr(text: &str) -> String {
    use qrcode::{QrCode, render::unicode::Dense1x2};
    match QrCode::new(text.as_bytes()) {
        Ok(code) => code.render::<Dense1x2>().quiet_zone(true).build(),
        Err(_) => String::new(),
    }
}
