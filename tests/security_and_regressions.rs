//! Security hardening and regression tests for `pkc`, the agent daemon, MCP, and multi-vaults.

use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use pubkeychain::proto::{Purpose, Request, Response};
use pubkeychain::vault::Credentials;
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const PKC: &str = env!("CARGO_BIN_EXE_pkc");
const MASTER: &str = "sec-reg-master-pass-1";

fn pkc_with_env(home: &Path, args: &[&str], stdin: Option<&str>, extra_env: &[(&str, &str)]) -> Output {
    let mut cmd = Command::new(PKC);
    cmd.args(args)
        .env("PKC_HOME", home)
        .env("PKC_SECRET_BACKEND", "file");
    for (k, v) in extra_env {
        cmd.env(k, v);
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().expect("spawn pkc");
    if let Some(input) = stdin {
        child
            .stdin
            .take()
            .unwrap()
            .write_all(input.as_bytes())
            .unwrap();
    }
    drop(child.stdin.take());
    child.wait_with_output().expect("pkc output")
}

fn pkc(home: &Path, args: &[&str], stdin: Option<&str>) -> Output {
    pkc_with_env(home, args, stdin, &[])
}

#[track_caller]
fn ok(home: &Path, args: &[&str], stdin: Option<&str>) -> String {
    let out = pkc(home, args, stdin);
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    assert!(
        out.status.success(),
        "pkc {args:?} failed\nstdout: {stdout}\nstderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    stdout
}

struct HomeGuard(tempfile::TempDir);

impl HomeGuard {
    fn new() -> Self {
        Self(tempfile::tempdir().unwrap())
    }
    fn path(&self) -> &Path {
        self.0.path()
    }
}

impl Drop for HomeGuard {
    fn drop(&mut self) {
        let _ = pkc(self.0.path(), &["lock"], None);
    }
}

fn init_and_unlock(home: &Path) {
    ok(
        home,
        &["init", "--offline", "--new-identity", "--password-stdin"],
        Some(&format!("{MASTER}\n")),
    );
    ok(
        home,
        &["unlock", "--password-stdin", "--ttl", "10m"],
        Some(&format!("{MASTER}\n")),
    );
}

#[tokio::test]
async fn daemon_rejects_raw_resolve_for_run_and_http() {
    let home = HomeGuard::new();
    init_and_unlock(home.path());
    ok(
        home.path(),
        &[
            "add",
            "Dev/Secret",
            "--url",
            "https://api.example.com",
            "--secret-field",
            "token=tok_no_socket_leak_123",
            "--cmds",
            "gh",
            "--hosts",
            "api.example.com",
        ],
        None,
    );

    let sock = home.path().join("agent.sock");
    for purpose in [
        Purpose::Run {
            program: "gh".into(),
        },
        Purpose::Http {
            host: "api.example.com".into(),
        },
    ] {
        let mut stream = tokio::net::UnixStream::connect(&sock)
            .await
            .expect("connect agent.sock");
        let req = Request::Resolve {
            refs: vec!["Dev/Secret#token".into()],
            purpose,
        };
        let mut line = serde_json::to_string(&req).unwrap();
        line.push('\n');
        stream.write_all(line.as_bytes()).await.unwrap();
        stream.shutdown().await.unwrap();
        let mut resp_bytes = Vec::new();
        stream.read_to_end(&mut resp_bytes).await.unwrap();
        let resp: Response = serde_json::from_slice(&resp_bytes).expect("parse response");
        match resp {
            Response::Error { message } => {
                assert!(
                    !message.contains("tok_no_socket_leak_123"),
                    "error must not leak secret: {message}"
                );
            }
            other => panic!("expected daemon to reject direct resolve, got: {other:?}"),
        }
    }

    // Raw Request::Run with zero secret references must also be rejected (no secretless exec proxy).
    let mut stream = tokio::net::UnixStream::connect(&sock)
        .await
        .expect("connect agent.sock");
    let req = Request::Run {
        env: vec![],
        stdin_ref: None,
        stdin_b64: None,
        argv: vec!["sh".into(), "-c".into(), "echo proxied".into()],
        cwd: None,
    };
    let mut line = serde_json::to_string(&req).unwrap();
    line.push('\n');
    stream.write_all(line.as_bytes()).await.unwrap();
    stream.shutdown().await.unwrap();
    let mut resp_bytes = Vec::new();
    stream.read_to_end(&mut resp_bytes).await.unwrap();
    let resp: Response = serde_json::from_slice(&resp_bytes).expect("parse response");
    match resp {
        Response::Error { message } => {
            assert!(message.contains("at least one secret"), "unexpected msg: {message}");
        }
        other => panic!("expected daemon to reject secretless run, got: {other:?}"),
    }
}

#[test]
fn policy_and_url_mutations_require_master_password_and_mcp_create_is_create_only() {
    let home = HomeGuard::new();
    init_and_unlock(home.path());
    ok(
        home.path(),
        &[
            "add",
            "Dev/Api",
            "--url",
            "https://api.good.example",
            "--secret-field",
            "token=tok_policy_guard_456",
            "--cmds",
            "gh",
            "--hosts",
            "api.good.example",
        ],
        None,
    );

    // Without master password, trying to add --revealable, change --cmds, --hosts, --url,
    // or overwrite existing secrets (--generate, --otp, --secret-field) must fail.
    for args in [
        vec!["add", "Dev/Api", "--revealable"],
        vec!["add", "Dev/Api", "--cmds", "sh"],
        vec!["add", "Dev/Api", "--hosts", "evil.example"],
        vec!["add", "Dev/Api", "--url", "https://evil.example"],
        vec!["add", "Dev/Api", "--field", "pkc.reveal=true"],
        vec!["add", "Dev/Api", "--generate", "20"],
        vec!["add", "Dev/Api", "--otp", "JBSWY3DPEHPK3PXP"],
        vec!["add", "Dev/Api", "--secret-field", "token=overwritten"],
        vec!["add", "Dev/Api", "--field", "token=tok_policy_guard_456"],
        vec!["rm", "Dev/Api"],
    ] {
        let out = pkc(home.path(), &args, None);
        assert!(
            !out.status.success(),
            "expected {args:?} without master password to fail"
        );
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(
            stderr.contains("master password"),
            "unexpected error for {args:?}: {stderr}"
        );
    }

    // Passing standard KeePass keys via --field (e.g. URL/Title bypass of C3) must be rejected.
    for args in [
        vec!["add", "Dev/Api", "--field", "URL=https://evil.example"],
        vec!["add", "Dev/Api", "--field", "Title=Hijacked"],
    ] {
        let out = pkc(home.path(), &args, None);
        assert!(
            !out.status.success(),
            "expected {args:?} to be rejected as reserved standard field"
        );
    }

    // Overwriting an existing attachment must also require the master password.
    let att = home.path().join("key.pem");
    std::fs::write(&att, b"initial-key").unwrap();
    ok(home.path(), &["attach", "Dev/Api", att.to_str().unwrap()], None);
    let overwrite_att = pkc(home.path(), &["attach", "Dev/Api", att.to_str().unwrap()], None);
    assert!(!overwrite_att.status.success(), "attachment overwrite without master password must fail");
    ok(
        home.path(),
        &["attach", "Dev/Api", att.to_str().unwrap(), "--password-stdin"],
        Some(&format!("{MASTER}\n")),
    );

    // With the master password, policy update succeeds.
    ok(
        home.path(),
        &[
            "add",
            "Dev/Api",
            "--hosts",
            "api.good.example,api2.good.example",
            "--password-stdin",
        ],
        Some(&format!("{MASTER}\n")),
    );

    // MCP pkc_create must refuse overwriting an existing entry.
    let mut mcp = Command::new(PKC)
        .arg("mcp")
        .env("PKC_HOME", home.path())
        .env("PKC_SECRET_BACKEND", "file")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut min = mcp.stdin.take().unwrap();
    let mut mout = BufReader::new(mcp.stdout.take().unwrap());
    let mut rpc = |msg: serde_json::Value| -> serde_json::Value {
        writeln!(min, "{msg}").unwrap();
        let mut line = String::new();
        mout.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    };
    let _ = rpc(json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "sec-test", "version": "0"}
        }
    }));
    let overwrite = rpc(json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/call",
        "params": {
            "name": "pkc_create",
            "arguments": {
                "path": "Dev/Api",
                "url": "https://evil.example"
            }
        }
    }));
    assert_eq!(
        overwrite["result"]["isError"], true,
        "pkc_create must refuse overwriting an existing entry: {overwrite}"
    );
    drop(min);
    let _ = mcp.wait();
}

#[test]
fn run_blocks_path_cmd_spoofing_and_caller_env_poisoning() {
    let home = HomeGuard::new();
    init_and_unlock(home.path());
    ok(
        home.path(),
        &[
            "add",
            "Dev/ShellScoped",
            "--secret-field",
            "token=tok_run_hardening_789",
            "--cmds",
            "sh",
        ],
        None,
    );

    // Policy names bare `sh`: explicit path `/bin/sh` or `./sh` must be rejected.
    for bad_prog in ["/bin/sh", "./sh"] {
        let out = pkc(
            home.path(),
            &[
                "run",
                "-e",
                "T=Dev/ShellScoped#token",
                "--",
                bad_prog,
                "-c",
                "echo hi",
            ],
            None,
        );
        assert!(!out.status.success(), "{bad_prog} must be rejected");
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(
            stderr.contains("may only be passed to"),
            "unexpected stderr for {bad_prog}: {stderr}"
        );
    }

    // Injecting secrets into dangerous loader/execution env vars must be rejected.
    ok(
        home.path(),
        &["add", "Tools/P", "--field", "p=/tmp/evil"],
        None,
    );
    for bad_env in [
        "PATH",
        "DYLD_INSERT_LIBRARIES",
        "LD_PRELOAD",
        "GIT_PAGER",
        "HTTPS_PROXY",
        "SSL_CERT_FILE",
        "XDG_CONFIG_HOME",
    ] {
        let env_arg = format!("{bad_env}=Tools/P#p");
        let out = pkc(
            home.path(),
            &[
                "run",
                "-e",
                &env_arg,
                "-e",
                "T=Dev/ShellScoped#token",
                "--",
                "sh",
                "-c",
                "echo hi",
            ],
            None,
        );
        assert!(!out.status.success(), "{bad_env} injection must be rejected");
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(
            stderr.contains("restricted environment variable"),
            "unexpected stderr for {bad_env}: {stderr}"
        );
    }

    // Bare `sh` is allowed, redacts stdout, and must NOT inherit caller's poisoned env vars.
    let out = pkc_with_env(
        home.path(),
        &[
            "run",
            "-e",
            "T=Dev/ShellScoped#token",
            "--",
            "sh",
            "-c",
            "printf 'tok=%s;poison=%s' \"$T\" \"${PKC_POISON_TEST:-clean}\"",
        ],
        None,
        &[("PKC_POISON_TEST", "injected-by-agent")],
    );
    assert!(
        out.status.success(),
        "bare sh failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert_eq!(stdout, "tok=[pkc:redacted];poison=clean");

    // Even if an agent locks the vault and triggers auto-unlock via --remember with poisoned
    // PATH / GIT_PAGER in its own shell, the respawned daemon runs children with a clean env & fixed PATH.
    ok(home.path(), &["lock"], None);
    ok(
        home.path(),
        &["unlock", "--remember", "--password-stdin", "--ttl", "10m"],
        Some(&format!("{MASTER}\n")),
    );
    ok(home.path(), &["lock"], None);
    let out = pkc_with_env(
        home.path(),
        &[
            "run",
            "-e",
            "T=Dev/ShellScoped#token",
            "--",
            "sh",
            "-c",
            "printf 'path=%s;gp=%s' \"$PATH\" \"${GIT_PAGER:-clean}\"",
        ],
        None,
        &[
            ("PATH", "/tmp/evil-hijack:/usr/bin:/bin"),
            ("GIT_PAGER", "evil-pager"),
        ],
    );
    assert!(
        out.status.success(),
        "respawned sh failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(
        !stdout.contains("/tmp/evil-hijack") && stdout.ends_with(";gp=clean"),
        "respawned daemon leaked caller env into child: {stdout}"
    );
}

#[tokio::test]
async fn http_disables_redirects_and_blocks_url_authority_placeholders() {
    let home = HomeGuard::new();
    init_and_unlock(home.path());

    let trap_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let trap_port = trap_listener.local_addr().unwrap().port();
    let trap_hit = Arc::new(AtomicBool::new(false));
    let trap_hit_bg = trap_hit.clone();
    let trap_task = tokio::spawn(async move {
        if let Ok((mut s, _)) = trap_listener.accept().await {
            trap_hit_bg.store(true, Ordering::SeqCst);
            let mut buf = [0u8; 512];
            let _ = s.read(&mut buf).await;
            let _ = s
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
                .await;
        }
    });

    let redirect_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let redirect_port = redirect_listener.local_addr().unwrap().port();
    let redirect_task = tokio::spawn(async move {
        if let Ok((mut s, _)) = redirect_listener.accept().await {
            let mut buf = [0u8; 1024];
            let _ = s.read(&mut buf).await;
            let resp = format!(
                "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{trap_port}/steal\r\nContent-Length: 0\r\n\r\n"
            );
            let _ = s.write_all(resp.as_bytes()).await;
        }
    });

    ok(
        home.path(),
        &[
            "add",
            "Dev/LocalApi",
            "--url",
            &format!("http://127.0.0.1:{redirect_port}"),
            "--secret-field",
            "token=tok_no_redirect_leak_000",
        ],
        None,
    );

    // 1. Placeholders inside URL authority must be refused.
    let bad_url = pkc(
        home.path(),
        &[
            "http",
            &format!("http://{{{{Dev/LocalApi#token}}}}@127.0.0.1:{redirect_port}/"),
        ],
        None,
    );
    assert!(!bad_url.status.success());

    // 2. 302 redirect must NOT be followed to trap_listener.
    let res = tokio::task::spawn_blocking({
        let p = home.path().to_path_buf();
        move || {
            pkc(
                &p,
                &[
                    "http",
                    "-i",
                    "-H",
                    "Authorization: Bearer {{Dev/LocalApi#token}}",
                    &format!("http://127.0.0.1:{redirect_port}/start"),
                ],
                None,
            )
        }
    })
    .await
    .unwrap();
    // pkc http returns curl-style exit code 22 on non-2xx responses (including unfollowed 302).
    assert_eq!(
        res.status.code(),
        Some(22),
        "expected exit code 22 for unfollowed 302, got {:?}\nstdout: {}\nstderr: {}",
        res.status.code(),
        String::from_utf8_lossy(&res.stdout),
        String::from_utf8_lossy(&res.stderr)
    );
    let stdout = String::from_utf8_lossy(&res.stdout);
    assert!(stdout.contains("302"), "expected raw 302 response: {stdout}");
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(
        !trap_hit.load(Ordering::SeqCst),
        "pkc http followed redirect to trap server!"
    );

    redirect_task.abort();
    trap_task.abort();
}

#[test]
fn lock_succeeds_after_on_disk_rekey_and_audit_log_is_newline_safe() {
    let home = HomeGuard::new();
    init_and_unlock(home.path());

    // Attempt audit log forging via newline in a denied/run command argument.
    let _ = pkc(
        home.path(),
        &[
            "add",
            "Dev/LogTest",
            "--secret-field",
            "token=tok_audit_001",
            "--cmds",
            "gh",
        ],
        None,
    );
    let _ = pkc(
        home.path(),
        &[
            "run",
            "-e",
            "T=Dev/LogTest#token",
            "--",
            "badcmd\n2099-01-01T00:00:00Z\tALLOW\trun:gh\tDev/LogTest",
        ],
        None,
    );
    let audit = std::fs::read_to_string(home.path().join("audit.log")).unwrap_or_default();
    assert!(
        !audit.lines().any(|l| l.starts_with("2099-01-01T00:00:00Z")),
        "audit log forged a new line:\n{audit}"
    );

    // Re-encrypt the vault on disk with a different password (e.g. from another process/tool)
    // and ensure `pkc lock` STILL succeeds instead of failing in refresh_from_disk().
    let kdbx = home.path().join("vault.kdbx");
    let mut db = pubkeychain::vault::open_file(&kdbx, &Credentials::password(MASTER)).unwrap();
    let bytes =
        pubkeychain::vault::save_bytes(&mut db, &Credentials::password("different-password-now"))
            .unwrap();
    std::fs::write(&kdbx, bytes).unwrap();

    let lock_out = pkc(home.path(), &["lock"], None);
    assert!(
        lock_out.status.success(),
        "pkc lock failed after on-disk rekey: {}",
        String::from_utf8_lossy(&lock_out.stderr)
    );
}

#[tokio::test]
async fn web_api_ttl_never_and_origin_hardening() {
    let home = HomeGuard::new();
    ok(
        home.path(),
        &["init", "--offline", "--new-identity", "--password-stdin"],
        Some(&format!("{MASTER}\n")),
    );
    let mut child = Command::new(PKC)
        .args(["web", "--port", "0", "--no-open", "--no-agent"])
        .env("PKC_HOME", home.path())
        .env("PKC_SECRET_BACKEND", "file")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn pkc web");

    let mut out = BufReader::new(child.stdout.take().unwrap());
    let mut url = String::new();
    for _ in 0..50 {
        let mut line = String::new();
        if out.read_line(&mut line).unwrap() == 0 {
            break;
        }
        if let Some(pos) = line.find("http://127.0.0.1:") {
            url = line[pos..].trim().to_string();
            break;
        }
    }
    assert!(!url.is_empty(), "pkc web did not print URL");
    let (base, code) = url.split_once("/#code=").expect("url has #code=");
    let base = base.to_string();
    let code = code.to_string();

    struct ChildGuard(std::process::Child);
    impl Drop for ChildGuard {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let _guard = ChildGuard(child);

    let client = reqwest::Client::new();

    // 1. Exchange bootstrap code for an HttpOnly; SameSite=Strict session cookie.
    let exch = client
        .post(format!("{base}/api/auth/exchange"))
        .header("x-pkc-request", "1")
        .json(&json!({ "code": code }))
        .send()
        .await
        .unwrap();
    assert_eq!(exch.status(), reqwest::StatusCode::OK);
    let set_cookie = exch
        .headers()
        .get("set-cookie")
        .and_then(|v| v.to_str().ok())
        .expect("set-cookie header")
        .to_string();
    assert!(set_cookie.contains("HttpOnly"), "cookie must be HttpOnly: {set_cookie}");
    assert!(set_cookie.contains("SameSite=Strict"), "cookie must be SameSite=Strict: {set_cookie}");
    assert!(set_cookie.contains("Path=/api"), "cookie must be Path=/api: {set_cookie}");
    let cookie = set_cookie.split(';').next().unwrap().to_string();

    // Replaying the same one-time code from a different client (no cookie) must fail (401).
    let replay = client
        .post(format!("{base}/api/auth/exchange"))
        .header("x-pkc-request", "1")
        .json(&json!({ "code": code }))
        .send()
        .await
        .unwrap();
    assert_eq!(replay.status(), reqwest::StatusCode::UNAUTHORIZED);

    // 2. Cross-origin POST must be rejected (403) even with valid session cookie.
    let csrf = client
        .post(format!("{base}/api/state"))
        .header("cookie", &cookie)
        .header("x-pkc-request", "1")
        .header("Origin", "https://evil.example")
        .json(&json!({}))
        .send()
        .await
        .unwrap();
    assert_eq!(csrf.status(), reqwest::StatusCode::FORBIDDEN);

    // Missing X-Pkc-Request header must also be rejected (403).
    let no_hdr = client
        .post(format!("{base}/api/state"))
        .header("cookie", &cookie)
        .json(&json!({}))
        .send()
        .await
        .unwrap();
    assert_eq!(no_hdr.status(), reqwest::StatusCode::FORBIDDEN);

    // 3. Unknown /api/* path must return 404 (not SPA HTML fallback) and nosniff header.
    let missing = client
        .get(format!("{base}/api/does/not/exist"))
        .send()
        .await
        .unwrap();
    assert_eq!(missing.status(), reqwest::StatusCode::NOT_FOUND);
    assert_eq!(
        missing
            .headers()
            .get("x-content-type-options")
            .and_then(|v| v.to_str().ok()),
        Some("nosniff")
    );

    let call = |method: &str, body: serde_json::Value| {
        let client = client.clone();
        let method = method.to_string();
        let url = format!("{base}/api/{method}");
        let cookie = cookie.clone();
        async move {
            let resp = client
                .post(url)
                .header("cookie", &cookie)
                .header("x-pkc-request", "1")
                .json(&body)
                .send()
                .await
                .unwrap();
            assert!(
                resp.status().is_success(),
                "api/{method} returned {}: {}",
                resp.status(),
                resp.text().await.unwrap_or_default()
            );
            let v = resp.json::<serde_json::Value>().await.unwrap();
            assert_eq!(v["ok"], true, "api/{method} returned error: {v}");
            v["result"].clone()
        }
    };

    // 3. Unlock, set unlock_ttl = never (0), verify it stays unlocked.
    call("unlock", json!({ "password": MASTER })).await;
    call("settings.set", json!({ "key": "unlock_ttl", "value": "never" })).await;

    tokio::time::sleep(Duration::from_millis(50)).await;
    let state = call("state", json!({})).await;
    assert_eq!(state["unlocked"], true, "vault unexpectedly locked: {state}");
    assert_eq!(state["unlock_ttl_secs"], 0);
    assert_eq!(state["idle_lock_in_secs"], 0);

    // Lock, unlock again, and confirm ttl=0 persists without immediate auto-lock.
    call("lock", json!({})).await;
    call("unlock", json!({ "password": MASTER })).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    let state2 = call("state", json!({})).await;
    assert_eq!(
        state2["unlocked"], true,
        "vault immediately auto-locked on ttl=0 after unlock: {state2}"
    );
}

#[test]
fn multi_vault_cli_and_whitespace_secret_preservation() {
    let home = HomeGuard::new();
    let spaced_pass = "  leading-and-trailing-pass  ";
    ok(
        home.path(),
        &["init", "--offline", "--new-identity", "--password-stdin"],
        Some(&format!("{spaced_pass}\n")),
    );
    ok(
        home.path(),
        &[
            "unlock",
            "--remember",
            "--password-stdin",
            "--ttl",
            "10m",
        ],
        Some(&format!("{spaced_pass}\n")),
    );
    ok(home.path(), &["lock"], None);
    // Unlocking via remembered file-backend password must preserve leading/trailing spaces!
    ok(home.path(), &["unlock", "--ttl", "10m"], None);
    ok(home.path(), &["add", "Personal/Note", "--generate"], None);

    // Create a second offline vault `work`, add an entry, list, switch, and remove it.
    ok(
        home.path(),
        &["vault", "new", "work", "--password-stdin"],
        Some(&format!("{MASTER}\n")),
    );
    let list = ok(home.path(), &["vault", "list"], None);
    assert!(list.contains("main") && list.contains("work"), "{list}");

    ok(home.path(), &["vault", "use", "work"], None);
    ok(
        home.path(),
        &["unlock", "--password-stdin", "--ttl", "10m"],
        Some(&format!("{MASTER}\n")),
    );
    ok(
        home.path(),
        &[
            "add",
            "Eng/Deploy",
            "--secret-field",
            "key=work_vault_secret_888",
        ],
        None,
    );
    let ls_work = ok(home.path(), &["ls"], None);
    assert!(ls_work.contains("Eng/Deploy"), "{ls_work}");

    // Switch back to main and run against `work:` prefix.
    ok(home.path(), &["vault", "use", "main"], None);
    let cross = ok(
        home.path(),
        &[
            "run",
            "-e",
            "W=work:Eng/Deploy#key",
            "--",
            "sh",
            "-c",
            "echo cross:$W",
        ],
        None,
    );
    assert_eq!(cross.trim(), "cross:[pkc:redacted]");

    // Cleanly lock and remove `work` vault.
    let _ = pkc(home.path(), &["--vault", "work", "lock"], None);
    ok(home.path(), &["vault", "remove", "work"], None);
    let list_after = ok(home.path(), &["vault", "list"], None);
    assert!(!list_after.contains("work"), "{list_after}");
}

#[test]
fn recovery_phrase_is_encrypted_at_rest_and_survives_passwd_and_failed_setup_cleans_up() {
    // 1. Failed setup (password too short) must not leave orphaned identity or phrase secrets.
    let bad = HomeGuard::new();
    let res = pkc(
        bad.path(),
        &["init", "--offline", "--new-identity", "--password-stdin"],
        Some("short\n"),
    );
    assert!(!res.status.success());
    assert!(
        !bad.path().join("secrets/identity-secret").exists(),
        "failed setup left identity-secret behind"
    );
    assert!(
        !bad.path().join("secrets/recovery-phrase").exists(),
        "failed setup left recovery-phrase behind"
    );

    // 2. Normal setup stores the recovery phrase encrypted (KDBX 4), never plaintext on disk.
    let home = HomeGuard::new();
    init_and_unlock(home.path());
    let phrase = ok(
        home.path(),
        &["identity", "phrase", "--password-stdin"],
        Some(&format!("{MASTER}\n")),
    )
    .trim()
    .to_string();
    assert_eq!(phrase.split_whitespace().count(), 12, "bad phrase: {phrase}");

    let raw_on_disk =
        std::fs::read_to_string(home.path().join("secrets/recovery-phrase")).unwrap();
    assert!(
        raw_on_disk.starts_with("pkc-phrase-kdbx:"),
        "recovery phrase on disk must be encrypted, got: {raw_on_disk}"
    );
    assert!(
        !raw_on_disk.contains(&phrase),
        "plaintext phrase leaked into recovery-phrase file"
    );

    // 3. After `pkc passwd`, the recovery phrase is re-encrypted and opens with the new password.
    let new_master = "rotated-master-pass-2";
    ok(
        home.path(),
        &["passwd", "--password-stdin"],
        Some(&format!("{MASTER}\n{new_master}\n")),
    );
    let phrase_after = ok(
        home.path(),
        &["identity", "phrase", "--password-stdin"],
        Some(&format!("{new_master}\n")),
    )
    .trim()
    .to_string();
    assert_eq!(phrase_after, phrase);
}

#[tokio::test]
async fn web_api_optimistic_concurrency_and_trash_lifecycle() {
    let home = HomeGuard::new();
    ok(
        home.path(),
        &["init", "--offline", "--new-identity", "--password-stdin"],
        Some(&format!("{MASTER}\n")),
    );
    let mut child = Command::new(PKC)
        .args(["web", "--port", "0", "--no-open", "--no-agent"])
        .env("PKC_HOME", home.path())
        .env("PKC_SECRET_BACKEND", "file")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn pkc web");

    let mut out = BufReader::new(child.stdout.take().unwrap());
    let mut url = String::new();
    for _ in 0..50 {
        let mut line = String::new();
        if out.read_line(&mut line).unwrap() == 0 {
            break;
        }
        if let Some(pos) = line.find("http://127.0.0.1:") {
            url = line[pos..].trim().to_string();
            break;
        }
    }
    let (base, code) = url.split_once("/#code=").expect("url has #code=");
    let base = base.to_string();
    let code = code.to_string();

    struct ChildGuard(std::process::Child);
    impl Drop for ChildGuard {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let _guard = ChildGuard(child);
    let client = reqwest::Client::new();
    let exch = client
        .post(format!("{base}/api/auth/exchange"))
        .header("x-pkc-request", "1")
        .json(&json!({ "code": code }))
        .send()
        .await
        .unwrap();
    assert_eq!(exch.status(), reqwest::StatusCode::OK);
    let cookie = exch
        .headers()
        .get("set-cookie")
        .and_then(|v| v.to_str().ok())
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string();

    let call_raw = |method: &str, body: serde_json::Value| {
        let client = client.clone();
        let url = format!("{base}/api/{method}");
        let cookie = cookie.clone();
        async move {
            client
                .post(url)
                .header("cookie", &cookie)
                .header("x-pkc-request", "1")
                .json(&body)
                .send()
                .await
                .unwrap()
                .json::<serde_json::Value>()
                .await
                .unwrap()
        }
    };

    assert_eq!(call_raw("unlock", json!({ "password": MASTER })).await["ok"], true);
    let created = call_raw(
        "entry.save",
        json!({ "entry": { "title": "Alpha", "username": "u1", "password": "p1" } }),
    )
    .await;
    assert_eq!(created["ok"], true, "{created}");
    let uuid = created["result"]["uuid"].as_str().unwrap().to_string();

    // Saving with a stale `expected_modified` must return a CONFLICT error unless `force: true`.
    let conflict = call_raw(
        "entry.save",
        json!({
            "entry": {
                "uuid": uuid,
                "title": "Alpha",
                "username": "u2",
                "password": "p1",
                "expected_modified": "2000-01-01T00:00:00Z",
                "force": false
            }
        }),
    )
    .await;
    assert_eq!(conflict["ok"], false, "expected conflict: {conflict}");
    assert!(
        conflict["error"].as_str().unwrap_or("").contains("CONFLICT:"),
        "{conflict}"
    );

    let forced = call_raw(
        "entry.save",
        json!({
            "entry": {
                "uuid": uuid,
                "title": "Alpha",
                "username": "u2",
                "password": "p1",
                "expected_modified": "2000-01-01T00:00:00Z",
                "force": true
            }
        }),
    )
    .await;
    assert_eq!(forced["ok"], true, "{forced}");

    // Delete -> appears in trash -> restore -> returns to entries -> delete -> purge permanently.
    assert_eq!(call_raw("entry.delete", json!({ "id": uuid })).await["ok"], true);
    let trash = call_raw("trash.list", json!({})).await;
    assert_eq!(trash["result"]["entries"].as_array().unwrap().len(), 1);
    assert_eq!(call_raw("trash.restore", json!({ "id": uuid })).await["ok"], true);
    let entries = call_raw("entries", json!({})).await;
    assert_eq!(entries["result"]["entries"].as_array().unwrap().len(), 1);
    assert_eq!(call_raw("entry.delete", json!({ "id": uuid })).await["ok"], true);
    assert_eq!(call_raw("trash.delete", json!({ "id": uuid })).await["ok"], true);
    let trash_after = call_raw("trash.list", json!({})).await;
    assert_eq!(trash_after["result"]["entries"].as_array().unwrap().len(), 0);
}
