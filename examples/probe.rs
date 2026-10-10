//! Diagnostics: resolve a homeserver's pkarr record and try an HTTPS request to it.
use pubky::{Pubky, PublicKey};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let hs = std::env::args()
        .nth(1)
        .unwrap_or_else(|| pubkeychain::config::STAGING_HOMESERVER.into());
    let pubky = Pubky::new()?;
    let key = PublicKey::try_from(hs.as_str())?;
    let packet = pubky
        .client()
        .pkarr()
        .resolve(&key, pubky::pkarr::ResolvePolicy::NetworkOnly)
        .await;
    match &packet {
        Ok(p) => {
            for rr in p.all_resource_records() {
                println!("rr: {} {:?}", rr.name, rr.rdata);
            }
        }
        Err(e) => println!("no pkarr record for {hs}: {e}"),
    }
    let url = format!("https://{hs}/");
    match pubky
        .client()
        .request(pubky::Method::GET, &url)
        .send()
        .await
    {
        Ok(r) => println!("GET {url} -> {}", r.status()),
        Err(e) => println!("GET {url} -> error: {e:?}"),
    }
    Ok(())
}
