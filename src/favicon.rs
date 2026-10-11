//! Find and download a website's icon for an entry (UI only; agents never trigger this).

use std::time::Duration;

use anyhow::{Context, Result, anyhow, bail};
use reqwest::Url;

const MAX_PAGE: usize = 512 * 1024;
const MAX_ICON: usize = 512 * 1024;

pub struct Favicon {
    pub data: Vec<u8>,
    pub mime: String,
}

/// The best icon the site at `url` offers: a large `<link rel=icon>` or apple-touch-icon from its
/// home page, else `/favicon.ico`.
pub async fn fetch(url: &str) -> Result<Favicon> {
    let raw = url.trim();
    let url = if raw.contains("://") { raw.to_string() } else { format!("https://{raw}") };
    let url = Url::parse(&url).context("not a website address")?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        bail!("only http and https websites have icons");
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent("Mozilla/5.0 (Macintosh) Pubkeychain")
        .build()?;
    let home = url.join("/")?;
    let mut candidates = Vec::new();
    if let Ok(resp) = client.get(home.clone()).send().await
        && resp.status().is_success()
    {
        let base = resp.url().clone();
        if let Ok(body) = read_limited(resp, MAX_PAGE).await {
            candidates = icon_links(&String::from_utf8_lossy(&body), &base);
        }
    }
    candidates.push(home.join("/favicon.ico")?);
    let mut last = anyhow!("no icon found");
    for c in candidates {
        match download(&client, c).await {
            Ok(f) => return Ok(f),
            Err(e) => last = e,
        }
    }
    Err(last).with_context(|| format!("no icon found for {}", url.host_str().unwrap_or_default()))
}

async fn read_limited(mut resp: reqwest::Response, max: usize) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    while let Some(chunk) = resp.chunk().await? {
        out.extend_from_slice(&chunk);
        if out.len() > max {
            bail!("response too large");
        }
    }
    Ok(out)
}

async fn download(client: &reqwest::Client, url: Url) -> Result<Favicon> {
    if let Some(data) = url.as_str().strip_prefix("data:") {
        bail!("inline icon ({} bytes) not supported", data.len());
    }
    let resp = client.get(url).send().await?;
    if !resp.status().is_success() {
        bail!("HTTP {}", resp.status());
    }
    let header = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let data = read_limited(resp, MAX_ICON).await?;
    let mime = sniff(&data, &header).ok_or_else(|| anyhow!("not an image"))?;
    Ok(Favicon { data, mime: mime.to_string() })
}

fn sniff(data: &[u8], header: &str) -> Option<&'static str> {
    Some(match data {
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [0xff, 0xd8, ..] => "image/jpeg",
        [b'G', b'I', b'F', ..] => "image/gif",
        [0, 0, 1, 0, ..] => "image/x-icon",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        _ if header.contains("svg") || data.windows(4).take(512).any(|w| w == b"<svg") => {
            "image/svg+xml"
        }
        _ => return None,
    })
}

/// Icon links from a page, best first: bigger declared sizes, then apple-touch-icon, then SVG.
fn icon_links(html: &str, base: &Url) -> Vec<Url> {
    let mut found: Vec<(u32, Url)> = Vec::new();
    let lower = html.to_ascii_lowercase();
    let mut at = 0;
    while let Some(i) = lower[at..].find("<link") {
        let start = at + i;
        let end = lower[start..].find('>').map_or(lower.len(), |e| start + e);
        let tag = &html[start..end];
        at = end;
        let rel = attr(tag, "rel").unwrap_or_default().to_ascii_lowercase();
        if !rel.split_whitespace().any(|r| r == "icon" || r == "apple-touch-icon" || r == "apple-touch-icon-precomposed") {
            continue;
        }
        let Some(href) = attr(tag, "href") else { continue };
        let Ok(url) = base.join(href.trim()) else { continue };
        let sizes = attr(tag, "sizes").unwrap_or_default();
        let declared = sizes
            .split_whitespace()
            .filter_map(|s| s.split(['x', 'X']).next()?.parse::<u32>().ok())
            .max();
        let svg = url.path().ends_with(".svg") || attr(tag, "type").is_some_and(|t| t.contains("svg"));
        let score = if svg {
            1000
        } else {
            declared.unwrap_or(if rel.contains("apple") { 180 } else { 32 })
        };
        found.push((score.min(1000), url));
    }
    found.sort_by_key(|a| std::cmp::Reverse(a.0));
    found.into_iter().map(|(_, u)| u).collect()
}

fn attr<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let lower = tag.to_ascii_lowercase();
    let mut from = 0;
    while let Some(i) = lower[from..].find(name) {
        let pos = from + i;
        from = pos + name.len();
        let before_ok = pos == 0 || !lower.as_bytes()[pos - 1].is_ascii_alphanumeric() && lower.as_bytes()[pos - 1] != b'-';
        let rest = lower[from..].trim_start();
        if !before_ok || !rest.starts_with('=') {
            continue;
        }
        let value_at = tag.len() - rest.len() + 1;
        let v = tag[value_at..].trim_start();
        let quote = v.chars().next()?;
        return Some(if quote == '"' || quote == '\'' {
            v[1..].split(quote).next().unwrap_or("")
        } else {
            v.split(|c: char| c.is_whitespace() || c == '>').next().unwrap_or("")
        });
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_large_and_svg_icons() {
        let base = Url::parse("https://example.com/login").unwrap();
        let html = r#"<head>
            <link rel="icon" href="/favicon-16.png" sizes="16x16">
            <link rel='apple-touch-icon' href='/apple.png'>
            <LINK REL="shortcut icon" HREF="https://cdn.example.com/f.ico">
            <link href="/icon.svg" rel="icon" type="image/svg+xml">
            <link rel="stylesheet" href="/x.css">
        </head>"#;
        let got: Vec<String> = icon_links(html, &base).iter().map(|u| u.to_string()).collect();
        assert_eq!(
            got,
            [
                "https://example.com/icon.svg",
                "https://example.com/apple.png",
                "https://cdn.example.com/f.ico",
                "https://example.com/favicon-16.png",
            ]
        );
    }

    #[test]
    fn sniffs_images() {
        assert_eq!(sniff(b"\x89PNG....", ""), Some("image/png"));
        assert_eq!(sniff(b"<?xml?><svg>", "text/plain"), Some("image/svg+xml"));
        assert_eq!(sniff(b"<html>", "text/html"), None);
    }
}
