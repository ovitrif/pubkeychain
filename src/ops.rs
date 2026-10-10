//! Agent-facing operations that use secrets without printing them.

use std::collections::BTreeMap;
use std::process::Stdio;

use anyhow::{Context, Result, anyhow, bail};
use base64::Engine as _;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use zeroize::Zeroizing;

use crate::config::Config;
use crate::proto::{Purpose, Request, Response};
use crate::{daemon, unlock};
use crate::redact::Redactor;

/// Resolve references through each vault's agent; `Work:Dev/GitHub` goes to the `Work` vault.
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

fn substitute(s: &str, map: &BTreeMap<String, Zeroizing<Vec<u8>>>) -> Result<Zeroizing<String>> {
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

pub struct RunSpec {
    /// `NAME=ref` pairs injected as environment variables.
    pub env: Vec<(String, String)>,
    /// A ref whose value is written to the child's stdin.
    pub stdin: Option<String>,
    pub argv: Vec<String>,
}

/// Run a command with secrets injected; stdout/stderr are redacted. Returns the exit code.
pub async fn run(spec: RunSpec) -> Result<i32> {
    let program = spec
        .argv
        .first()
        .ok_or_else(|| anyhow!("missing command after `--`"))?
        .clone();
    let mut refs: Vec<String> = spec.env.iter().map(|(_, r)| r.clone()).collect();
    if let Some(s) = &spec.stdin {
        refs.push(s.clone());
    }
    for a in &spec.argv {
        for p in placeholders(a) {
            if !refs.contains(&p) {
                refs.push(p);
            }
        }
    }
    let values = resolve(
        &refs,
        Purpose::Run {
            program: program.clone(),
        },
    )
    .await?;
    let map: BTreeMap<String, Zeroizing<Vec<u8>>> = refs.iter().cloned().zip(values).collect();

    let mut args = Vec::new();
    for a in &spec.argv[1..] {
        args.push(substitute(a, &map)?);
    }
    let mut cmd = tokio::process::Command::new(&program);
    cmd.args(args.iter().map(|a| a.as_str()));
    for (name, r) in &spec.env {
        let v = &map[r];
        let s = std::str::from_utf8(v).with_context(|| format!("{r} is not UTF-8; use --stdin"))?;
        cmd.env(name, s);
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    cmd.stdin(if spec.stdin.is_some() {
        Stdio::piped()
    } else {
        Stdio::inherit()
    });
    let mut child = cmd
        .spawn()
        .with_context(|| format!("cannot start `{program}`"))?;

    if let Some(r) = &spec.stdin {
        let mut stdin = child.stdin.take().expect("piped stdin");
        let data = map[r].clone();
        tokio::spawn(async move {
            let _ = stdin.write_all(&data).await;
            let _ = stdin.shutdown().await;
        });
    }

    let secrets: Vec<Vec<u8>> = map.values().map(|v| v.to_vec()).collect();
    let pump = |mut src: Box<dyn tokio::io::AsyncRead + Unpin + Send>,
                to_stderr: bool,
                secrets: Vec<Vec<u8>>| {
        tokio::spawn(async move {
            let mut red = Redactor::new(secrets.iter().map(Vec::as_slice));
            let mut buf = vec![0u8; 8192];
            let mut out: Box<dyn tokio::io::AsyncWrite + Unpin + Send> = if to_stderr {
                Box::new(tokio::io::stderr())
            } else {
                Box::new(tokio::io::stdout())
            };
            loop {
                match src.read(&mut buf).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let chunk = red.feed(&buf[..n]);
                        let _ = out.write_all(&chunk).await;
                        let _ = out.flush().await;
                    }
                }
            }
            let _ = out.write_all(&red.finish()).await;
            let _ = out.flush().await;
        })
    };
    let so = pump(
        Box::new(child.stdout.take().expect("stdout")),
        false,
        secrets.clone(),
    );
    let se = pump(
        Box::new(child.stderr.take().expect("stderr")),
        true,
        secrets,
    );
    let status = child.wait().await?;
    let _ = so.await;
    let _ = se.await;
    Ok(status.code().unwrap_or(1))
}

pub struct HttpSpec {
    pub method: String,
    pub url: String,
    pub headers: Vec<String>,
    pub body: Option<String>,
    pub include_headers: bool,
}

/// Make an HTTP request with `{{ref}}` placeholders in URL, headers and body.
pub async fn http(spec: HttpSpec) -> Result<i32> {
    let url_probe = url::Url::parse(&spec.url.replace("{{", "").replace("}}", ""))
        .or_else(|_| url::Url::parse(&spec.url))
        .with_context(|| format!("invalid URL {}", spec.url))?;
    let host = url_probe
        .host_str()
        .ok_or_else(|| anyhow!("URL has no host"))?
        .to_string();
    if url_probe.scheme() != "https" && host != "localhost" && host != "127.0.0.1" {
        bail!("refusing to send secrets over plain HTTP to {host}");
    }
    let mut refs = placeholders(&spec.url);
    for h in &spec.headers {
        refs.extend(placeholders(h));
    }
    if let Some(b) = &spec.body {
        refs.extend(placeholders(b));
    }
    refs.dedup();
    let values = resolve(&refs, Purpose::Http { host: host.clone() }).await?;
    let map: BTreeMap<String, Zeroizing<Vec<u8>>> = refs.iter().cloned().zip(values).collect();

    let client = reqwest::Client::builder()
        .user_agent(concat!("pkc/", env!("CARGO_PKG_VERSION")))
        .build()?;
    let method = reqwest::Method::from_bytes(spec.method.to_uppercase().as_bytes())?;
    let url = substitute(&spec.url, &map)?;
    let mut req = client.request(method, url.as_str());
    for h in &spec.headers {
        let h = substitute(h, &map)?;
        let (k, v) = h
            .split_once(':')
            .ok_or_else(|| anyhow!("header must be `Name: value`"))?;
        req = req.header(k.trim(), v.trim());
    }
    if let Some(b) = &spec.body {
        req = req.body(substitute(b, &map)?.to_string());
    }
    let resp = req.send().await?;
    let status = resp.status();
    let mut red = Redactor::new(map.values().map(|v| v.as_slice()));
    let mut out = Vec::new();
    if spec.include_headers {
        out.extend_from_slice(format!("HTTP {status}\n").as_bytes());
        for (k, v) in resp.headers() {
            out.extend_from_slice(
                format!("{k}: {}\n", v.to_str().unwrap_or("<binary>")).as_bytes(),
            );
        }
        out.push(b'\n');
    }
    out.extend_from_slice(&resp.bytes().await?);
    let mut stdout = tokio::io::stdout();
    stdout.write_all(&red.redact_all(&out)).await?;
    stdout.flush().await?;
    if !spec.include_headers {
        eprintln!("HTTP {status}");
    }
    Ok(if status.is_success() { 0 } else { 22 })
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
}
