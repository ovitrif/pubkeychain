use std::io::IsTerminal;
use std::path::PathBuf;
use std::time::Duration;

use anyhow::{Context, Result, anyhow, bail};
use base64::Engine as _;
use clap::{Args, Parser, Subcommand};
use pubkeychain::config::{self, Config, IdentityKind};
use pubkeychain::onboard::{self, IdentityChoice, VaultChoice};
use pubkeychain::proto::{NewEntry, Purpose, Request, Response};
use pubkeychain::unlock::{self, PasswordSource};
use pubkeychain::{daemon, identity, mcp, ops, secrets, sync, tui, vault};
use zeroize::Zeroizing;

#[derive(Parser)]
#[command(
    name = "pkc",
    version,
    about = "pubkeychain: a KeePass (KDBX) keychain synced over Pubky that lets agents use secrets without seeing them",
    after_help = "Start with `pkc setup`. Secret references look like `Group/Title` (password) or `Group/Title#field`."
)]
struct Cli {
    /// Work on this vault instead of the default one (see `pkc vault list`)
    #[arg(long, global = true, env = "PKC_VAULT", value_name = "NAME")]
    vault: Option<String>,
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Args, Clone, Default)]
struct PasswordArgs {
    /// Read the master password from the first line of stdin
    #[arg(long, conflicts_with = "password_file")]
    password_stdin: bool,
    /// Read the master password from a file (owner-only permissions recommended)
    #[arg(long)]
    password_file: Option<PathBuf>,
}

impl PasswordArgs {
    fn source(&self) -> PasswordSource {
        if self.password_stdin {
            PasswordSource::Stdin
        } else if let Some(p) = &self.password_file {
            PasswordSource::File(p.clone())
        } else {
            PasswordSource::Prompt
        }
    }
}

#[derive(Subcommand)]
enum Cmd {
    /// Interactive setup tutorial (terminal UI)
    Setup,
    /// Non-interactive setup (for scripts and headless machines)
    Init {
        /// Homeserver: production (default), staging, testnet, or a homeserver public key
        #[arg(long, default_value = "production")]
        homeserver: String,
        /// Local vault path (default: $PKC_HOME/vault.kdbx)
        #[arg(long = "vault-path")]
        vault_path: Option<PathBuf>,
        /// Import an existing .kdbx instead of creating a new one
        #[arg(long)]
        import: Option<PathBuf>,
        /// KeePass key file used together with the master password
        #[arg(long)]
        keyfile: Option<PathBuf>,
        /// Create a new pubky identity
        #[arg(long, conflicts_with_all = ["phrase_stdin", "recovery_file"])]
        new_identity: bool,
        /// Restore the identity from a recovery phrase read from stdin (after the password line if --password-stdin)
        #[arg(long)]
        phrase_stdin: bool,
        /// Restore the identity from an encrypted .pkarr recovery file (passphrase from PKC_RECOVERY_PASSPHRASE or prompt)
        #[arg(long)]
        recovery_file: Option<PathBuf>,
        /// Homeserver invite / signup code
        #[arg(long)]
        invite: Option<String>,
        /// Use a local pubky testnet
        #[arg(long)]
        testnet: bool,
        /// Skip the homeserver (local vault only)
        #[arg(long)]
        offline: bool,
        /// Print the new identity's recovery phrase (otherwise view it later with `pkc identity phrase`)
        #[arg(long)]
        show_phrase: bool,
        /// Where machine secrets (identity key, sessions) live: keychain (macOS default) or file
        #[arg(long, value_parser = ["keychain", "file"])]
        secret_backend: Option<String>,
        #[command(flatten)]
        pw: PasswordArgs,
    },
    /// Sign in with Pubky Ring (scan a QR code); this machine gets a session, not your secret key
    Login {
        /// Sign up a new account on the configured homeserver with this invite code
        #[arg(long)]
        invite: Option<String>,
        /// Homeserver for a first-time login (production, staging, or key)
        #[arg(long)]
        homeserver: Option<String>,
        #[arg(long)]
        testnet: bool,
        #[command(flatten)]
        pw: PasswordArgs,
    },
    /// Unlock the vault and start the local agent that serves `run`, `http`, `totp` and `mcp`
    Unlock {
        /// Lock automatically after this much inactivity (e.g. 30m, 8h, 2d), or `never` for always-on agents
        #[arg(long)]
        ttl: Option<String>,
        /// Remember the master password in the OS keychain / owner-only file so agents can unlock headless
        #[arg(long)]
        remember: bool,
        /// Run the agent in the foreground (for systemd/launchd)
        #[arg(long)]
        foreground: bool,
        #[command(flatten)]
        pw: PasswordArgs,
    },
    /// Lock every vault (or only `--vault NAME`) and stop their agents
    Lock {
        /// Also forget a remembered master password
        #[arg(long)]
        forget: bool,
    },
    /// Show agent, identity and sync status
    Status,
    /// List entries (no secret values)
    #[command(alias = "list")]
    Ls {
        filter: Option<String>,
        #[arg(long)]
        json: bool,
    },
    /// Show an entry's metadata (no secret values)
    Show { entry: String },
    /// Print a secret. Requires the master password unless the entry has `pkc.reveal=true`
    Get {
        /// Secret reference, e.g. `Sites/GitHub` or `Sites/GitHub#username`
        reference: String,
        /// Confirm with the master password
        #[arg(long)]
        reveal: bool,
        #[command(flatten)]
        pw: PasswordArgs,
    },
    /// Add or update an entry
    #[command(alias = "set")]
    Add {
        /// Entry path, e.g. `Dev/GitHub`
        path: String,
        #[arg(long, short)]
        username: Option<String>,
        #[arg(long)]
        url: Option<String>,
        #[arg(long)]
        notes: Option<String>,
        /// Generate a random password of this length
        #[arg(long, value_name = "LEN", num_args = 0..=1, default_missing_value = "24")]
        generate: Option<usize>,
        /// Read the entry password from stdin
        #[arg(long)]
        secret_stdin: bool,
        /// Prompt for the entry password
        #[arg(long)]
        prompt: bool,
        /// TOTP: an otpauth:// URI or a base32 secret
        #[arg(long)]
        otp: Option<String>,
        /// Custom field `name=value` (repeatable)
        #[arg(long = "field", value_name = "NAME=VALUE")]
        fields: Vec<String>,
        /// Protected custom field `name=value`, e.g. an API token (repeatable)
        #[arg(long = "secret-field", value_name = "NAME=VALUE")]
        secret_fields: Vec<String>,
        /// Protected custom field whose value is read from stdin
        #[arg(long, value_name = "NAME")]
        secret_field_stdin: Option<String>,
        #[arg(long = "tag")]
        tags: Vec<String>,
        /// Only allow these commands to receive this entry's secrets (comma-separated)
        #[arg(long)]
        cmds: Option<String>,
        /// Only allow these hosts to receive this entry's secrets via `pkc http` (comma-separated, `*.x` ok)
        #[arg(long)]
        hosts: Option<String>,
        /// Allow `pkc get` to print this entry without the master password
        #[arg(long)]
        revealable: bool,
        #[command(flatten)]
        pw: PasswordArgs,
    },
    /// Remove an entry
    Rm {
        entry: String,
        #[command(flatten)]
        pw: PasswordArgs,
    },
    /// Attach a file to an entry
    Attach {
        entry: String,
        file: PathBuf,
        #[arg(long)]
        name: Option<String>,
        #[command(flatten)]
        pw: PasswordArgs,
    },
    /// Run a command with secrets injected; secret values are redacted from its output
    Run {
        /// `NAME=ref`: set environment variable NAME to the secret (repeatable)
        #[arg(long = "env", short = 'e', value_name = "NAME=REF")]
        env: Vec<String>,
        /// Write this secret to the command's stdin
        #[arg(long, value_name = "REF")]
        stdin: Option<String>,
        /// Command and arguments; `{{ref}}` placeholders in arguments are substituted
        #[arg(last = true, required = true)]
        command: Vec<String>,
    },
    /// HTTPS request with `{{ref}}` placeholders in URL, headers and body; response is redacted
    Http {
        url: String,
        #[arg(short = 'X', long, default_value = "GET")]
        method: String,
        #[arg(short = 'H', long = "header")]
        headers: Vec<String>,
        #[arg(short = 'd', long = "data")]
        body: Option<String>,
        /// Print status line and response headers
        #[arg(short = 'i', long)]
        include: bool,
    },
    /// Print the current TOTP code of an entry
    Totp { entry: String },
    /// Sync the vault with the homeserver now
    Sync,
    /// MCP server on stdio, for Cursor, Claude Code, Codex and other agents
    Mcp,
    /// Identity tools
    Identity {
        #[command(subcommand)]
        cmd: IdentityCmd,
    },
    /// Show or change configuration
    Config {
        #[command(subcommand)]
        cmd: ConfigCmd,
    },
    /// Open the app in your browser (served on 127.0.0.1 only)
    Web {
        /// Port to listen on (0 picks a free one)
        #[arg(long, default_value_t = 0)]
        port: u16,
        /// Print the link instead of opening the browser
        #[arg(long)]
        no_open: bool,
        /// Do not serve agents (`pkc run`/`http`/`mcp`) while the app is unlocked
        #[arg(long)]
        no_agent: bool,
    },
    /// Create, list, switch and remove vaults (all under the same identity)
    Vault {
        #[command(subcommand)]
        cmd: VaultCmd,
    },
    /// Change the vault's master password
    Passwd {
        #[command(flatten)]
        pw: PasswordArgs,
    },
    /// Move machine secrets between the macOS Keychain and owner-only files
    SecretBackend {
        #[arg(value_parser = ["keychain", "file"])]
        backend: String,
    },
    /// Generate a random password (printed; not stored)
    Generate {
        #[arg(default_value_t = 24)]
        length: usize,
    },
    #[command(hide = true)]
    Daemon {
        #[arg(long)]
        ttl_secs: u64,
    },
}

#[derive(Subcommand)]
enum IdentityCmd {
    /// Show this machine's pubky
    Show,
    /// Print the 12-word recovery phrase (asks for the master password)
    Phrase {
        #[command(flatten)]
        pw: PasswordArgs,
    },
    /// Write an encrypted .pkarr recovery file (importable in Pubky Ring)
    ExportFile {
        out: PathBuf,
        #[command(flatten)]
        pw: PasswordArgs,
    },
}

#[derive(Subcommand)]
enum VaultCmd {
    /// List vaults: here and, for a synced identity, on the homeserver
    #[command(alias = "ls")]
    List,
    /// Create a vault with its own master password, or add one this identity already has on the homeserver
    New {
        name: String,
        /// Start from an existing KeePass file
        #[arg(long)]
        import: Option<PathBuf>,
        /// Make it the default vault
        #[arg(long = "default")]
        make_default: bool,
        #[command(flatten)]
        pw: PasswordArgs,
    },
    /// Make a vault the default for commands and unprefixed references
    Use { name: String },
    /// Remove a vault from this device (the homeserver copy stays)
    Remove { name: String },
}

#[derive(Subcommand)]
enum ConfigCmd {
    Show,
    /// Set a key: homeserver, remote_path, vault_path, keyfile, auto_sync, unlock_ttl, allow_totp, bind_to_entry_host
    Set {
        key: String,
        value: String,
    },
}

fn parse_kv(s: &str) -> Result<(String, String)> {
    let (k, v) = s
        .split_once('=')
        .ok_or_else(|| anyhow!("expected NAME=VALUE, got `{s}`"))?;
    Ok((k.trim().to_string(), v.to_string()))
}

fn ok_message(resp: Response) -> Result<String> {
    match resp {
        Response::Ok { message } => Ok(message),
        Response::Error { message } => bail!(message),
        other => bail!("unexpected agent response: {other:?}"),
    }
}

async fn agent(cfg: &Config, req: Request) -> Result<Response> {
    unlock::ensure_unlocked(cfg).await?;
    daemon::request_to(cfg, &req).await
}

async fn unlock_interactive_if_needed(cfg: &Config) -> Result<()> {
    if daemon::is_running_for(cfg).await {
        return Ok(());
    }
    if unlock::ensure_unlocked(cfg).await.is_ok() {
        return Ok(());
    }
    if std::io::stdin().is_terminal() && std::io::stderr().is_terminal() {
        let prompt = if cfg.vault == config::MAIN_VAULT {
            "Master password: ".to_string()
        } else {
            format!("Master password of `{}`: ", cfg.vault)
        };
        let pw = unlock::read_password(&PasswordSource::Prompt, &prompt)?;
        unlock::spawn_daemon(cfg, &pw, Duration::from_secs(cfg.unlock_ttl_secs))?;
        return Ok(());
    }
    bail!(daemon::locked_msg(cfg))
}

fn read_stdin_line() -> Result<Zeroizing<String>> {
    use std::io::BufRead;
    let mut s = Zeroizing::new(String::new());
    std::io::stdin().lock().read_line(&mut s)?;
    Ok(Zeroizing::new(s.trim_end_matches(['\n', '\r']).to_string()))
}

#[tokio::main]
async fn main() {
    let code = match real_main().await {
        Ok(code) => code,
        Err(e) => {
            eprintln!("pkc: {e:#}");
            1
        }
    };
    std::process::exit(code);
}

async fn real_main() -> Result<i32> {
    let cli = Cli::parse();
    if let Some(v) = &cli.vault {
        config::select_vault(v);
    }
    match cli.cmd {
        Cmd::Setup => {
            tui::run().await?;
        }
        Cmd::Init {
            homeserver,
            vault_path,
            import,
            keyfile,
            new_identity,
            phrase_stdin,
            recovery_file,
            invite,
            testnet,
            offline,
            show_phrase,
            secret_backend,
            pw,
        } => {
            if Config::exists() {
                bail!(
                    "already set up ({}); remove it to start over",
                    Config::path()?.display()
                );
            }
            if let Some(b) = secret_backend {
                config::ensure_private_dir(&config::home()?)?;
                let target = if b == "file" {
                    secrets::Backend::File
                } else {
                    secrets::Backend::Keychain
                };
                secrets::migrate(target)?;
            }
            let password = unlock::read_password(&pw.source(), "New master password: ")?;
            if matches!(pw.source(), PasswordSource::Prompt) && import.is_none() {
                let again =
                    unlock::read_password(&PasswordSource::Prompt, "Repeat master password: ")?;
                if *again != *password {
                    bail!("passwords do not match");
                }
            }
            let identity = if let Some(path) = recovery_file {
                let passphrase = match std::env::var("PKC_RECOVERY_PASSPHRASE") {
                    Ok(p) => Zeroizing::new(p),
                    Err(_) => unlock::read_password(
                        &PasswordSource::Prompt,
                        "Recovery file passphrase: ",
                    )?,
                };
                IdentityChoice::RecoveryFile {
                    path,
                    passphrase,
                    invite: invite.clone(),
                }
            } else if phrase_stdin {
                IdentityChoice::Phrase {
                    phrase: read_stdin_line()?,
                    invite: invite.clone(),
                }
            } else if new_identity || !offline {
                IdentityChoice::New {
                    invite: invite.clone(),
                }
            } else {
                IdentityChoice::None
            };
            let homeserver = if testnet && homeserver == "production" {
                "testnet".to_string()
            } else {
                homeserver
            };
            let plan = onboard::Plan {
                homeserver,
                testnet,
                vault_path: match vault_path {
                    Some(p) => p,
                    None => Config::default_vault_path()?,
                },
                keyfile,
                identity,
                vault: match import {
                    Some(p) => VaultChoice::Import(p),
                    None => VaultChoice::Auto,
                },
                password,
                sync: !offline,
            };
            let out = onboard::run(plan).await?;
            if let Some(pk) = &out.pubky {
                println!("pubky:  {pk}");
            } else {
                println!("pubky:  (none — local only)");
            }
            println!(
                "vault:  {} ({})",
                Config::load()?.vault_path.display(),
                out.vault_source
            );
            if let Some(s) = out.sync {
                println!("sync:   {s}");
            }
            if let Some(phrase) = out.recovery_phrase {
                if show_phrase {
                    println!(
                        "recovery phrase (restore in Pubky Ring): {}",
                        phrase.as_str()
                    );
                } else {
                    println!("recovery phrase saved; view it with `pkc identity phrase`");
                }
            }
            println!("next:   pkc unlock");
        }
        Cmd::Login {
            invite,
            homeserver,
            testnet,
            pw,
        } => {
            let mut cfg = match Config::load() {
                Ok(c) => c,
                Err(_) => {
                    let hs = homeserver.clone().unwrap_or_else(|| {
                        if testnet {
                            "testnet".into()
                        } else {
                            "production".into()
                        }
                    });
                    let mut c = Config::new(
                        &config::resolve_homeserver(&hs)?,
                        Config::default_vault_path()?,
                    );
                    c.testnet = testnet;
                    c
                }
            };
            if let Some(hs) = homeserver {
                cfg.homeserver = config::resolve_homeserver(&hs)?;
            }
            let flow = identity::start_ring_flow(&cfg, invite)?;
            let url = flow.authorization_url().to_string();
            eprintln!("Scan with Pubky Ring (or open the link on your phone):\n");
            eprintln!("{}", identity::qr(&url));
            eprintln!("{url}\n\nWaiting for approval…");
            let (pubky, session) = identity::finish_ring_flow(flow).await?;
            let first_time = !Config::exists();
            cfg.pubky = Some(pubky.to_string());
            cfg.identity = Some(IdentityKind::Grant);
            config::ensure_private_dir(&config::home()?)?;
            if first_time {
                let password =
                    unlock::read_password(&pw.source(), "Master password for the vault: ")?;
                let creds = unlock::credentials(&cfg, password.clone())?;
                if !sync::clone_remote(&cfg, &session).await? {
                    if matches!(pw.source(), PasswordSource::Prompt) {
                        let again = unlock::read_password(
                            &PasswordSource::Prompt,
                            "Repeat master password: ",
                        )?;
                        if *again != *password {
                            bail!("passwords do not match");
                        }
                    }
                    if password.len() < 8 && cfg.keyfile.is_none() {
                        bail!("choose a master password of at least 8 characters");
                    }
                    let mut db = vault::new_database("pubkeychain");
                    config::write_private(&cfg.vault_path, &vault::save_bytes(&mut db, &creds)?)?;
                }
                let mut db = vault::open_file(&cfg.vault_path, &creds)?;
                cfg.save()?;
                println!(
                    "sync: {}",
                    sync::sync(&cfg, &session, &mut db, &creds).await?
                );
            } else {
                cfg.save()?;
            }
            println!("signed in as {pubky} via Pubky Ring");
        }
        Cmd::Unlock {
            ttl,
            remember,
            foreground,
            pw,
        } => {
            let mut cfg = Config::load()?;
            let ttl = match ttl {
                Some(t) => {
                    let d = unlock::parse_duration(&t)?;
                    cfg.unlock_ttl_secs = d.as_secs();
                    d
                }
                None => Duration::from_secs(cfg.unlock_ttl_secs),
            };
            if daemon::is_running_for(&cfg).await && !foreground {
                println!("already unlocked");
                return Ok(0);
            }
            let remembered = secrets::master_password(&cfg);
            let password = match (&pw.source(), secrets::load(&remembered)?) {
                (PasswordSource::Prompt, Some(saved)) if !remember => saved,
                (src, _) => unlock::read_password(src, "Master password: ")?,
            };
            let (_, recovered) = unlock::open_or_recover_remote(
                &cfg,
                &unlock::credentials(&cfg, password.clone())?,
            )
            .await?;
            if recovered {
                eprintln!("pulled re-keyed vault from homeserver");
            }
            if remember {
                secrets::store(&remembered, &password)?;
                eprintln!(
                    "master password remembered ({:?} backend); agents can now unlock headless",
                    secrets::backend()
                );
            }
            if foreground {
                let creds = unlock::credentials(&cfg, password)?;
                daemon::serve(cfg, creds, ttl, |r| {
                    if let Err(e) = r {
                        eprintln!("pkc: {e:#}");
                    } else {
                        eprintln!("unlocked (foreground)");
                    }
                })
                .await?;
            } else {
                unlock::spawn_daemon(&cfg, &password, ttl)?;
                let which = if cfg.vault == config::MAIN_VAULT {
                    String::new()
                } else {
                    format!(" `{}`", cfg.vault)
                };
                if ttl.is_zero() {
                    println!("unlocked{which}; agent stays on until `pkc lock`");
                } else {
                    println!("unlocked{which}; agent locks after {} of inactivity", humanize(ttl));
                }
            }
        }
        Cmd::Daemon { ttl_secs } => {
            let cfg = Config::load()?;
            let password = read_stdin_line()?;
            let creds = unlock::credentials(&cfg, password)?;
            daemon::serve(cfg, creds, Duration::from_secs(ttl_secs), |r| {
                use std::io::Write;
                let mut out = std::io::stdout();
                match r {
                    Ok(()) => {
                        let _ = writeln!(out, "ready");
                    }
                    Err(e) => {
                        let _ = writeln!(out, "error: {e:#}");
                    }
                }
                let _ = out.flush();
                // SAFETY: closing our own stdout lets the parent stop reading.
                unsafe {
                    let devnull = libc::open(c"/dev/null".as_ptr(), libc::O_WRONLY);
                    if devnull >= 0 {
                        libc::dup2(devnull, 1);
                        libc::close(devnull);
                    }
                }
            })
            .await?;
        }
        Cmd::Lock { forget } => {
            let cfg = Config::load()?;
            let names = match &cli.vault {
                Some(v) => vec![v.clone()],
                None => cfg.vault_names(),
            };
            let mut locked = Vec::new();
            for name in names {
                let vc = cfg.for_vault(&name)?;
                if forget {
                    secrets::delete(&secrets::master_password(&vc))?;
                }
                if daemon::is_running_for(&vc).await {
                    ok_message(daemon::request_to(&vc, &Request::Lock).await?)?;
                    locked.push(name);
                }
            }
            if locked.is_empty() {
                println!("already locked");
            } else if cfg.vaults.is_empty() {
                println!("locked");
            } else {
                println!("locked {}", locked.join(", "));
            }
        }
        Cmd::Status => {
            let cfg = Config::load()?;
            println!("pubky:       {}", cfg.pubky.as_deref().unwrap_or("(none)"));
            println!(
                "identity:    {}",
                match cfg.identity {
                    Some(IdentityKind::Key) => "secret key on this machine",
                    Some(IdentityKind::Grant) => "Pubky Ring session",
                    None => "none",
                }
            );
            println!(
                "homeserver:  {}{}",
                cfg.homeserver_key()?,
                if cfg.testnet { " (testnet)" } else { "" }
            );
            if !cfg.vaults.is_empty() {
                let mut parts = Vec::new();
                for name in cfg.vault_names() {
                    let vc = cfg.for_vault(&name)?;
                    let state = if daemon::is_running_for(&vc).await { "unlocked" } else { "locked" };
                    let mark = if name == cfg.vault { "*" } else { "" };
                    parts.push(format!("{name}{mark} ({state})"));
                }
                println!("vaults:      {}", parts.join(", "));
            }
            println!("remote:      {}", cfg.remote_path);
            println!("vault:       {}", cfg.vault_path.display());
            println!(
                "headless:    {}",
                if secrets::load(&secrets::master_password(&cfg))?.is_some() {
                    "master password remembered"
                } else {
                    "off"
                }
            );
            if daemon::is_running_for(&cfg).await {
                if let Response::Status(s) = daemon::request_to(&cfg, &Request::Status).await? {
                    let lock_str = if s.idle_lock_in_secs == 0 {
                        "never".to_string()
                    } else {
                        humanize(Duration::from_secs(s.idle_lock_in_secs))
                    };
                    println!(
                        "agent:       unlocked, {} entries, idle lock {lock_str}",
                        s.entries,
                    );
                    if let Some(ls) = s.last_sync {
                        let (ts, rest) = ls.split_once(' ').unwrap_or((&ls, ""));
                        let ago = ts.parse::<u64>().ok().and_then(|t| {
                            let now = std::time::SystemTime::now()
                                .duration_since(std::time::UNIX_EPOCH)
                                .ok()?
                                .as_secs();
                            let s = now.saturating_sub(t);
                            Some(match s {
                                0..60 => format!("{s}s"),
                                60..3600 => format!("{}m", s / 60),
                                3600..86400 => format!("{}h", s / 3600),
                                _ => format!("{}d", s / 86400),
                            })
                        });
                        match ago {
                            Some(ago) => println!("last sync:   {ago} ago {rest}"),
                            None => println!("last sync:   {ls}"),
                        }
                    }
                }
            } else {
                println!("agent:       locked");
            }
        }
        Cmd::Ls { filter, json } => {
            let cfg = Config::load()?;
            unlock_interactive_if_needed(&cfg).await?;
            match daemon::request_to(&cfg, &Request::List { filter }).await? {
                Response::Entries { entries } => {
                    if json {
                        println!("{}", serde_json::to_string_pretty(&entries)?);
                    } else {
                        for e in entries {
                            let mut extra = Vec::new();
                            if let Some(u) = &e.username {
                                extra.push(format!("user={u}"));
                            }
                            if let Some(u) = &e.url {
                                extra.push(format!("url={u}"));
                            }
                            if e.has_totp {
                                extra.push("totp".into());
                            }
                            println!("{}  {}", e.path, extra.join(" "));
                        }
                    }
                }
                Response::Error { message } => bail!(message),
                other => bail!("unexpected agent response: {other:?}"),
            }
        }
        Cmd::Show { entry } => {
            let (cfg, entry) = ops::route(&entry)?;
            unlock_interactive_if_needed(&cfg).await?;
            match daemon::request_to(&cfg, &Request::Show { entry }).await? {
                Response::Entry { entry } => println!("{}", serde_json::to_string_pretty(&entry)?),
                Response::Error { message } => bail!(message),
                other => bail!("unexpected agent response: {other:?}"),
            }
        }
        Cmd::Get {
            reference,
            reveal,
            pw,
        } => {
            let (cfg, _) = ops::route(&reference)?;
            unlock_interactive_if_needed(&cfg).await?;
            let master_password = if reveal {
                Some(
                    unlock::read_password(&pw.source(), "Master password to reveal: ")?.to_string(),
                )
            } else {
                None
            };
            let values = ops::resolve(&[reference], Purpose::Reveal { master_password }).await?;
            use std::io::Write;
            let mut out = std::io::stdout();
            out.write_all(&values[0])?;
            if std::io::stdout().is_terminal() {
                out.write_all(b"\n")?;
            }
        }
        Cmd::Add {
            path,
            username,
            url,
            notes,
            generate,
            secret_stdin,
            prompt,
            otp,
            fields,
            secret_fields,
            secret_field_stdin,
            tags,
            cmds,
            hosts,
            revealable,
            pw,
        } => {
            let (cfg, path) = ops::route(&path)?;
            let password = if secret_stdin {
                Some(read_stdin_line()?.to_string())
            } else if prompt {
                Some(
                    unlock::read_password(&PasswordSource::Prompt, "Entry password: ")?.to_string(),
                )
            } else {
                None
            };
            let mut all_fields = Vec::new();
            for f in fields {
                let (k, v) = parse_kv(&f)?;
                all_fields.push((k, v, false));
            }
            for f in secret_fields {
                let (k, v) = parse_kv(&f)?;
                all_fields.push((k, v, true));
            }
            if let Some(name) = secret_field_stdin {
                all_fields.push((name, read_stdin_line()?.to_string(), true));
            }
            if let Some(c) = cmds {
                all_fields.push((vault::POLICY_CMDS.into(), c, false));
            }
            if let Some(h) = hosts {
                all_fields.push((vault::POLICY_HOSTS.into(), h, false));
            }
            if revealable {
                all_fields.push((vault::POLICY_REVEAL.into(), "true".into(), false));
            }
            let master_password = match pw.source() {
                PasswordSource::Prompt => None,
                src => Some(unlock::read_password(&src, "Master password: ")?.to_string()),
            };
            let entry = NewEntry {
                path,
                username,
                password,
                generate,
                url,
                notes,
                otp,
                fields: all_fields,
                tags,
            };
            unlock_interactive_if_needed(&cfg).await?;
            let resp = daemon::request_to(
                &cfg,
                &Request::Upsert {
                    entry: entry.clone(),
                    create_only: false,
                    master_password,
                },
            )
            .await?;
            let resp = match resp {
                Response::Error { ref message }
                    if message.contains("requires the master password")
                        && std::io::stdin().is_terminal()
                        && std::io::stderr().is_terminal() =>
                {
                    let mp = unlock::read_password(
                        &PasswordSource::Prompt,
                        "Master password to change entry policy/URL: ",
                    )?;
                    daemon::request_to(
                        &cfg,
                        &Request::Upsert {
                            entry,
                            create_only: false,
                            master_password: Some(mp.to_string()),
                        },
                    )
                    .await?
                }
                other => other,
            };
            println!("{}", ok_message(resp)?);
        }
        Cmd::Rm { entry, pw } => {
            let (cfg, entry) = ops::route(&entry)?;
            let master_password = match pw.source() {
                PasswordSource::Prompt => None,
                src => Some(unlock::read_password(&src, "Master password: ")?.to_string()),
            };
            unlock_interactive_if_needed(&cfg).await?;
            let resp = daemon::request_to(
                &cfg,
                &Request::Remove {
                    entry: entry.clone(),
                    master_password,
                },
            )
            .await?;
            let resp = match resp {
                Response::Error { ref message }
                    if message.contains("requires the master password")
                        && std::io::stdin().is_terminal()
                        && std::io::stderr().is_terminal() =>
                {
                    let mp = unlock::read_password(
                        &PasswordSource::Prompt,
                        "Master password to remove entry: ",
                    )?;
                    daemon::request_to(
                        &cfg,
                        &Request::Remove {
                            entry,
                            master_password: Some(mp.to_string()),
                        },
                    )
                    .await?
                }
                other => other,
            };
            println!("{}", ok_message(resp)?);
        }
        Cmd::Attach {
            entry,
            file,
            name,
            pw,
        } => {
            let (cfg, entry) = ops::route(&entry)?;
            let data = std::fs::read(&file).with_context(|| format!("read {}", file.display()))?;
            let name = name.unwrap_or_else(|| {
                file.file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| "file".into())
            });
            let data_b64 = base64::engine::general_purpose::STANDARD.encode(data);
            let master_password = match pw.source() {
                PasswordSource::Prompt => None,
                src => Some(unlock::read_password(&src, "Master password: ")?.to_string()),
            };
            let resp = agent(
                &cfg,
                Request::Attach {
                    entry: entry.clone(),
                    name: name.clone(),
                    data_b64: data_b64.clone(),
                    master_password,
                },
            )
            .await?;
            let resp = match resp {
                Response::Error { ref message }
                    if message.contains("requires the master password")
                        && std::io::stdin().is_terminal()
                        && std::io::stderr().is_terminal() =>
                {
                    let mp = unlock::read_password(
                        &PasswordSource::Prompt,
                        "Master password to overwrite attachment: ",
                    )?;
                    agent(
                        &cfg,
                        Request::Attach {
                            entry,
                            name,
                            data_b64,
                            master_password: Some(mp.to_string()),
                        },
                    )
                    .await?
                }
                other => other,
            };
            println!("{}", ok_message(resp)?);
        }
        Cmd::Run {
            env,
            stdin,
            command,
        } => {
            let env = env
                .iter()
                .map(|s| parse_kv(s))
                .collect::<Result<Vec<_>>>()?;
            return ops::run(ops::RunSpec {
                env,
                stdin,
                argv: command,
            })
            .await;
        }
        Cmd::Http {
            url,
            method,
            headers,
            body,
            include,
        } => {
            return ops::http(ops::HttpSpec {
                method,
                url,
                headers,
                body,
                include_headers: include,
            })
            .await;
        }
        Cmd::Totp { entry } => {
            let r = if entry.contains('#') {
                entry
            } else {
                format!("{entry}#totp")
            };
            let values = ops::resolve(&[r], Purpose::Totp).await?;
            println!("{}", String::from_utf8_lossy(&values[0]));
        }
        Cmd::Sync => {
            let cfg = Config::load()?;
            println!("{}", ok_message(agent(&cfg, Request::Sync).await?)?);
        }
        Cmd::Mcp => mcp::serve().await?,
        Cmd::Identity { cmd } => {
            let cfg = Config::load()?;
            match cmd {
                IdentityCmd::Show => println!("{}", cfg.pubky.as_deref().unwrap_or("(none)")),
                IdentityCmd::Phrase { pw } => {
                    let password = unlock::read_password(&pw.source(), "Master password: ")?;
                    vault::open_file(
                        &cfg.vault_path,
                        &unlock::credentials(&cfg, password.clone())?,
                    )?;
                    match secrets::load_recovery_phrase(&password)? {
                        Some(p) => println!("{}", p.as_str()),
                        None => bail!(
                            "no recovery phrase stored on this machine (Ring login or recovery-file restore)"
                        ),
                    }
                }
                IdentityCmd::ExportFile { out, pw } => {
                    let password = unlock::read_password(&pw.source(), "Master password: ")?;
                    vault::open_file(&cfg.vault_path, &unlock::credentials(&cfg, password)?)?;
                    let kp = identity::load_keypair()?
                        .ok_or_else(|| anyhow!("this machine has no identity secret key"))?;
                    let passphrase = match std::env::var("PKC_RECOVERY_PASSPHRASE") {
                        Ok(p) => Zeroizing::new(p),
                        Err(_) => unlock::read_password(
                            &PasswordSource::Prompt,
                            "Passphrase for the recovery file: ",
                        )?,
                    };
                    config::write_private(&out, &identity::recovery_file(&kp, &passphrase))?;
                    println!("wrote {}", out.display());
                }
            }
        }
        Cmd::Config { cmd } => {
            let mut cfg = Config::load()?;
            match cmd {
                ConfigCmd::Show => print!("{}", toml::to_string_pretty(&cfg)?),
                ConfigCmd::Set { key, value } => {
                    cfg.set_key(&key, &value)?;
                    cfg.remote_path()?;
                    cfg.save()?;
                    println!("saved");
                }
            }
        }
        Cmd::Web {
            port,
            no_open,
            no_agent,
        } => pubkeychain::web::serve(port, !no_open, !no_agent).await?,
        Cmd::Passwd { pw } => {
            let cfg = Config::load()?;
            let src = pw.source();
            if matches!(src, PasswordSource::File(_)) {
                bail!("`pkc passwd` needs both current and new passwords; use interactive prompt or `--password-stdin` (two lines)");
            }
            let current = unlock::read_password(&src, "Current master password: ")?;
            let creds = unlock::credentials(&cfg, current.clone())?;
            let mut db = vault::open_file(&cfg.vault_path, &creds)?;
            let new = unlock::read_password(&src, "New master password: ")?;
            if matches!(src, PasswordSource::Prompt) {
                let again =
                    unlock::read_password(&PasswordSource::Prompt, "Repeat new master password: ")?;
                if *again != *new {
                    bail!("passwords do not match");
                }
            }
            if new.len() < 8 && cfg.keyfile.is_none() {
                bail!("choose a master password of at least 8 characters");
            }
            if daemon::is_running_for(&cfg).await {
                ok_message(daemon::request_to(&cfg, &Request::Lock).await?)?;
            }
            let has_remote = cfg.identity.is_some()
                && (cfg.auto_sync
                    || sync::SyncState::load(&cfg).is_ok_and(|s| s.base_hash.is_some()));
            let session = if has_remote {
                let s = identity::session(&cfg).await?;
                // Pull and merge remote changes before re-keying so unsynced edits from other
                // devices are never overwritten.
                let outcome = sync::sync(&cfg, &s, &mut db, &creds).await?;
                eprintln!("pre-rekey sync: {outcome}");
                Some(s)
            } else {
                None
            };
            let new_creds = unlock::credentials(&cfg, new.clone())?;
            let bytes = {
                let lock_path = cfg.vault_file("vault.lock")?;
                let _lock = config::FileLock::acquire(&lock_path)?;
                let mut latest = vault::open_file(&cfg.vault_path, &creds)?;
                let bytes = vault::save_bytes(&mut latest, &new_creds)?;
                config::write_private(&cfg.vault_path, &bytes)?;
                bytes
            };
            if cfg.vault == config::MAIN_VAULT
                && let Err(e) = secrets::reencrypt_recovery_phrase(&current, &new)
            {
                eprintln!("warning: could not re-encrypt stored recovery phrase: {e:#}");
            }
            let remembered = secrets::master_password(&cfg);
            if secrets::load(&remembered)?.is_some() {
                secrets::store(&remembered, &new)?;
            }
            let touch_id_item = secrets::touch_id_master_password(&cfg);
            if secrets::load(&touch_id_item)?.is_some() {
                secrets::store(&touch_id_item, &new)?;
            }
            daemon::audit(&format!("PASSWD {}", cfg.vault));
            println!("master password changed");
            if let Some(session) = session {
                sync::push_bytes(&session, cfg.remote_path()?, bytes.clone()).await?;
                let mut state = sync::SyncState::load(&cfg)?;
                state.base_hash = Some(vault::sha256_hex(&bytes));
                state.save(&cfg)?;
                println!(
                    "homeserver copy updated; other devices need the new password on their next sync"
                );
            }
            println!("the agent was locked; run `pkc unlock`");
        }
        Cmd::Vault { cmd } => match cmd {
            VaultCmd::List => {
                let cfg = Config::load()?;
                for name in cfg.vault_names() {
                    let vc = cfg.for_vault(&name)?;
                    let state = if daemon::is_running_for(&vc).await { "unlocked" } else { "locked" };
                    let mark = if name == cfg.default_name() { "  (default)" } else { "" };
                    println!("{name}  {state}  {}{mark}", vc.remote_path);
                }
                match pubkeychain::vaults::remote_only(&cfg).await {
                    Ok(names) => {
                        for name in names {
                            println!("{name}  on the homeserver; add it with `pkc vault new {name}`");
                        }
                    }
                    Err(e) => eprintln!("pkc: cannot list the homeserver's vaults: {e:#}"),
                }
            }
            VaultCmd::New { name, import, make_default, pw } => {
                let import = match import {
                    Some(p) => Some(std::fs::read(&p).with_context(|| format!("read {}", p.display()))?),
                    None => None,
                };
                let password = unlock::read_password(&pw.source(), &format!("Master password for `{name}`: "))?;
                if matches!(pw.source(), PasswordSource::Prompt) && import.is_none() {
                    let again = unlock::read_password(&PasswordSource::Prompt, "Repeat it: ")?;
                    if *again != *password {
                        bail!("passwords do not match");
                    }
                }
                let out = pubkeychain::vaults::create(&name, password, import).await?;
                let how = match out.source {
                    "homeserver" => "downloaded from the homeserver",
                    "imported" => "imported",
                    _ => "created",
                };
                println!("vault `{}` {how}", out.name);
                if let Some(s) = out.sync {
                    println!("sync:   {s}");
                }
                if make_default {
                    pubkeychain::vaults::set_default(&name)?;
                    println!("`{name}` is now the default vault");
                }
                println!("use it: pkc --vault {name} unlock; references look like `{name}:Group/Title`");
            }
            VaultCmd::Use { name } => {
                pubkeychain::vaults::set_default(&name)?;
                println!("`{name}` is now the default vault");
            }
            VaultCmd::Remove { name } => {
                pubkeychain::vaults::remove(&name).await?;
                println!("removed `{name}` from this device; its homeserver copy is kept");
            }
        },
        Cmd::SecretBackend { backend } => {
            let target = if backend == "file" {
                secrets::Backend::File
            } else {
                secrets::Backend::Keychain
            };
            let moved = secrets::migrate(target)?;
            println!("secret backend: {backend} ({moved} items moved)");
        }
        Cmd::Generate { length } => {
            use rand::Rng;
            const CHARS: &[u8] =
                b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_.!@#%+=";
            let mut rng = rand::rngs::OsRng;
            let pw: String = (0..length.clamp(8, 256))
                .map(|_| CHARS[rng.gen_range(0..CHARS.len())] as char)
                .collect();
            println!("{pw}");
        }
    }
    Ok(0)
}

fn humanize(d: Duration) -> String {
    let s = d.as_secs();
    if s.is_multiple_of(86400) && s >= 86400 {
        format!("{}d", s / 86400)
    } else if s.is_multiple_of(3600) && s >= 3600 {
        format!("{}h", s / 3600)
    } else if s.is_multiple_of(60) && s >= 60 {
        format!("{}m", s / 60)
    } else {
        format!("{s}s")
    }
}
