//! Diagnostics: confirm an anonymous reader cannot fetch a user's /priv vault.
use pubky::Pubky;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let user = std::env::args().nth(1).expect("usage: privcheck <pubky>");
    let user = user.strip_prefix("pubky").unwrap_or(&user).to_string();
    let pubky = Pubky::new()?;
    for path in [
        "/priv/pubkeychain/vault.kdbx",
        "/pub/pubkeychain/vault.kdbx",
    ] {
        let url = format!("pubky://{user}{path}");
        match pubky.public_storage().get(url.as_str()).await {
            Ok(r) => println!("{path}: HTTP {}", r.status()),
            Err(e) => println!("{path}: error {e}"),
        }
    }
    Ok(())
}
