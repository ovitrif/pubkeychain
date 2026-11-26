//! Agent-facing operations that use secrets without printing them.
//!
//! `run` and `http` execute inside the unlocked vault's daemon so raw secret values never cross
//! the Unix socket and child processes never inherit an untrusted agent environment.

use std::collections::BTreeMap;
use std::io::IsTerminal;

use anyhow::{Context, Result, anyhow, bail};
use base64::Engine as _;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use zeroize::Zeroizing;

use crate::config::Config;
use crate::proto::{Purpose, Request, Response};
use crate::{daemon, unlock};

/// Resolve references through each vault's agent (`totp` and `reveal` only).
pub async fn resolve(refs: &[String], purpose: Purpose) -> Result<Vec<Zeroizing<Vec<u8>>>> {
    if refs.is_empty() {
        return Ok(Vec::new());
    }
    let cfg = Config::load()?;
    let mut groups: BTreeMap<String, (Config, Vec<(usize, String)>)> = BTreeMap::new();
    for (i, raw) in refs.iter().enumerate() {
        let (vault, rest) = cfg.split_ref(raw);
        let vc = match vault {
            Some(v) => cfg.for_vault(&v)?,
            None => cfg.clone(),
        };
        groups
            .entry(vc.vault.clone())
            .or_insert_with(|| (vc, Vec::new()))
            .1
            .push((i, rest.to_string()));
    }
    let mut out: Vec<Option<Zeroizing<Vec<u8>>>> = (0..refs.len()).map(|_| None).collect();
    for (vc, items) in groups.into_values() {
        unlock::ensure_unlocked(&vc).await?;
        let req = Request::Resolve {
            refs: items.iter().map(|(_, r)| r.clone()).collect(),
            purpose: purpose.clone(),
        };
        match daemon::request_to(&vc, &req).await? {
            Response::Secrets { values } => {
                for ((i, _), v) in items.iter().zip(values) {
                    out[*i] = Some(Zeroizing::new(
                        base64::engine::general_purpose::STANDARD.decode(v)?,
                    ));
                }
            }
            Response::Error { message } => bail!(message),
            other => bail!("unexpected agent response: {other:?}"),
        }
    }
    out.into_iter()
        .map(|v| v.ok_or_else(|| anyhow!("the agent returned too few secrets")))
        .collect()
}

/// Entries of every unlocked vault. Paths outside the selected vault carry their vault (`Work:Dev/GitHub`),
/// so they work as references as listed. Also returns the names of locked vaults.
pub async fn list_all(filter: Option<String>) -> Result<(Vec<crate::vault::EntryInfo>, Vec<String>)> {
    let cfg = Config::load()?;
    let mut entries = Vec::new();
    let mut locked = Vec::new();
    for name in cfg.vault_names() {
        let vc = cfg.for_vault(&name)?;
        if !daemon::is_running_for(&vc).await && unlock::ensure_unlocked(&vc).await.is_err() {
            locked.push(name);
            continue;
        }
        match daemon::request_to(&vc, &Request::List { filter: filter.clone() }).await? {
            Response::Entries { entries: list } => {
                for mut e in list {
                    if vc.vault != cfg.vault {
                        e.path = format!("{}:{}", vc.vault, e.path);
                    }
                    entries.push(e);
                }
            }
            Response::Error { message } if message.contains("locked") => locked.push(name),
            Response::Error { message } => bail!(message),
            other => bail!("unexpected agent response: {other:?}"),
        }
    }
    Ok((entries, locked))
}

/// The vault config and bare path for `Work:Dev/GitHub` (or the selected vault for an unprefixed path).
pub fn route(path: &str) -> Result<(Config, String)> {
    let cfg = Config::load()?;
    match cfg.split_ref(path) {
        (Some(v), rest) => Ok((cfg.for_vault(&v)?, rest.to_string())),
        (None, _) => Ok((cfg, path.to_string())),
    }
}

/// Find `{{ref}}` placeholders in a string.
pub fn placeholders(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = s;
    while let Some(start) = rest.find("{{") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("}}") else { break };
        let r = after[..end].trim().to_string();
        if !r.is_empty() && !out.contains(&r) {
            out.push(r);
        }
        rest = &after[end + 2..];
    }
    out
}

pub(crate) fn substitute(
    s: &str,
    map: &BTreeMap<String, Zeroizing<Vec<u8>>>,
) -> Result<Zeroizing<String>> {
    let mut out = Zeroizing::new(String::new());
    let mut rest = s;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        let Some(end) = after.find("}}") else {
            out.push_str(&rest[start..]);
            return Ok(out);
        };
        let key = after[..end].trim();
        let v = map
            .get(key)
            .ok_or_else(|| anyhow!("unresolved placeholder {key}"))?;
        out.push_str(std::str::from_utf8(v).context("secret is not UTF-8; use --stdin or a file")?);
        rest = &after[end + 2..];
    }
    out.push_str(rest);
    Ok(out)
}

/// Replace `{{...}}` placeholders with a safe alphanumeric token and ensure no placeholder sits
/// inside the URL scheme, credentials, host or port.
pub(crate) fn validate_http_url(template: &str) -> Result<url::Url> {
    let Some((scheme, after_scheme)) = template.split_once("://") else {
        bail!("invalid URL {template}");
    };
    if scheme.contains("{{") || scheme.contains("}}") {
        bail!("placeholders are not allowed in the URL scheme");
    }
    let authority_end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let authority = &after_scheme[..authority_end];
    if authority.contains("{{") || authority.contains("}}") {
        bail!("placeholders are not allowed in the URL host, port or credentials");
    }
    let mut scrubbed = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(start) = rest.find("{{") {
        scrubbed.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        let Some(end) = after.find("}}") else {
            scrubbed.push_str(&rest[start..]);
            rest = "";
            break;
        };
        scrubbed.push_str("PKCPH");
        rest = &after[end + 2..];
    }
    scrubbed.push_str(rest);
    let url = url::Url::parse(&scrubbed).with_context(|| format!("invalid URL {template}"))?;
    let host = url
        .host_str()
        .ok_or_else(|| anyhow!("URL has no host"))?;
    let allowed_scheme = match url.scheme() {
        "https" => true,
        "http" => matches!(host, "localhost" | "127.0.0.1" | "[::1]"),
        other => bail!("refusing unsupported URL scheme `{other}`"),
    };
    if !allowed_scheme {
        bail!("refusing to send secrets over plain HTTP to {host}");
    }
    Ok(url)
}

/// Confirm that substituting secret values did not alter the URL's scheme, host, port or userinfo.
pub(crate) fn verify_final_http_url(expected: &url::Url, actual_str: &str) -> Result<url::Url> {
    let actual = url::Url::parse(actual_str).context("substituted URL is invalid")?;
    if actual.scheme() != expected.scheme()
        || actual.host_str() != expected.host_str()
        || actual.port_or_known_default() != expected.port_or_known_default()
        || actual.username() != expected.username()
        || actual.password() != expected.password()
    {
        bail!("secret substitution attempted to alter the request target");
    }
    Ok(actual)
}

/// Pick the single vault that owns all `refs` and strip its `Vault:` prefix from each reference.
fn resolve_single_vault(cfg: &Config, refs: &[String]) -> Result<(Config, BTreeMap<String, String>)> {
    let mut chosen: Option<String> = None;
    let mut stripped = BTreeMap::new();
    for raw in refs {
        let (vault, rest) = cfg.split_ref(raw);
        let target = vault.unwrap_or_else(|| cfg.vault.clone());
        match &chosen {
            Some(prev) if prev != &target => {
                bail!("all secrets in one `pkc run` or `pkc http` call must belong to the same vault (`{prev}` vs `{target}`)");
            }
            None => chosen = Some(target),
            _ => {}
        }
        stripped.insert(raw.clone(), rest.to_string());
    }
    let vc = match chosen {
        Some(v) => cfg.for_vault(&v)?,
        None => cfg.clone(),
    };
    Ok((vc, stripped))
}

fn rewrite_placeholders(s: &str, stripped: &BTreeMap<String, String>) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        let Some(end) = after.find("}}") else {
            out.push_str(&rest[start..]);
            return out;
        };
        let key = after[..end].trim();
        out.push_str("{{");
        out.push_str(stripped.get(key).map(String::as_str).unwrap_or(key));
        out.push_str("}}");
        rest = &after[end + 2..];
    }
    out.push_str(rest);
    out
}

pub struct RunSpec {
    /// `NAME=ref` pairs injected as environment variables.
    pub env: Vec<(String, String)>,
    /// A ref whose value is written to the child's stdin.
    pub stdin: Option<String>,
    pub argv: Vec<String>,
}

/// Run a command inside the vault daemon with secrets injected and stdout/stderr redacted.
pub async fn run(spec: RunSpec) -> Result<i32> {
    if spec.argv.is_empty() {
        bail!("missing command after `--`");
    }
    let mut refs: Vec<String> = spec.env.iter().map(|(_, r)| r.clone()).collect();
    if let Some(s) = &spec.stdin {
        refs.push(s.clone());
    }
    for a in &spec.argv[1..] {
        for p in placeholders(a) {
            if !refs.contains(&p) {
                refs.push(p);
            }
        }
    }
    // If no secret is referenced, run locally without touching the agent daemon.
    if refs.is_empty() {
        let status = tokio::process::Command::new(&spec.argv[0])
            .args(&spec.argv[1..])
            .status()
            .await
            .with_context(|| format!("cannot start `{}`", spec.argv[0]))?;
        return Ok(status.code().unwrap_or(1));
    }
    let cfg = Config::load()?;
    let (vc, stripped) = resolve_single_vault(&cfg, &refs)?;
    unlock::ensure_unlocked(&vc).await?;

    let env = spec
        .env
        .into_iter()
        .map(|(k, r)| (k, stripped.get(&r).cloned().unwrap_or(r)))
        .collect();
    let stdin_ref = spec
        .stdin
        .map(|r| stripped.get(&r).cloned().unwrap_or(r));
    let stdin_b64 = if stdin_ref.is_none() && !std::io::stdin().is_terminal() {
        let mut buf = Vec::new();
        let mut stdin = tokio::io::stdin();
        let mut limited = (&mut stdin).take(10 * 1024 * 1024 + 1);
        limited.read_to_end(&mut buf).await?;
        if buf.len() > 10 * 1024 * 1024 {
            bail!("piped stdin exceeds 10 MiB limit");
        }
        (!buf.is_empty()).then(|| base64::engine::general_purpose::STANDARD.encode(buf))
    } else {
        None
    };
    let mut argv = Vec::with_capacity(spec.argv.len());
    argv.push(spec.argv[0].clone());
    for a in &spec.argv[1..] {
        argv.push(rewrite_placeholders(a, &stripped));
    }
    let cwd = std::env::current_dir()
        .ok()
        .map(|p| p.to_string_lossy().to_string());

    let req = Request::Run {
        env,
        stdin_ref,
        stdin_b64,
        argv,
        cwd,
    };
    match daemon::request_to(&vc, &req).await? {
        Response::RunResult {
            exit_code,
            stdout_b64,
            stderr_b64,
        } => {
            let so = base64::engine::general_purpose::STANDARD.decode(stdout_b64)?;
            let se = base64::engine::general_purpose::STANDARD.decode(stderr_b64)?;
            if !so.is_empty() {
                let mut stdout = tokio::io::stdout();
                stdout.write_all(&so).await?;
                stdout.flush().await?;
            }
            if !se.is_empty() {
                let mut stderr = tokio::io::stderr();
                stderr.write_all(&se).await?;
                stderr.flush().await?;
            }
            Ok(exit_code)
        }
        Response::Error { message } => bail!(message),
        other => bail!("unexpected agent response: {other:?}"),
    }
}

pub struct HttpSpec {
    pub method: String,
    pub url: String,
    pub headers: Vec<String>,
    pub body: Option<String>,
    pub include_headers: bool,
}

/// Make an HTTPS request inside the vault daemon with `{{ref}}` placeholders in URL, headers and body.
pub async fn http(spec: HttpSpec) -> Result<i32> {
    validate_http_url(&spec.url)?;
    let cfg = Config::load()?;
    let mut refs = placeholders(&spec.url);
    for h in &spec.headers {
        refs.extend(placeholders(h));
    }
    if let Some(b) = &spec.body {
        refs.extend(placeholders(b));
    }
    refs.sort();
    refs.dedup();
    let (vc, stripped) = resolve_single_vault(&cfg, &refs)?;
    unlock::ensure_unlocked(&vc).await?;

    let req = Request::Http {
        method: spec.method,
        url: rewrite_placeholders(&spec.url, &stripped),
        headers: spec
            .headers
            .iter()
            .map(|h| rewrite_placeholders(h, &stripped))
            .collect(),
        body: spec.body.as_deref().map(|b| rewrite_placeholders(b, &stripped)),
        include_headers: spec.include_headers,
    };
    match daemon::request_to(&vc, &req).await? {
        Response::HttpResult {
            status,
            reason,
            body_b64,
        } => {
            let body = base64::engine::general_purpose::STANDARD.decode(body_b64)?;
            let mut stdout = tokio::io::stdout();
            stdout.write_all(&body).await?;
            stdout.flush().await?;
            if !spec.include_headers {
                if reason.is_empty() {
                    eprintln!("HTTP {status}");
                } else {
                    eprintln!("HTTP {status} {reason}");
                }
            }
            Ok(if (200..300).contains(&status) { 0 } else { 22 })
        }
        Response::Error { message } => bail!(message),
        other => bail!("unexpected agent response: {other:?}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_placeholders() {
        assert_eq!(
            placeholders("Bearer {{ GitHub/token }} and {{x#user}}"),
            vec!["GitHub/token", "x#user"]
        );
        assert!(placeholders("no refs").is_empty());
    }

    #[test]
    fn blocks_url_authority_placeholder_bypasses() {
        assert!(validate_http_url("https://{{api.github.com#username}}@evil.com/steal").is_err());
        assert!(validate_http_url("https://evil.com{{@api.openai.com/x}}").is_err());
        assert!(validate_http_url("https://api.github.com:{{Dev/Port}}/v1").is_err());
        assert!(validate_http_url("ftp://localhost/file").is_err());
        assert!(validate_http_url("http://example.com/v1").is_err());
        assert!(validate_http_url("http://127.0.0.1:8080/ok").is_ok());
        assert!(validate_http_url("https://api.github.com/items/{{Dev/Id}}?k={{Dev/Key}}").is_ok());
    }
}
