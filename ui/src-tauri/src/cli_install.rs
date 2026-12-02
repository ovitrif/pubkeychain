//! Manage a user-space symlink for the `pkc` CLI bundled inside `Pubkeychain.app/Contents/MacOS/pkc`
//! on macOS (or placed beside the desktop binary during development).

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use serde_json::{Value, json};

fn bundled_cli() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let candidate = exe.parent()?.join("pkc");
    candidate.is_file().then_some(candidate)
}

fn dir_writable(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let probe = dir.join(format!(".pkc-write-check-{}", std::process::id()));
    let ok = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
        .is_ok();
    if ok {
        let _ = std::fs::remove_file(&probe);
    }
    ok
}

fn candidate_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "macos")]
    {
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
    }
    #[cfg(not(target_os = "macos"))]
    {
        dirs.push(PathBuf::from("/usr/local/bin"));
    }
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(PathBuf::from(home).join(".local").join("bin"));
    }
    dirs
}

fn in_path(dir: &Path) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };
    std::env::split_paths(&path_var).any(|p| p == dir)
}

fn is_our_symlink(link: &Path, bundled: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(link) else {
        return false;
    };
    if !meta.file_type().is_symlink() {
        return false;
    }
    let Ok(target) = std::fs::read_link(link) else {
        return false;
    };
    if target == bundled {
        return true;
    }
    if let (Ok(a), Ok(b)) = (std::fs::canonicalize(&target), std::fs::canonicalize(bundled)) {
        return a == b;
    }
    false
}

fn existing_install(bundled: &Path) -> Option<PathBuf> {
    for dir in candidate_dirs() {
        let p = dir.join("pkc");
        if is_our_symlink(&p, bundled) {
            return Some(p);
        }
    }
    None
}

fn preferred_target() -> Option<PathBuf> {
    let dirs = candidate_dirs();
    for dir in &dirs {
        if dir_writable(dir) {
            return Some(dir.join("pkc"));
        }
    }
    dirs.last().map(|d| d.join("pkc"))
}

pub fn status() -> Value {
    let bundled = bundled_cli();
    let installed_path = bundled.as_deref().and_then(existing_install);
    let target = installed_path
        .clone()
        .or_else(preferred_target)
        .unwrap_or_else(|| PathBuf::from("~/.local/bin/pkc"));
    let target_in_path = target.parent().is_some_and(in_path);
    json!({
        "bundled": bundled.is_some(),
        "bundled_path": bundled.as_ref().map(|p| p.display().to_string()),
        "installed": installed_path.is_some(),
        "installed_path": installed_path.as_ref().map(|p| p.display().to_string()),
        "target_path": target.display().to_string(),
        "in_path": target_in_path,
    })
}

pub fn install() -> Result<Value> {
    let bundled = bundled_cli().context("bundled pkc binary not found next to the desktop app")?;
    #[cfg(target_os = "macos")]
    {
        let s = bundled.to_string_lossy();
        if s.starts_with("/Volumes/") || s.contains("/AppTranslocation/") {
            bail!("move Pubkeychain.app to /Applications before installing the pkc command-line tool");
        }
    }
    let target = preferred_target().context("could not find a writable bin directory")?;
    if let Some(parent) = target.parent()
        && !parent.exists()
    {
        std::fs::create_dir_all(parent).with_context(|| format!("create {}", parent.display()))?;
    }
    if let Ok(meta) = std::fs::symlink_metadata(&target) {
        let replaceable = is_our_symlink(&target, &bundled)
            || (meta.file_type().is_symlink() && !target.exists());
        if replaceable {
            std::fs::remove_file(&target)
                .with_context(|| format!("replace existing symlink {}", target.display()))?;
        } else {
            bail!(
                "{} already exists and points elsewhere; remove or rename it first",
                target.display()
            );
        }
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(&bundled, &target)
        .with_context(|| format!("link {} -> {}", target.display(), bundled.display()))?;
    #[cfg(not(unix))]
    bail!("CLI symlink install is only supported on macOS and Linux");
    Ok(status())
}

pub fn uninstall() -> Result<Value> {
    let Some(bundled) = bundled_cli() else {
        return Ok(status());
    };
    if let Some(installed) = existing_install(&bundled) {
        std::fs::remove_file(&installed)
            .with_context(|| format!("remove {}", installed.display()))?;
    }
    Ok(status())
}
