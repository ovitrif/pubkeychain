//! Starting the agent daemon and reading master passwords.

use std::io::{BufRead, Read, Write};
use std::process::Stdio;
use std::time::Duration;

use anyhow::{Context, Result, anyhow, bail};
use zeroize::Zeroizing;

use crate::config::Config;
use crate::vault::{self, Credentials};
use crate::{daemon, secrets};

#[derive(Debug, Clone, Default)]
pub enum PasswordSource {
    #[default]
    Prompt,
    Stdin,
    File(std::path::PathBuf),
}

pub fn read_password(source: &PasswordSource, prompt: &str) -> Result<Zeroizing<String>> {
    match source {
        PasswordSource::Prompt => {
            let pw = rpassword::prompt_password(prompt)
                .context("cannot read password from the terminal (use --password-stdin)")?;
            Ok(Zeroizing::new(pw))
        }
        PasswordSource::Stdin => {
            let mut line = Zeroizing::new(String::new());
            std::io::stdin().lock().read_line(&mut line)?;
            Ok(Zeroizing::new(
                line.trim_end_matches(['\n', '\r']).to_string(),
            ))
        }
        PasswordSource::File(p) => {
            let mut s = Zeroizing::new(String::new());
            std::fs::File::open(p)
                .with_context(|| format!("open {}", p.display()))?
                .read_to_string(&mut s)?;
            Ok(Zeroizing::new(s.trim_end_matches(['\n', '\r']).to_string()))
        }
    }
}

pub fn credentials(cfg: &Config, password: Zeroizing<String>) -> Result<Credentials> {
    Credentials {
        password: Some(password),
        keyfile: None,
    }
    .with_keyfile_path(cfg.keyfile.as_deref())
}

/// Spawn a detached `pkc daemon` and hand it the master password over a pipe.
pub fn spawn_daemon(cfg: &Config, password: &str, ttl: Duration) -> Result<()> {
    // Fail fast with a clear message before detaching.
    vault::open_file(
        &cfg.vault_path,
        &credentials(cfg, Zeroizing::new(password.to_string()))?,
    )?;
    let exe = std::env::current_exe()?;
    let mut cmd = std::process::Command::new(exe);
    // Strip loader/hook variables so a caller triggering auto-unlock cannot poison the daemon.
    for (k, _) in std::env::vars_os() {
        let s = k.to_string_lossy();
        if crate::daemon::is_loader_env_var(&s) {
            cmd.env_remove(&k);
        }
    }
    cmd.arg("--vault")
        .arg(&cfg.vault)
        .arg("daemon")
        .arg("--ttl-secs")
        .arg(ttl.as_secs().to_string());
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(unix)]
    unsafe {
        use std::os::unix::process::CommandExt;
        // SAFETY: setsid is async-signal-safe; it detaches the daemon from the terminal session.
        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let mut child = cmd.spawn().context("cannot start the pkc agent")?;
    {
        let mut stdin = child.stdin.take().expect("piped");
        stdin.write_all(password.as_bytes())?;
        stdin.write_all(b"\n")?;
    }
    let mut line = String::new();
    std::io::BufReader::new(child.stdout.take().expect("piped")).read_line(&mut line)?;
    let line = line.trim();
    if line == "ready" {
        Ok(())
    } else {
        bail!(
            "agent failed to start: {}",
            line.strip_prefix("error: ").unwrap_or(line)
        )
    }
}

/// Make sure an agent is running; start one from a remembered master password if allowed.
pub async fn ensure_unlocked(cfg: &Config) -> Result<()> {
    if daemon::is_running_for(cfg).await {
        return Ok(());
    }
    if let Some(pw) = secrets::load(&secrets::master_password(cfg))? {
        spawn_daemon(cfg, &pw, Duration::from_secs(cfg.unlock_ttl_secs))?;
        return Ok(());
    }
    Err(anyhow!(daemon::locked_msg(cfg)))
}

/// `never` (or `0`) is `Duration::ZERO`: the agent stays unlocked until `pkc lock`.
pub fn parse_duration(s: &str) -> Result<Duration> {
    let s = s.trim();
    if s == "never" {
        return Ok(Duration::ZERO);
    }
    let (num, unit) = s.split_at(s.find(|c: char| !c.is_ascii_digit()).unwrap_or(s.len()));
    let n: u64 = num.parse().with_context(|| format!("bad duration `{s}`"))?;
    let mult: u64 = match unit {
        "" | "s" => 1,
        "m" => 60,
        "h" => 3600,
        "d" => 86400,
        _ => bail!("bad duration unit in `{s}` (use s, m, h, d, or `never`)"),
    };
    let secs = n
        .checked_mul(mult)
        .ok_or_else(|| anyhow!("duration `{s}` is too large"))?;
    Ok(Duration::from_secs(secs))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn durations() {
        assert_eq!(parse_duration("8h").unwrap(), Duration::from_secs(8 * 3600));
        assert_eq!(parse_duration("never").unwrap(), Duration::ZERO);
        assert!(parse_duration("5y").is_err());
    }
}
