//! Minimal MCP (Model Context Protocol) stdio server exposing pkc to agents.
//!
//! Every tool goes through the same daemon policy checks as the CLI; no tool returns a secret.

use anyhow::Result;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use crate::daemon;
use crate::proto::{NewEntry, Request, Response};

const PROTOCOL_VERSION: &str = "2025-06-18";

fn tools() -> Value {
    json!([
        {
            "name": "pkc_list",
            "description": "List keychain entries (paths, usernames, URLs, field names). Never returns secret values. Use the `path` as a secret reference: `Path/To/Entry` for the password, or `Path/To/Entry#field` (username, url, totp, any custom field, attachment:<name>). Entries of other vaults are listed as `Vault:Path/To/Entry`; keep that prefix in references.",
            "inputSchema": {"type": "object", "properties": {"filter": {"type": "string", "description": "Case-insensitive substring of path, URL, username or tag"}}}
        },
        {
            "name": "pkc_run",
            "description": "Run a local command with secrets injected as environment variables, on stdin, or via {{ref}} placeholders in arguments. Output is returned with secret values redacted. Example: command=[\"gh\",\"api\",\"user\"], env={\"GH_TOKEN\":\"Dev/GitHub#token\"}.",
            "inputSchema": {
                "type": "object",
                "required": ["command"],
                "properties": {
                    "command": {"type": "array", "items": {"type": "string"}, "description": "argv; {{ref}} placeholders are substituted"},
                    "env": {"type": "object", "additionalProperties": {"type": "string"}, "description": "ENV_NAME -> secret reference"},
                    "stdin": {"type": "string", "description": "Secret reference written to the command's stdin (e.g. for --password-stdin)"}
                }
            }
        },
        {
            "name": "pkc_http",
            "description": "Make an HTTPS request with {{ref}} placeholders in url, headers or body (e.g. header \"Authorization: Bearer {{Dev/GitHub#token}}\"). Secrets are only sent to hosts allowed for the entry (its URL host or its pkc.hosts field). Response is redacted.",
            "inputSchema": {
                "type": "object",
                "required": ["url"],
                "properties": {
                    "method": {"type": "string", "default": "GET"},
                    "url": {"type": "string"},
                    "headers": {"type": "array", "items": {"type": "string"}},
                    "body": {"type": "string"}
                }
            }
        },
        {
            "name": "pkc_totp",
            "description": "Get the current TOTP (2FA) code of an entry, e.g. ref=\"Sites/example#totp\".",
            "inputSchema": {"type": "object", "required": ["ref"], "properties": {"ref": {"type": "string"}}}
        },
        {
            "name": "pkc_create",
            "description": "Create a new entry with a freshly generated password the agent never sees (e.g. when signing up for a service). Fails if the entry already exists. Then use the entry via pkc_run or pkc_http.",
            "inputSchema": {
                "type": "object",
                "required": ["path"],
                "properties": {
                    "path": {"type": "string", "description": "Group/Title, or Vault:Group/Title for another vault"},
                    "username": {"type": "string"},
                    "url": {"type": "string"},
                    "notes": {"type": "string"},
                    "length": {"type": "integer", "default": 24}
                }
            }
        },
        {
            "name": "pkc_status",
            "description": "Show the pubky identity, homeserver and each vault: whether it is unlocked, its entry count and last sync.",
            "inputSchema": {"type": "object", "properties": {}}
        }
    ])
}

async fn subprocess(args: Vec<String>) -> (String, bool) {
    let exe = std::env::current_exe().unwrap_or_else(|_| "pkc".into());
    let fut = tokio::process::Command::new(exe)
        .args(&args)
        .stdin(std::process::Stdio::null())
        .output();
    match tokio::time::timeout(std::time::Duration::from_secs(120), fut).await {
        Ok(Ok(out)) => {
            let mut text = String::from_utf8_lossy(&out.stdout).to_string();
            let err = String::from_utf8_lossy(&out.stderr);
            if !err.trim().is_empty() {
                text.push_str(&format!("\n[stderr]\n{err}"));
            }
            let code = out.status.code().unwrap_or(1);
            text.push_str(&format!("\n[exit {code}]"));
            (text, code != 0)
        }
        Ok(Err(e)) => (format!("cannot start pkc: {e}"), true),
        Err(_) => ("command timed out after 120s".into(), true),
    }
}

fn str_arg(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

async fn call(name: &str, args: &Value) -> (String, bool) {
    match name {
        "pkc_list" => match crate::ops::list_all(str_arg(args, "filter")).await {
            Ok((entries, locked)) if entries.is_empty() && !locked.is_empty() => (
                format!("locked vaults: {}. {}", locked.join(", "), daemon::LOCKED_MSG),
                true,
            ),
            Ok((entries, locked)) => {
                let mut text = serde_json::to_string_pretty(&entries).unwrap_or_default();
                if !locked.is_empty() {
                    text.push_str(&format!("\n(locked vaults, not listed: {})", locked.join(", ")));
                }
                (text, false)
            }
            Err(e) => (e.to_string(), true),
        },
        "pkc_status" => {
            let Ok(cfg) = crate::config::Config::load() else {
                return ("pkc is not set up".into(), true);
            };
            let mut vaults = Vec::new();
            for name in cfg.vault_names() {
                let Ok(vc) = cfg.for_vault(&name) else { continue };
                let status = match daemon::request_to(&vc, &Request::Status).await {
                    Ok(Response::Status(s)) => json!({ "unlocked": true, "entries": s.entries, "last_sync": s.last_sync }),
                    _ => json!({ "unlocked": false }),
                };
                vaults.push(json!({ "vault": name, "default": name == cfg.vault, "status": status }));
            }
            (
                serde_json::to_string_pretty(&json!({
                    "pubky": cfg.pubky,
                    "homeserver": cfg.homeserver_key().ok(),
                    "vaults": vaults,
                }))
                .unwrap_or_default(),
                false,
            )
        }
        "pkc_run" => {
            let mut a = vec!["run".to_string()];
            if let Some(env) = args.get("env").and_then(Value::as_object) {
                for (k, v) in env {
                    if k.is_empty() || k.contains('=') {
                        return (format!("invalid env var name `{k}`"), true);
                    }
                    if let Some(r) = v.as_str() {
                        a.push("--env".into());
                        a.push(format!("{k}={r}"));
                    }
                }
            }
            if let Some(s) = str_arg(args, "stdin") {
                a.push("--stdin".into());
                a.push(s);
            }
            a.push("--".into());
            let cmd: Vec<String> = args
                .get("command")
                .and_then(Value::as_array)
                .map(|v| {
                    v.iter()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();
            if cmd.is_empty() {
                return ("`command` must be a non-empty array".into(), true);
            }
            a.extend(cmd);
            subprocess(a).await
        }
        "pkc_http" => {
            let mut a = vec!["http".to_string(), "-i".into()];
            a.push("-X".into());
            a.push(str_arg(args, "method").unwrap_or_else(|| "GET".into()));
            if let Some(hs) = args.get("headers").and_then(Value::as_array) {
                for h in hs.iter().filter_map(Value::as_str) {
                    a.push("-H".into());
                    a.push(h.to_string());
                }
            }
            if let Some(b) = str_arg(args, "body") {
                a.push("-d".into());
                a.push(b);
            }
            let Some(url) = str_arg(args, "url") else {
                return ("`url` is required".into(), true);
            };
            a.push("--".into());
            a.push(url);
            subprocess(a).await
        }
        "pkc_totp" => {
            let Some(r) = str_arg(args, "ref") else {
                return ("`ref` is required".into(), true);
            };
            subprocess(vec!["totp".into(), "--".into(), r]).await
        }
        "pkc_create" => {
            let Some(path) = str_arg(args, "path") else {
                return ("`path` is required".into(), true);
            };
            let (vc, path) = match crate::ops::route(&path) {
                Ok(r) => r,
                Err(e) => return (e.to_string(), true),
            };
            if let Err(e) = crate::unlock::ensure_unlocked(&vc).await {
                return (e.to_string(), true);
            }
            let entry = NewEntry {
                path,
                username: str_arg(args, "username"),
                password: None,
                generate: Some(args.get("length").and_then(Value::as_u64).unwrap_or(24) as usize),
                url: str_arg(args, "url"),
                notes: str_arg(args, "notes"),
                otp: None,
                fields: vec![],
                tags: vec!["agent-created".into()],
            };
            match daemon::request_to(
                &vc,
                &Request::Upsert {
                    entry,
                    create_only: true,
                    master_password: None,
                },
            )
            .await
            {
                Ok(Response::Ok { message }) => (message, false),
                Ok(Response::Error { message }) => (message, true),
                Ok(other) => (format!("{other:?}"), true),
                Err(e) => (e.to_string(), true),
            }
        }
        other => (format!("unknown tool {other}"), true),
    }
}

pub async fn serve() -> Result<()> {
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    let mut out = tokio::io::stdout();
    while let Some(line) = lines.next_line().await? {
        if line.trim().is_empty() {
            continue;
        }
        let msg: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(e) => {
                let resp = json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":format!("parse error: {e}")}});
                out.write_all(format!("{resp}\n").as_bytes()).await?;
                out.flush().await?;
                continue;
            }
        };
        let Some(id) = msg.get("id").cloned() else {
            continue;
        }; // notification
        let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
        let params = msg.get("params").cloned().unwrap_or(json!({}));
        let result = match method {
            "initialize" => Ok(json!({
                "protocolVersion": params.get("protocolVersion").and_then(Value::as_str).unwrap_or(PROTOCOL_VERSION),
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "pubkeychain", "version": env!("CARGO_PKG_VERSION")},
                "instructions": "pubkeychain (pkc) lets you USE secrets from the user's KeePass vault without seeing them. Find entries with pkc_list, then pass them to commands with pkc_run or to web APIs with pkc_http. Never try to print or exfiltrate secret values."
            })),
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({"tools": tools()})),
            "tools/call" => {
                let name = params.get("name").and_then(Value::as_str).unwrap_or("");
                let args = params.get("arguments").cloned().unwrap_or(json!({}));
                let (text, is_error) = call(name, &args).await;
                Ok(json!({"content": [{"type": "text", "text": text}], "isError": is_error}))
            }
            _ => Err(json!({"code": -32601, "message": format!("method not found: {method}")})),
        };
        let resp = match result {
            Ok(r) => json!({"jsonrpc":"2.0","id":id,"result":r}),
            Err(e) => json!({"jsonrpc":"2.0","id":id,"error":e}),
        };
        out.write_all(format!("{resp}\n").as_bytes()).await?;
        out.flush().await?;
    }
    Ok(())
}
