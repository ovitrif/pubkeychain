//! `pkc setup`: an interactive, step-by-step setup tutorial.

use std::path::PathBuf;
use std::time::Duration;

use anyhow::{Result, anyhow};
use ratatui::{
    DefaultTerminal, Frame,
    crossterm::event::{self, Event, KeyCode, KeyEvent, KeyEventKind, KeyModifiers},
    layout::{Constraint, Layout, Rect},
    style::{Color, Modifier, Style},
    text::{Line, Span, Text},
    widgets::{Block, BorderType, List, ListItem, ListState, Padding, Paragraph, Wrap},
};
use tokio::task::JoinHandle;
use zeroize::Zeroizing;

use crate::config::{self, Config};
use crate::onboard::{self, IdentityChoice, VaultChoice};
use crate::{identity, secrets, unlock};

const ACCENT: Color = Color::Rgb(0xC8, 0xFF, 0x00);
const DIM: Color = Color::Rgb(0x8a, 0x8a, 0x8a);
const STEPS: [&str; 6] = [
    "Welcome",
    "Homeserver",
    "Identity",
    "Vault",
    "Agents",
    "Done",
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum IdKind {
    New,
    Phrase,
    File,
    Ring,
}

enum Step {
    Welcome,
    Homeserver,
    CustomHomeserver,
    Identity,
    Invite,
    Phrase,
    RecoveryFile,
    RecoveryPass,
    RingWait,
    VaultChoice,
    ImportPath,
    Password,
    Confirm,
    Agents,
    Working,
    Done,
    AlreadySetUp,
}

struct Summary {
    pubky: String,
    phrase: Option<Zeroizing<String>>,
    vault: String,
    sync: Option<String>,
    unlocked: bool,
}

struct App {
    step: Step,
    list: ListState,
    input: String,
    error: Option<String>,
    homeserver: String,
    testnet: bool,
    id_kind: IdKind,
    invite: Option<String>,
    phrase: Zeroizing<String>,
    recovery_file: PathBuf,
    recovery_pass: Zeroizing<String>,
    vault: usize,
    import_path: Option<PathBuf>,
    password: Zeroizing<String>,
    ttl: usize,
    remember: bool,
    ring_url: String,
    ring_task: Option<JoinHandle<Result<String>>>,
    work_task: Option<JoinHandle<Result<Summary>>>,
    summary: Option<Summary>,
    tick: usize,
    quit: bool,
}

const TTLS: [(&str, u64); 4] = [
    ("1 hour", 3600),
    ("8 hours", 8 * 3600),
    ("24 hours", 86400),
    ("7 days", 7 * 86400),
];

impl App {
    fn new() -> Self {
        let mut list = ListState::default();
        list.select(Some(0));
        Self {
            step: if Config::exists() {
                Step::AlreadySetUp
            } else {
                Step::Welcome
            },
            list,
            input: String::new(),
            error: None,
            homeserver: "production".into(),
            testnet: false,
            id_kind: IdKind::New,
            invite: None,
            phrase: Zeroizing::new(String::new()),
            recovery_file: PathBuf::new(),
            recovery_pass: Zeroizing::new(String::new()),
            vault: 0,
            import_path: None,
            password: Zeroizing::new(String::new()),
            ttl: 1,
            remember: false,
            ring_url: String::new(),
            ring_task: None,
            work_task: None,
            summary: None,
            tick: 0,
            quit: false,
        }
    }

    fn go(&mut self, step: Step) {
        self.step = step;
        self.list.select(Some(0));
        self.input.clear();
        self.error = None;
    }

    fn progress(&self) -> usize {
        match self.step {
            Step::Welcome | Step::AlreadySetUp => 0,
            Step::Homeserver | Step::CustomHomeserver => 1,
            Step::Identity
            | Step::Invite
            | Step::Phrase
            | Step::RecoveryFile
            | Step::RecoveryPass
            | Step::RingWait => 2,
            Step::VaultChoice | Step::ImportPath | Step::Password | Step::Confirm => 3,
            Step::Agents | Step::Working => 4,
            Step::Done => 5,
        }
    }

    fn options(&self) -> Vec<(&'static str, &'static str)> {
        match self.step {
            Step::Homeserver => vec![
                (
                    "Synonym production",
                    "Default (homeserver.pubky.app); needs an invite code.",
                ),
                (
                    "Synonym staging",
                    "Test accounts; needs an invite code.",
                ),
                ("Custom homeserver", "Your own homeserver, by public key."),
                (
                    "Local testnet",
                    "Developers: a pubky-testnet running on this machine.",
                ),
            ],
            Step::Identity => vec![
                (
                    "Create a new pubky",
                    "Generates a key here and gives you a 12-word phrase to import into Pubky Ring.",
                ),
                (
                    "Restore from recovery phrase",
                    "Use an existing pubky from its 12 words.",
                ),
                (
                    "Restore from recovery file",
                    "Use an encrypted .pkarr file exported by Pubky Ring or pkc.",
                ),
                (
                    "Sign in with Pubky Ring",
                    "Scan a QR code. This machine gets a session, never your secret key.",
                ),
            ],
            Step::VaultChoice => vec![
                (
                    "Automatic",
                    "Use the vault already on your homeserver, or create a new one.",
                ),
                (
                    "Import a .kdbx file",
                    "Start from an existing KeePass / KeePassXC / KeeWeb database.",
                ),
            ],
            _ => vec![],
        }
    }

    fn select_next(&mut self, n: usize, delta: isize) {
        if n == 0 {
            return;
        }
        let i = self.list.selected().unwrap_or(0) as isize;
        self.list
            .select(Some(((i + delta).rem_euclid(n as isize)) as usize));
    }

    fn start_ring(&mut self) {
        let mut cfg = Config::new(&self.homeserver, PathBuf::new());
        cfg.homeserver =
            config::resolve_homeserver(&self.homeserver).unwrap_or(self.homeserver.clone());
        cfg.testnet = self.testnet;
        match identity::start_ring_flow(&cfg, self.invite.clone()) {
            Ok(flow) => {
                self.ring_url = flow.authorization_url().to_string();
                self.ring_task = Some(tokio::spawn(async move {
                    config::ensure_private_dir(&config::home()?)?;
                    let (pk, _) = identity::finish_ring_flow(flow).await?;
                    Ok(pk.to_string())
                }));
                self.go(Step::RingWait);
            }
            Err(e) => self.error = Some(format!("{e:#}")),
        }
    }

    fn start_work(&mut self, ring_pubky: Option<String>) {
        let identity = match self.id_kind {
            IdKind::New => IdentityChoice::New {
                invite: self.invite.clone(),
            },
            IdKind::Phrase => IdentityChoice::Phrase {
                phrase: self.phrase.clone(),
                invite: self.invite.clone(),
            },
            IdKind::File => IdentityChoice::RecoveryFile {
                path: self.recovery_file.clone(),
                passphrase: self.recovery_pass.clone(),
                invite: self.invite.clone(),
            },
            IdKind::Ring => IdentityChoice::RingGrant {
                pubky: ring_pubky.unwrap_or_default(),
            },
        };
        let vault_path = match Config::default_vault_path() {
            Ok(p) => p,
            Err(e) => {
                self.error = Some(e.to_string());
                return;
            }
        };
        let plan = onboard::Plan {
            homeserver: self.homeserver.clone(),
            testnet: self.testnet,
            vault_path,
            keyfile: None,
            identity,
            vault: match &self.import_path {
                Some(p) => VaultChoice::Import(p.clone()),
                None => VaultChoice::Auto,
            },
            password: self.password.clone(),
            sync: true,
        };
        let password = self.password.clone();
        let remember = self.remember;
        let ttl = TTLS[self.ttl].1;
        self.work_task = Some(tokio::spawn(async move {
            let out = onboard::run(plan).await?;
            let mut cfg = Config::load()?;
            cfg.unlock_ttl_secs = ttl;
            cfg.save()?;
            if remember {
                secrets::store(secrets::MASTER_PASSWORD, &password)?;
            }
            let unlocked = unlock::spawn_daemon(&cfg, &password, Duration::from_secs(ttl)).is_ok();
            Ok(Summary {
                pubky: out.pubky.unwrap_or_else(|| "(local only)".to_string()),
                phrase: out.recovery_phrase,
                vault: format!("{} ({})", cfg.vault_path.display(), out.vault_source),
                sync: out.sync,
                unlocked,
            })
        }));
        self.go(Step::Working);
    }

    fn after_identity(&mut self) {
        self.go(Step::VaultChoice);
    }

    async fn poll_tasks(&mut self) {
        if self.ring_task.as_ref().is_some_and(|t| t.is_finished()) {
            let task = self.ring_task.take().expect("checked");
            match task.await.map_err(|e| anyhow!(e)).and_then(|r| r) {
                Ok(pubky) => {
                    self.phrase = Zeroizing::new(pubky); // carry the approved pubky forward
                    self.after_identity();
                }
                Err(e) => {
                    self.go(Step::Identity);
                    self.error = Some(format!("Ring sign-in failed: {e:#}"));
                }
            }
        }
        if self.work_task.as_ref().is_some_and(|t| t.is_finished()) {
            let task = self.work_task.take().expect("checked");
            match task.await.map_err(|e| anyhow!(e)).and_then(|r| r) {
                Ok(s) => {
                    self.summary = Some(s);
                    self.go(Step::Done);
                }
                Err(e) => {
                    // Undo a half-written setup so the tutorial can be re-run cleanly.
                    if let Ok(p) = Config::path() {
                        let _ = std::fs::remove_file(p);
                    }
                    self.go(Step::Agents);
                    self.error = Some(format!("{e:#}"));
                }
            }
        }
    }

    fn on_key(&mut self, key: KeyEvent) {
        if key.kind != KeyEventKind::Press {
            return;
        }
        if key.code == KeyCode::Char('c') && key.modifiers.contains(KeyModifiers::CONTROL) {
            self.quit = true;
            return;
        }
        let text_step = matches!(
            self.step,
            Step::CustomHomeserver
                | Step::Invite
                | Step::Phrase
                | Step::RecoveryFile
                | Step::RecoveryPass
                | Step::ImportPath
                | Step::Password
                | Step::Confirm
        );
        if text_step {
            match key.code {
                KeyCode::Char(c) => self.input.push(c),
                KeyCode::Backspace => {
                    self.input.pop();
                }
                KeyCode::Esc => self.back(),
                KeyCode::Enter => self.submit_text(),
                _ => {}
            }
            return;
        }
        match key.code {
            KeyCode::Esc => self.back(),
            KeyCode::Char('q')
                if matches!(self.step, Step::Welcome | Step::Done | Step::AlreadySetUp) =>
            {
                self.quit = true
            }
            KeyCode::Up | KeyCode::Char('k') => {
                let n = if matches!(self.step, Step::Agents) {
                    2
                } else {
                    self.options().len()
                };
                self.select_next(n, -1)
            }
            KeyCode::Down | KeyCode::Char('j') | KeyCode::Tab => {
                let n = if matches!(self.step, Step::Agents) {
                    2
                } else {
                    self.options().len()
                };
                self.select_next(n, 1)
            }
            KeyCode::Left | KeyCode::Right | KeyCode::Char(' ')
                if matches!(self.step, Step::Agents) =>
            {
                let right = !matches!(key.code, KeyCode::Left);
                match self.list.selected() {
                    Some(0) => {
                        self.ttl = if right {
                            (self.ttl + 1) % TTLS.len()
                        } else {
                            (self.ttl + TTLS.len() - 1) % TTLS.len()
                        }
                    }
                    _ => self.remember = !self.remember,
                }
            }
            KeyCode::Enter => self.submit_choice(),
            _ => {}
        }
    }

    fn back(&mut self) {
        let prev = match self.step {
            Step::Homeserver => Step::Welcome,
            Step::CustomHomeserver | Step::Identity => Step::Homeserver,
            Step::Invite | Step::Phrase | Step::RecoveryFile => Step::Identity,
            Step::RecoveryPass => Step::RecoveryFile,
            Step::RingWait => {
                if let Some(t) = self.ring_task.take() {
                    t.abort();
                }
                Step::Identity
            }
            Step::VaultChoice => Step::Identity,
            Step::ImportPath | Step::Password => Step::VaultChoice,
            Step::Confirm => Step::Password,
            Step::Agents => Step::Password,
            Step::Welcome | Step::Done | Step::AlreadySetUp => {
                self.quit = true;
                return;
            }
            Step::Working => return,
        };
        self.go(prev);
    }

    fn submit_choice(&mut self) {
        let sel = self.list.selected().unwrap_or(0);
        match self.step {
            Step::Welcome => self.go(Step::Homeserver),
            Step::AlreadySetUp | Step::Done => self.quit = true,
            Step::Homeserver => match sel {
                0 => {
                    self.homeserver = "production".into();
                    self.testnet = false;
                    self.go(Step::Identity)
                }
                1 => {
                    self.homeserver = "staging".into();
                    self.testnet = false;
                    self.go(Step::Identity)
                }
                2 => {
                    self.testnet = false;
                    self.go(Step::CustomHomeserver)
                }
                _ => {
                    self.homeserver = "testnet".into();
                    self.testnet = true;
                    self.go(Step::Identity)
                }
            },
            Step::Identity => {
                self.id_kind =
                    [IdKind::New, IdKind::Phrase, IdKind::File, IdKind::Ring][sel.min(3)];
                match self.id_kind {
                    IdKind::Phrase => self.go(Step::Phrase),
                    IdKind::File => self.go(Step::RecoveryFile),
                    IdKind::New | IdKind::Ring if self.testnet => {
                        if self.id_kind == IdKind::Ring {
                            self.start_ring()
                        } else {
                            self.after_identity()
                        }
                    }
                    _ => self.go(Step::Invite),
                }
            }
            Step::VaultChoice => {
                self.vault = sel;
                if sel == 1 {
                    self.go(Step::ImportPath)
                } else {
                    self.import_path = None;
                    self.go(Step::Password)
                }
            }
            Step::Agents => {
                let ring = if self.id_kind == IdKind::Ring {
                    Some(self.phrase.to_string())
                } else {
                    None
                };
                self.start_work(ring);
            }
            _ => {}
        }
    }

    fn submit_text(&mut self) {
        let value = self.input.trim().to_string();
        match self.step {
            Step::CustomHomeserver => match config::resolve_homeserver(&value) {
                Ok(k) => {
                    self.homeserver = k;
                    self.go(Step::Identity)
                }
                Err(e) => self.error = Some(format!("{e:#}")),
            },
            Step::Invite => {
                self.invite = (!value.is_empty()).then_some(value);
                if self.id_kind == IdKind::Ring {
                    self.start_ring()
                } else {
                    self.after_identity()
                }
            }
            Step::Phrase => match identity::keypair_from_phrase(&value) {
                Ok(_) => {
                    self.phrase = Zeroizing::new(value);
                    self.invite = None;
                    if self.testnet {
                        self.after_identity()
                    } else {
                        self.go(Step::Invite)
                    }
                }
                Err(e) => self.error = Some(format!("{e:#}")),
            },
            Step::RecoveryFile => {
                let p = PathBuf::from(shellexpand(&value));
                if p.is_file() {
                    self.recovery_file = p;
                    self.go(Step::RecoveryPass)
                } else {
                    self.error = Some(format!("no file at {}", p.display()))
                }
            }
            Step::RecoveryPass => {
                let bytes = std::fs::read(&self.recovery_file).unwrap_or_default();
                match identity::keypair_from_recovery_file(&bytes, &self.input) {
                    Ok(_) => {
                        self.recovery_pass = Zeroizing::new(std::mem::take(&mut self.input));
                        self.invite = None;
                        if self.testnet {
                            self.after_identity()
                        } else {
                            self.go(Step::Invite)
                        }
                    }
                    Err(e) => self.error = Some(format!("{e:#}")),
                }
            }
            Step::ImportPath => {
                let p = PathBuf::from(shellexpand(&value));
                if p.is_file() {
                    self.import_path = Some(p);
                    self.go(Step::Password)
                } else {
                    self.error = Some(format!("no file at {}", p.display()))
                }
            }
            Step::Password => {
                let pw = std::mem::take(&mut self.input);
                if self.import_path.is_none() && pw.len() < 8 {
                    self.error =
                        Some("use at least 8 characters (a passphrase of 4+ words is best)".into());
                    return;
                }
                if let Some(p) = &self.import_path {
                    let creds = crate::vault::Credentials::password(pw.clone());
                    if let Err(e) = crate::vault::open_file(p, &creds) {
                        self.error = Some(format!("{e:#}"));
                        return;
                    }
                    self.password = Zeroizing::new(pw);
                    self.go(Step::Agents);
                    return;
                }
                self.password = Zeroizing::new(pw);
                self.go(Step::Confirm)
            }
            Step::Confirm => {
                if self.input == *self.password {
                    self.input.clear();
                    self.go(Step::Agents)
                } else {
                    self.go(Step::Password);
                    self.error = Some("passwords did not match; try again".into());
                }
            }
            _ => {}
        }
    }
}

fn shellexpand(s: &str) -> String {
    match (s.strip_prefix("~/"), dirs::home_dir()) {
        (Some(rest), Some(home)) => home.join(rest).display().to_string(),
        _ => s.to_string(),
    }
}

fn strength(pw: &str) -> (&'static str, Color) {
    let classes = [
        pw.chars().any(|c| c.is_ascii_lowercase()),
        pw.chars().any(|c| c.is_ascii_uppercase()),
        pw.chars().any(|c| c.is_ascii_digit()),
        pw.chars().any(|c| !c.is_ascii_alphanumeric()),
    ]
    .iter()
    .filter(|b| **b)
    .count();
    let score = pw.chars().count() + classes * 3;
    match score {
        0..=11 => ("weak", Color::Red),
        12..=19 => ("fair", Color::Yellow),
        20..=27 => ("good", Color::Green),
        _ => ("strong", ACCENT),
    }
}

fn draw(f: &mut Frame, app: &mut App) {
    let area = f.area();
    let outer = Block::bordered()
        .border_type(BorderType::Rounded)
        .border_style(Style::new().fg(DIM))
        .title(Line::from(vec![
            Span::styled(" pkc ", Style::new().fg(Color::Black).bg(ACCENT).bold()),
            Span::raw(" pubkeychain setup "),
        ]))
        .padding(Padding::new(2, 2, 1, 0));
    let inner = outer.inner(area);
    f.render_widget(outer, area);

    let [steps_area, body_area, help_area] = Layout::vertical([
        Constraint::Length(2),
        Constraint::Min(5),
        Constraint::Length(1),
    ])
    .areas(inner);

    let cur = app.progress();
    let mut spans = Vec::new();
    for (i, name) in STEPS.iter().enumerate() {
        let style = if i == cur {
            Style::new().fg(ACCENT).bold()
        } else if i < cur {
            Style::new().fg(Color::Green)
        } else {
            Style::new().fg(DIM)
        };
        let mark = if i < cur {
            "✓"
        } else if i == cur {
            "●"
        } else {
            "○"
        };
        spans.push(Span::styled(format!("{mark} {name}"), style));
        if i + 1 < STEPS.len() {
            spans.push(Span::styled("  ─  ", Style::new().fg(DIM)));
        }
    }
    f.render_widget(Paragraph::new(Line::from(spans)), steps_area);

    let help = match app.step {
        Step::Welcome => "Enter start · q quit",
        Step::Done | Step::AlreadySetUp => "Enter / q exit",
        Step::Working => "working…",
        Step::RingWait => "Esc cancel",
        Step::Agents => "↑↓ choose · ←→/Space change · Enter finish · Esc back",
        Step::Homeserver | Step::Identity | Step::VaultChoice => {
            "↑↓ choose · Enter select · Esc back"
        }
        _ => "type · Enter continue · Esc back",
    };
    f.render_widget(Paragraph::new(help).style(Style::new().fg(DIM)), help_area);

    let [body, err_area] =
        Layout::vertical([Constraint::Min(3), Constraint::Length(2)]).areas(body_area);
    if let Some(e) = &app.error {
        f.render_widget(
            Paragraph::new(format!("✗ {e}"))
                .style(Style::new().fg(Color::Red))
                .wrap(Wrap { trim: true }),
            err_area,
        );
    }
    draw_body(f, app, body);
}

fn heading(title: &str, lines: &[&str]) -> Text<'static> {
    let mut t = vec![
        Line::from(Span::styled(
            title.to_string(),
            Style::new().bold().fg(Color::White),
        )),
        Line::raw(""),
    ];
    for l in lines {
        t.push(Line::from(Span::styled(
            l.to_string(),
            Style::new().fg(Color::Gray),
        )));
    }
    Text::from(t)
}

fn draw_options(f: &mut Frame, app: &mut App, area: Rect, title: &str, intro: &[&str]) {
    let [head, list_area] = Layout::vertical([
        Constraint::Length(intro.len() as u16 + 3),
        Constraint::Min(3),
    ])
    .areas(area);
    f.render_widget(
        Paragraph::new(heading(title, intro)).wrap(Wrap { trim: true }),
        head,
    );
    let items: Vec<ListItem> = app
        .options()
        .into_iter()
        .map(|(name, desc)| {
            ListItem::new(Text::from(vec![
                Line::from(Span::styled(name, Style::new().bold())),
                Line::from(Span::styled(format!("  {desc}"), Style::new().fg(DIM))),
                Line::raw(""),
            ]))
        })
        .collect();
    let list = List::new(items)
        .highlight_symbol("▶ ")
        .highlight_style(Style::new().fg(ACCENT));
    f.render_stateful_widget(list, list_area, &mut app.list);
}

fn draw_input(
    f: &mut Frame,
    app: &App,
    area: Rect,
    title: &str,
    intro: &[&str],
    label: &str,
    masked: bool,
) {
    let [head, input_area, extra] = Layout::vertical([
        Constraint::Length(intro.len() as u16 + 3),
        Constraint::Length(3),
        Constraint::Min(1),
    ])
    .areas(area);
    f.render_widget(
        Paragraph::new(heading(title, intro)).wrap(Wrap { trim: true }),
        head,
    );
    let shown = if masked {
        "•".repeat(app.input.chars().count())
    } else {
        app.input.clone()
    };
    let cursor = if app.tick % 10 < 5 { "▏" } else { " " };
    let block = Block::bordered()
        .border_type(BorderType::Rounded)
        .border_style(Style::new().fg(ACCENT))
        .title(format!(" {label} "));
    f.render_widget(
        Paragraph::new(format!("{shown}{cursor}")).block(block),
        input_area,
    );
    if masked
        && matches!(app.step, Step::Password)
        && app.import_path.is_none()
        && !app.input.is_empty()
    {
        let (label, color) = strength(&app.input);
        f.render_widget(
            Paragraph::new(Line::from(vec![
                Span::raw("strength: "),
                Span::styled(label, Style::new().fg(color).bold()),
            ])),
            extra,
        );
    }
}

fn draw_body(f: &mut Frame, app: &mut App, area: Rect) {
    match app.step {
        Step::AlreadySetUp => {
            let cfg = Config::load().ok();
            let pubky = cfg
                .as_ref()
                .and_then(|c| c.pubky.clone())
                .unwrap_or_default();
            f.render_widget(
                Paragraph::new(heading(
                    "pkc is already set up on this machine",
                    &[
                        &format!("pubky: {pubky}"),
                        &format!(
                            "config: {}",
                            Config::path()
                                .map(|p| p.display().to_string())
                                .unwrap_or_default()
                        ),
                        "",
                        "Useful commands:  pkc status · pkc unlock · pkc ls · pkc add · pkc mcp",
                        "To start over, move the config directory away and run `pkc setup` again.",
                    ],
                ))
                .wrap(Wrap { trim: true }),
                area,
            );
        }
        Step::Welcome => {
            let text = Text::from(vec![
                Line::from(Span::styled(
                    "Your keys, usable by agents, never shown to them.",
                    Style::new().bold().fg(ACCENT),
                )),
                Line::raw(""),
                Line::raw(
                    "pubkeychain keeps your secrets in a standard KeePass (.kdbx) vault, encrypted with a",
                ),
                Line::raw(
                    "master password only you know, and syncs it to private storage on your Pubky homeserver.",
                ),
                Line::raw(""),
                Line::raw("Agents (Cursor, Claude Code, Codex, a Grok bot…) can then:"),
                Line::from(vec![
                    Span::styled("  • pkc run ", Style::new().fg(ACCENT)),
                    Span::raw("  start a CLI with a secret in its environment or stdin"),
                ]),
                Line::from(vec![
                    Span::styled("  • pkc http", Style::new().fg(ACCENT)),
                    Span::raw("  call an API with a secret in a header, only to that entry's host"),
                ]),
                Line::from(vec![
                    Span::styled("  • pkc totp", Style::new().fg(ACCENT)),
                    Span::raw("  read a 2FA code"),
                ]),
                Line::from(vec![
                    Span::styled("  • pkc mcp ", Style::new().fg(ACCENT)),
                    Span::raw("  all of the above as MCP tools"),
                ]),
                Line::raw(""),
                Line::raw(
                    "Secret values are redacted from everything an agent sees. Printing a secret needs your",
                ),
                Line::raw("master password, which agents never get."),
                Line::raw(""),
                Line::raw(
                    "This tutorial takes about two minutes: homeserver → identity → vault → agent access.",
                ),
            ]);
            f.render_widget(Paragraph::new(text).wrap(Wrap { trim: false }), area);
        }
        Step::Homeserver => draw_options(
            f,
            app,
            area,
            "Where should your vault sync?",
            &[
                "Your vault is stored under /priv on a Pubky homeserver: only your identity can read it, and it is",
                "KeePass-encrypted on top. You can switch homeservers later with `pkc config set homeserver …`.",
            ],
        ),
        Step::CustomHomeserver => draw_input(
            f,
            app,
            area,
            "Custom homeserver",
            &["Paste the homeserver's public key (z-base-32, 52 characters)."],
            "homeserver key",
            false,
        ),
        Step::Identity => draw_options(
            f,
            app,
            area,
            "Your Pubky identity",
            &[
                "A pubky is a public key that owns your homeserver account. pkc can hold its secret key here,",
                "or only a session approved from Pubky Ring.",
            ],
        ),
        Step::Invite => draw_input(
            f,
            app,
            area,
            "Invite code",
            &[
                "Staging and production homeservers need a single-use invite code (signup token).",
                "Leave empty if this pubky already has an account there.",
            ],
            "invite code",
            false,
        ),
        Step::Phrase => draw_input(
            f,
            app,
            area,
            "Recovery phrase",
            &["Type the 12 words, separated by spaces."],
            "recovery phrase",
            true,
        ),
        Step::RecoveryFile => draw_input(
            f,
            app,
            area,
            "Recovery file",
            &["Path to the .pkarr recovery file."],
            "path",
            false,
        ),
        Step::RecoveryPass => draw_input(
            f,
            app,
            area,
            "Recovery file passphrase",
            &["The passphrase chosen when the file was exported."],
            "passphrase",
            true,
        ),
        Step::RingWait => {
            let [left, right] =
                Layout::horizontal([Constraint::Length(62), Constraint::Min(20)]).areas(area);
            f.render_widget(
                Paragraph::new(identity::qr(&app.ring_url))
                    .style(Style::new().fg(Color::White).bg(Color::Black)),
                left,
            );
            let spinner = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"][app.tick % 10];
            let text = Text::from(vec![
                Line::from(Span::styled("Scan with Pubky Ring", Style::new().bold())),
                Line::raw(""),
                Line::raw(
                    "Open Pubky Ring, tap the scan button and approve access to /priv/pubkeychain/.",
                ),
                Line::raw(""),
                Line::from(vec![
                    Span::styled(spinner, Style::new().fg(ACCENT)),
                    Span::raw(" waiting for approval…"),
                ]),
                Line::raw(""),
                Line::from(Span::styled(app.ring_url.clone(), Style::new().fg(DIM))),
            ]);
            f.render_widget(Paragraph::new(text).wrap(Wrap { trim: false }), right);
        }
        Step::VaultChoice => draw_options(
            f,
            app,
            area,
            "Your vault",
            &[
                "pkc reads and writes standard KDBX 4 files (KDBX 3.1 is read and upgraded on save), so the same",
                "vault opens in KeePassXC, KeePassDX, Strongbox or KeeWeb.",
            ],
        ),
        Step::ImportPath => draw_input(
            f,
            app,
            area,
            "Import a KeePass database",
            &["Path to your .kdbx file. It is copied; the original stays untouched."],
            "path",
            false,
        ),
        Step::Password => {
            let intro: &[&str] = if app.import_path.is_some() {
                &["Enter the master password of the database you are importing."]
            } else {
                &[
                    "Choose the master password for your vault (or enter the existing one if your homeserver",
                    "already holds a vault). Agents never see it. It cannot be recovered if lost.",
                ]
            };
            draw_input(
                f,
                app,
                area,
                "Master password",
                intro,
                "master password",
                true,
            )
        }
        Step::Confirm => draw_input(
            f,
            app,
            area,
            "Confirm master password",
            &["Type it once more."],
            "master password again",
            true,
        ),
        Step::Agents => {
            let [head, opts] =
                Layout::vertical([Constraint::Length(6), Constraint::Min(4)]).areas(area);
            f.render_widget(
                Paragraph::new(heading("Agent access", &[
                    "After setup, a local agent keeps the vault unlocked so tools can use secrets.",
                    "It locks itself after a period of inactivity; `pkc lock` locks it at once.",
                    "Headless unlock stores the master password in the OS keychain (or an owner-only file on Linux)",
                    "so a bot can unlock without you. Leave it off on a laptop you use interactively.",
                ]))
                .wrap(Wrap { trim: true }),
                head,
            );
            let sel = app.list.selected().unwrap_or(0);
            let row = |i: usize, label: String| {
                let style = if sel == i {
                    Style::new().fg(ACCENT).bold()
                } else {
                    Style::new()
                };
                Line::from(vec![
                    Span::styled(if sel == i { "▶ " } else { "  " }, style),
                    Span::styled(label, style),
                ])
            };
            let text = Text::from(vec![
                row(0, format!("Auto-lock after:  ◀ {} ▶", TTLS[app.ttl].0)),
                Line::raw(""),
                row(
                    1,
                    format!(
                        "Headless unlock:  [{}]",
                        if app.remember { "x" } else { " " }
                    ),
                ),
                Line::raw(""),
                Line::from(Span::styled(
                    "Enter creates your identity, vault and agent.",
                    Style::new().fg(DIM),
                )),
            ]);
            f.render_widget(Paragraph::new(text), opts);
        }
        Step::Working => {
            let spinner = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"][app.tick % 10];
            f.render_widget(
                Paragraph::new(Line::from(vec![
                    Span::styled(spinner, Style::new().fg(ACCENT)),
                    Span::raw(
                        " Setting up: identity, homeserver account, vault, first sync, agent…",
                    ),
                ])),
                area,
            );
        }
        Step::Done => {
            let Some(s) = &app.summary else { return };
            let mut lines = vec![
                Line::from(Span::styled("All set.", Style::new().bold().fg(ACCENT))),
                Line::raw(""),
                Line::from(vec![
                    Span::styled("pubky   ", Style::new().fg(DIM)),
                    Span::raw(s.pubky.clone()),
                ]),
                Line::from(vec![
                    Span::styled("vault   ", Style::new().fg(DIM)),
                    Span::raw(s.vault.clone()),
                ]),
                Line::from(vec![
                    Span::styled("sync    ", Style::new().fg(DIM)),
                    Span::raw(s.sync.clone().unwrap_or_else(|| "off".into())),
                ]),
                Line::from(vec![
                    Span::styled("agent   ", Style::new().fg(DIM)),
                    Span::raw(if s.unlocked {
                        "unlocked"
                    } else {
                        "locked (run `pkc unlock`)"
                    }),
                ]),
                Line::raw(""),
            ];
            if let Some(p) = &s.phrase {
                lines.push(Line::from(Span::styled(
                    "Recovery phrase: write it down. It restores this pubky in Pubky Ring (Import → recovery phrase).",
                    Style::new().fg(Color::Yellow).add_modifier(Modifier::BOLD),
                )));
                lines.push(Line::from(Span::styled(
                    format!("  {}", p.as_str()),
                    Style::new().bold(),
                )));
                lines.push(Line::raw(""));
            }
            lines.extend([
                Line::from(Span::styled("Try it:", Style::new().bold())),
                Line::raw("  pkc add Dev/GitHub --url https://api.github.com --secret-field token=…   # or --generate"),
                Line::raw("  pkc run -e GH_TOKEN=Dev/GitHub#token -- gh api user"),
                Line::raw("  pkc http -H 'Authorization: Bearer {{Dev/GitHub#token}}' https://api.github.com/user"),
                Line::raw(""),
                Line::from(Span::styled("Agents (MCP):", Style::new().bold())),
                Line::raw("  Cursor:      ~/.cursor/mcp.json → {\"mcpServers\":{\"pkc\":{\"command\":\"pkc\",\"args\":[\"mcp\"]}}}"),
                Line::raw("  Claude Code: claude mcp add pkc -- pkc mcp"),
            ]);
            f.render_widget(
                Paragraph::new(Text::from(lines)).wrap(Wrap { trim: false }),
                area,
            );
        }
    }
}

async fn event_loop(terminal: &mut DefaultTerminal, app: &mut App) -> Result<()> {
    while !app.quit {
        terminal.draw(|f| draw(f, app))?;
        if event::poll(Duration::from_millis(100))?
            && let Event::Key(k) = event::read()?
        {
            app.on_key(k);
        }
        app.tick = app.tick.wrapping_add(1);
        app.poll_tasks().await;
    }
    Ok(())
}

pub async fn run() -> Result<()> {
    let mut terminal = ratatui::init();
    let mut app = App::new();
    let result = event_loop(&mut terminal, &mut app).await;
    ratatui::restore();
    if let Some(s) = &app.summary {
        println!("pkc is set up for {}.", s.pubky);
        if s.phrase.is_some() {
            println!(
                "Your recovery phrase was shown once; `pkc identity phrase` shows it again (master password required)."
            );
        }
    }
    result
}
