//! Wire protocol between `pkc` commands and the agent daemon (one JSON object per line).

use serde::{Deserialize, Serialize};

use crate::vault::EntryInfo;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "purpose", rename_all = "snake_case")]
pub enum Purpose {
    /// Inject into a child process started by `pkc run`.
    Run { program: String },
    /// Send in an HTTP request made by `pkc http`.
    Http { host: String },
    /// Print a current TOTP code.
    Totp,
    /// Print the secret itself. Allowed for entries marked `pkc.reveal=true`, or with the master password.
    Reveal { master_password: Option<String> },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewEntry {
    pub path: String,
    pub username: Option<String>,
    pub password: Option<String>,
    pub generate: Option<usize>,
    pub url: Option<String>,
    pub notes: Option<String>,
    pub otp: Option<String>,
    pub fields: Vec<(String, String, bool)>,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Request {
    Status,
    List {
        filter: Option<String>,
    },
    Show {
        entry: String,
    },
    /// Resolve TOTP codes or explicitly revealed secrets. Never returns secrets for `run` or `http`.
    Resolve {
        refs: Vec<String>,
        purpose: Purpose,
    },
    /// Execute a command inside the daemon with secrets injected and stdout/stderr redacted.
    Run {
        env: Vec<(String, String)>,
        stdin_ref: Option<String>,
        stdin_b64: Option<String>,
        argv: Vec<String>,
        cwd: Option<String>,
    },
    /// Execute an HTTPS request inside the daemon with secrets injected and response redacted.
    Http {
        method: String,
        url: String,
        headers: Vec<String>,
        body: Option<String>,
        include_headers: bool,
    },
    Upsert {
        entry: NewEntry,
        #[serde(default)]
        create_only: bool,
        #[serde(default)]
        master_password: Option<String>,
    },
    Remove {
        entry: String,
        #[serde(default)]
        master_password: Option<String>,
    },
    Attach {
        entry: String,
        name: String,
        data_b64: String,
        #[serde(default)]
        master_password: Option<String>,
    },
    Sync,
    Lock,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Status {
    pub vault: String,
    pub pubky: Option<String>,
    pub homeserver: String,
    pub remote_path: String,
    pub entries: usize,
    pub idle_lock_in_secs: u64,
    pub last_sync: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Response {
    Ok {
        message: String,
    },
    Status(Status),
    Entries {
        entries: Vec<EntryInfo>,
    },
    Entry {
        entry: EntryInfo,
    },
    /// Base64 values, in the same order as the requested refs.
    Secrets {
        values: Vec<String>,
    },
    /// Redacted result of a daemon-executed command.
    RunResult {
        exit_code: i32,
        stdout_b64: String,
        stderr_b64: String,
    },
    /// Redacted result of a daemon-executed HTTP request.
    HttpResult {
        status: u16,
        reason: String,
        body_b64: String,
    },
    Error {
        message: String,
    },
}
