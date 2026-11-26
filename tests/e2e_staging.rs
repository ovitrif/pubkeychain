//! End-to-end: the `pkc` binary against the live Pubky staging homeserver.
//!
//! Uses an already signed-up disposable staging identity and its vault password:
//!   PKC_STAGING_PHRASE="twelve words ..." PKC_STAGING_PASSWORD=... cargo test --test e2e_staging
//! The test is skipped when either variable is unset.

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

const PKC: &str = env!("CARGO_BIN_EXE_pkc");

fn pkc(home: &Path, args: &[&str], stdin: Option<&str>) -> Output {
    let mut child = Command::new(PKC)
        .args(args)
        .env("PKC_HOME", home)
        .env("PKC_SECRET_BACKEND", "file")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn pkc");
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

#[tokio::test(flavor = "multi_thread")]
async fn full_flow_on_staging() {
    let (Ok(phrase), Ok(password)) = (
        std::env::var("PKC_STAGING_PHRASE"),
        std::env::var("PKC_STAGING_PASSWORD"),
    ) else {
        eprintln!("skipping: PKC_STAGING_PHRASE / PKC_STAGING_PASSWORD are not set");
        return;
    };
    let tmp = tempfile::tempdir().unwrap();
    let homes: Vec<PathBuf> = ["a", "b", "c"].iter().map(|n| tmp.path().join(n)).collect();
    let h2 = homes.clone();
    let outcome =
        tokio::spawn(async move { scenario(&h2[0], &h2[1], &h2[2], &phrase, &password).await })
            .await;
    for h in &homes {
        let _ = pkc(h, &["lock"], None);
    }
    if let Err(e) = outcome {
        std::panic::resume_unwind(e.into_panic());
    }
}

async fn scenario(a: &Path, b: &Path, c: &Path, phrase: &str, master: &str) {
    let pw = format!("{master}\n");
    let tag = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    let entry = format!("E2E/Staging-{tag}");

    // Device A: restore the identity; the vault is cloned from staging.
    let out = ok(
        a,
        &["init", "--homeserver", "staging", "--phrase-stdin", "--password-stdin"],
        Some(&format!("{pw}{phrase}\n")),
    );
    assert!(out.contains("(homeserver)"), "{out}");
    let pubky = out
        .lines()
        .find_map(|l| l.strip_prefix("pubky:  "))
        .unwrap()
        .trim()
        .to_string();
    ok(
        a,
        &["unlock", "--password-stdin", "--ttl", "10m"],
        Some(&pw),
    );
    let secret = format!("stg_tok_{tag}_secret");
    ok(
        a,
        &[
            "add",
            &entry,
            "--url",
            "https://httpbin.org",
            "--secret-field",
            &format!("token={secret}"),
        ],
        None,
    );

    // Brokered use: run and http are redacted; other hosts are refused.
    let field = format!("{entry}#token");
    let out = ok(
        a,
        &[
            "run",
            "-e",
            &format!("T={field}"),
            "--",
            "sh",
            "-c",
            "echo got:$T",
        ],
        None,
    );
    assert_eq!(out.trim(), "got:[pkc:redacted]");
    let header = format!("Authorization: Bearer {{{{{field}}}}}");
    let out = ok(
        a,
        &["http", "https://httpbin.org/bearer", "-H", &header],
        None,
    );
    assert!(
        out.contains("\"authenticated\": true") && !out.contains(&secret),
        "{out}"
    );
    let denied = pkc(a, &["http", "https://example.com/", "-H", &header], None);
    assert!(String::from_utf8_lossy(&denied.stderr).contains("may only be sent to"));

    // Device B: second restore sees A's entry; concurrent edits merge.
    ok(
        b,
        &["init", "--homeserver", "staging", "--phrase-stdin", "--password-stdin"],
        Some(&format!("{pw}{phrase}\n")),
    );
    ok(
        b,
        &["unlock", "--password-stdin", "--ttl", "10m"],
        Some(&pw),
    );
    assert!(ok(b, &["ls", "E2E/"], None).contains(&entry));
    for h in [a, b] {
        ok(h, &["config", "set", "auto_sync", "false"], None);
        ok(h, &["lock"], None);
        ok(
            h,
            &["unlock", "--password-stdin", "--ttl", "10m"],
            Some(&pw),
        );
    }
    let from_a = format!("{entry}-A");
    let from_b = format!("{entry}-B");
    ok(a, &["add", &from_a, "--generate"], None);
    ok(b, &["add", &from_b, "--generate"], None);
    ok(a, &["sync"], None);
    let merged = ok(b, &["sync"], None);
    assert!(merged.contains("merged"), "{merged}");
    ok(a, &["sync"], None);
    for h in [a, b] {
        let l = ok(h, &["ls", "E2E/"], None);
        assert!(l.contains(&from_a) && l.contains(&from_b), "{l}");
    }

    // Device C: Pubky Ring route over the production relay; a signer stands in for the Ring app.
    let mut login = Command::new(PKC)
        .args(["login", "--homeserver", "staging", "--password-stdin"])
        .env("PKC_HOME", c)
        .env("PKC_SECRET_BACKEND", "file")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stderr = BufReader::new(login.stderr.take().unwrap());
    let mut url = String::new();
    for _ in 0..200 {
        let mut line = String::new();
        if stderr.read_line(&mut line).unwrap() == 0 {
            break;
        }
        if line.starts_with("pubkyauth://") {
            url = line.trim().to_string();
            break;
        }
    }
    assert!(!url.is_empty(), "login printed no auth URL");
    let kp = pubkeychain::identity::keypair_from_phrase(phrase).unwrap();
    let ring = pubky::Pubky::new().unwrap().signer(kp);
    ring.approve_auth(&url).await.expect("approve auth");
    login
        .stdin
        .take()
        .unwrap()
        .write_all(pw.as_bytes())
        .unwrap();
    let out = tokio::task::spawn_blocking(move || login.wait_with_output())
        .await
        .unwrap()
        .unwrap();
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(
        out.status.success(),
        "login failed: {stdout} {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(stdout.contains(&pubky), "{stdout}");
    ok(
        c,
        &["unlock", "--password-stdin", "--ttl", "10m"],
        Some(&pw),
    );
    assert!(ok(c, &["ls", "E2E/"], None).contains(&from_b));

    // Leave the shared test vault tidy.
    for e in [&entry, &from_a, &from_b] {
        ok(c, &["rm", e, "--password-stdin"], Some(&pw));
    }
    ok(c, &["sync"], None);
}
