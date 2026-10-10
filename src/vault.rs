//! KeePass (KDBX) operations on top of the `keepass` crate.

use std::path::Path;

use anyhow::{Context, Result, anyhow, bail};
use keepass::{
    Database, DatabaseKey,
    config::{DatabaseVersion, KdfConfig},
    db::{EntryId, EntryRef, GroupId, GroupRef, Value, fields},
};
use serde::Serialize;
use zeroize::Zeroizing;

/// Custom string field that restricts which commands may receive this entry's secrets.
pub const POLICY_CMDS: &str = "pkc.cmds";
/// Custom string field that restricts which hosts may receive this entry's secrets via `pkc http`.
pub const POLICY_HOSTS: &str = "pkc.hosts";
/// Custom string field (`true`) allowing `pkc get` to print the secret without the master password.
pub const POLICY_REVEAL: &str = "pkc.reveal";

pub struct Credentials {
    pub password: Option<Zeroizing<String>>,
    pub keyfile: Option<Zeroizing<Vec<u8>>>,
}

impl Credentials {
    pub fn password(pw: impl Into<String>) -> Self {
        Self {
            password: Some(Zeroizing::new(pw.into())),
            keyfile: None,
        }
    }

    pub fn with_keyfile_path(mut self, path: Option<&Path>) -> Result<Self> {
        if let Some(p) = path {
            let bytes =
                std::fs::read(p).with_context(|| format!("read keyfile {}", p.display()))?;
            self.keyfile = Some(Zeroizing::new(bytes));
        }
        Ok(self)
    }

    pub fn key(&self) -> Result<DatabaseKey> {
        let mut key = DatabaseKey::new();
        if let Some(pw) = &self.password {
            // An empty password next to a key file means "key file only", as in KeePassXC.
            if !(pw.is_empty() && self.keyfile.is_some()) {
                key = key.with_password(pw);
            }
        }
        if let Some(kf) = &self.keyfile {
            key = key.with_keyfile(&mut kf.as_slice())?;
        }
        if key.is_empty() {
            bail!("a master password or key file is required");
        }
        Ok(key)
    }
}

pub fn open_bytes(data: &[u8], creds: &Credentials) -> Result<Database> {
    Database::parse(data, creds.key()?).map_err(|e| anyhow!("cannot open vault: {e}"))
}

pub fn open_file(path: &Path, creds: &Credentials) -> Result<Database> {
    let data = std::fs::read(path).with_context(|| format!("read {}", path.display()))?;
    open_bytes(&data, creds)
}

/// Key derivation for vaults pkc creates or upgrades: Argon2id, 64 MiB, like KeePassXC's defaults.
pub fn strong_kdf() -> KdfConfig {
    KdfConfig::Argon2id {
        iterations: 10,
        memory: 64 * 1024 * 1024,
        parallelism: 2,
        version: argon2::Version::Version13,
    }
}

/// Serialize to KDBX 4. Databases opened from KDBX 3.1 are upgraded on save.
pub fn save_bytes(db: &mut Database, creds: &Credentials) -> Result<Vec<u8>> {
    if !matches!(db.config.version, DatabaseVersion::KDB4(_)) {
        db.config.version = keepass::config::DatabaseConfig::default().version;
        if matches!(db.config.kdf_config, KdfConfig::Aes { .. }) {
            db.config.kdf_config = strong_kdf();
        }
    }
    let mut out = Vec::new();
    db.save(&mut out, creds.key()?)
        .map_err(|e| anyhow!("cannot save vault: {e}"))?;
    Ok(out)
}

pub fn new_database(name: &str) -> Database {
    let mut db = Database::new();
    db.config.kdf_config = strong_kdf();
    db.meta.database_name = Some(name.to_string());
    db.root_mut().name = "Root".into();
    db
}

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct EntryInfo {
    pub uuid: String,
    pub path: String,
    pub title: String,
    pub username: Option<String>,
    pub url: Option<String>,
    pub tags: Vec<String>,
    /// Names of all string fields (values are never included).
    pub fields: Vec<String>,
    pub attachments: Vec<String>,
    pub has_totp: bool,
}

/// Ids from `group` up to (and including) the root.
fn ancestry(db: &Database, group: GroupId) -> Vec<GroupId> {
    let mut ids = vec![group];
    let mut cur = group;
    while let Some(parent) = db.group(cur).and_then(|g| g.parent().map(|p| p.id())) {
        ids.push(parent);
        cur = parent;
    }
    ids
}

fn group_path(group: &GroupRef<'_>) -> Vec<String> {
    let db = group.database();
    let mut ids = ancestry(db, group.id());
    ids.pop(); // the root group's own name is not part of paths
    ids.reverse();
    ids.into_iter()
        .filter_map(|id| db.group(id).map(|g| g.name.clone()))
        .collect()
}

pub fn entry_path(entry: &EntryRef<'_>) -> String {
    let mut parts = group_path(&entry.parent());
    parts.push(entry.get_title().unwrap_or("").to_string());
    parts.join("/")
}

pub fn entry_info(entry: &EntryRef<'_>) -> EntryInfo {
    let mut field_names: Vec<String> = entry.fields.keys().cloned().collect();
    field_names.sort();
    let mut attachments: Vec<String> = entry
        .attachments_named()
        .map(|(n, _)| n.to_string())
        .collect();
    attachments.sort();
    EntryInfo {
        uuid: entry.id().uuid().to_string(),
        path: entry_path(entry),
        title: entry.get_title().unwrap_or("").to_string(),
        username: entry.get_username().map(str::to_string),
        url: entry.get_url().map(str::to_string),
        tags: entry.tags.clone(),
        has_totp: entry.get_raw_otp_value().is_some(),
        fields: field_names,
        attachments,
    }
}

fn in_recycle_bin(db: &Database, entry: &EntryRef<'_>) -> bool {
    let Some(bin) = db.recycle_bin() else {
        return false;
    };
    ancestry(db, entry.parent().id()).contains(&bin.id())
}

pub fn list(db: &Database, filter: Option<&str>) -> Vec<EntryInfo> {
    let needle = filter.map(str::to_lowercase);
    let mut out: Vec<EntryInfo> = db
        .iter_all_entries()
        .filter(|e| !in_recycle_bin(db, e))
        .map(|e| entry_info(&e))
        .filter(|info| match &needle {
            None => true,
            Some(n) => {
                info.path.to_lowercase().contains(n)
                    || info.url.as_deref().unwrap_or("").to_lowercase().contains(n)
                    || info
                        .username
                        .as_deref()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains(n)
                    || info.tags.iter().any(|t| t.to_lowercase().contains(n))
            }
        })
        .collect();
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out
}

/// A reference to one secret: `Group/Sub/Title` (or entry UUID) plus an optional `#field`.
///
/// Fields: `password` (default), `username`, `url`, `notes`, `title`, `totp`,
/// any custom field name, or `attachment:<name>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SecretRef {
    pub entry: String,
    pub field: String,
}

impl SecretRef {
    pub fn parse(s: &str) -> Result<Self> {
        let s = s.trim();
        let s = s.strip_prefix("pkc://").unwrap_or(s);
        let (entry, field) = match s.rsplit_once('#') {
            Some((e, f)) => (e, f),
            None => (s, "password"),
        };
        if entry.is_empty() {
            bail!("empty secret reference");
        }
        Ok(Self {
            entry: entry.trim_matches('/').to_string(),
            field: field.to_string(),
        })
    }
}

impl std::fmt::Display for SecretRef {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}#{}", self.entry, self.field)
    }
}

pub fn find_entry<'a>(db: &'a Database, query: &str) -> Result<EntryRef<'a>> {
    let id = find_entry_id(db, query)?;
    db.entry(id).ok_or_else(|| anyhow!("entry vanished"))
}

pub fn find_entry_id(db: &Database, query: &str) -> Result<EntryId> {
    let query = query.trim_matches('/');
    let candidates: Vec<(EntryId, String, String)> = db
        .iter_all_entries()
        .filter(|e| !in_recycle_bin(db, e))
        .map(|e| {
            (
                e.id(),
                entry_path(&e),
                e.get_title().unwrap_or("").to_string(),
            )
        })
        .collect();
    if let Some((id, ..)) = candidates
        .iter()
        .find(|(id, ..)| id.uuid().to_string().eq_ignore_ascii_case(query))
    {
        return Ok(*id);
    }
    let exact: Vec<&(EntryId, String, String)> =
        candidates.iter().filter(|(_, p, _)| p == query).collect();
    match exact.len() {
        1 => return Ok(exact[0].0),
        0 => {}
        n => bail!("`{query}` matches {n} entries; use the entry UUID"),
    }
    let lower = query.to_lowercase();
    let loose: Vec<&(EntryId, String, String)> = candidates
        .iter()
        .filter(|(_, p, t)| t.to_lowercase() == lower || p.to_lowercase() == lower)
        .collect();
    match loose.len() {
        1 => Ok(loose[0].0),
        0 => bail!("no entry `{query}` (try `pkc ls`)"),
        n => bail!(
            "`{query}` matches {n} entries: {}; use the full path",
            loose
                .iter()
                .map(|(_, p, _)| p.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        ),
    }
}

/// Resolve a secret value. TOTP references yield the current code.
pub fn resolve(db: &Database, r: &SecretRef) -> Result<Zeroizing<Vec<u8>>> {
    let entry = find_entry(db, &r.entry)?;
    let field = r.field.as_str();
    if let Some(name) = field.strip_prefix("attachment:") {
        let att = entry
            .attachment_by_name(name)
            .ok_or_else(|| anyhow!("entry `{}` has no attachment `{name}`", r.entry))?;
        return Ok(Zeroizing::new(att.data.get().clone()));
    }
    let key = match field.to_lowercase().as_str() {
        "password" | "pass" | "pw" => fields::PASSWORD.to_string(),
        "username" | "user" => fields::USERNAME.to_string(),
        "url" => fields::URL.to_string(),
        "notes" => fields::NOTES.to_string(),
        "title" => fields::TITLE.to_string(),
        "totp" | "otp" => {
            let otp = entry
                .get_otp()
                .map_err(|e| anyhow!("entry `{}` has no usable TOTP: {e}", r.entry))?;
            let code = otp.value_now().map_err(|e| anyhow!("{e}"))?;
            return Ok(Zeroizing::new(code.code.into_bytes()));
        }
        _ => field.to_string(),
    };
    let value = entry
        .fields
        .get(&key)
        .or_else(|| {
            entry
                .fields
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(&key))
                .map(|(_, v)| v)
        })
        .ok_or_else(|| anyhow!("entry `{}` has no field `{field}`", r.entry))?;
    Ok(Zeroizing::new(value.get().as_bytes().to_vec()))
}

/// Comma/space separated policy list from a custom field, if present.
pub fn policy_list(entry: &EntryRef<'_>, field: &str) -> Option<Vec<String>> {
    entry.get(field).map(|v| {
        v.split([',', ' ', '\n'])
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect()
    })
}

pub fn policy_flag(entry: &EntryRef<'_>, field: &str) -> bool {
    entry
        .get(field)
        .map(|v| matches!(v.trim().to_lowercase().as_str(), "true" | "yes" | "1"))
        .unwrap_or(false)
}

fn ensure_group_path(db: &mut Database, parts: &[&str]) -> GroupId {
    let mut current = db.root().id();
    for part in parts.iter().filter(|p| !p.is_empty()) {
        let existing = db
            .group(current)
            .and_then(|g| g.groups().find(|c| c.name == *part).map(|c| c.id()));
        current = match existing {
            Some(id) => id,
            None => {
                let mut parent = db.group_mut(current).expect("group exists");
                let mut child = parent.add_group();
                child.name = part.to_string();
                child.id()
            }
        };
    }
    current
}

#[derive(Debug, Default, Clone)]
pub struct EntryUpdate {
    pub username: Option<String>,
    pub password: Option<Zeroizing<String>>,
    pub url: Option<String>,
    pub notes: Option<String>,
    pub otp: Option<String>,
    pub fields: Vec<(String, String, bool)>,
    pub tags: Vec<String>,
}

/// Create or update the entry at `path` (`Group/Sub/Title`), keeping history like KeePass does.
pub fn upsert(db: &mut Database, path: &str, update: EntryUpdate) -> Result<EntryId> {
    let path = path.trim_matches('/');
    let mut parts: Vec<&str> = path.split('/').collect();
    let title = parts
        .pop()
        .filter(|t| !t.is_empty())
        .ok_or_else(|| anyhow!("entry path needs a title"))?;
    let existing = find_entry(db, path)
        .ok()
        .filter(|e| entry_path(e).eq_ignore_ascii_case(path))
        .map(|e| e.id());
    let group_id = ensure_group_path(db, &parts);
    let otp = update.otp.as_deref().map(otp_uri).transpose()?;
    let apply = |e: &mut dyn FnMut(&str, Value<String>)| {
        e(fields::TITLE, Value::unprotected(title.to_string()));
        if let Some(v) = &update.username {
            e(fields::USERNAME, Value::unprotected(v.clone()));
        }
        if let Some(v) = &update.password {
            e(fields::PASSWORD, Value::protected(v.to_string()));
        }
        if let Some(v) = &update.url {
            e(fields::URL, Value::unprotected(v.clone()));
        }
        if let Some(v) = &update.notes {
            e(fields::NOTES, Value::unprotected(v.clone()));
        }
        if let Some(v) = &otp {
            e(fields::OTP, Value::protected(v.clone()));
        }
        for (k, v, protected) in &update.fields {
            let value = if *protected {
                Value::protected(v.clone())
            } else {
                Value::unprotected(v.clone())
            };
            e(k, value);
        }
    };
    let id = match existing {
        Some(id) => {
            let mut entry = db.entry_mut(id).ok_or_else(|| anyhow!("entry vanished"))?;
            entry.edit_tracking(|t| {
                apply(&mut |k, v| t.set(k, v));
                for tag in &update.tags {
                    if !t.tags.contains(tag) {
                        t.tags.push(tag.clone());
                    }
                }
            });
            id
        }
        None => {
            let mut group = db
                .group_mut(group_id)
                .ok_or_else(|| anyhow!("group vanished"))?;
            let mut entry = group.add_entry();
            apply(&mut |k, v| entry.set(k, v));
            entry.tags.extend(update.tags.iter().cloned());
            entry.id()
        }
    };
    Ok(id)
}

/// Move an entry to the recycle bin (creating it, like KeePass), or delete it if already there.
pub fn remove(db: &mut Database, path: &str) -> Result<()> {
    let id = find_entry_id(db, path)?;
    let bin = match db.recycle_bin().map(|g| g.id()) {
        Some(b) => b,
        None => {
            let mut root = db.root_mut();
            let mut bin = root.add_group();
            bin.name = "Recycle Bin".into();
            bin.enable_searching = Some(false);
            let bin_id = bin.id();
            db.meta.recyclebin_enabled = Some(true);
            db.meta.recyclebin_uuid = Some(bin_id.uuid());
            bin_id
        }
    };
    let mut entry = db.entry_mut(id).ok_or_else(|| anyhow!("entry vanished"))?;
    entry.move_to(bin).map_err(|e| anyhow!("{e}"))?;
    Ok(())
}

pub fn add_attachment(db: &mut Database, path: &str, name: &str, data: Vec<u8>) -> Result<()> {
    let id = find_entry_id(db, path)?;
    let mut entry = db.entry_mut(id).ok_or_else(|| anyhow!("entry vanished"))?;
    entry.remove_attachment_by_name(name);
    entry.add_attachment(name.to_string(), Value::protected(data));
    Ok(())
}

/// Merge `other` into `db` (KeePass-style, newest change wins per entry, history kept).
pub fn merge(db: &mut Database, other: &Database) -> Result<usize> {
    let log = db.merge(other).map_err(|e| anyhow!("merge failed: {e}"))?;
    Ok(log.events.len())
}

/// Accept an `otpauth://` URI as is, or turn a bare base32 secret into a standard SHA1/6-digit/30s URI.
pub fn otp_uri(input: &str) -> Result<String> {
    let input = input.trim();
    if input.starts_with("otpauth://") {
        return Ok(input.to_string());
    }
    let secret: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .collect::<String>()
        .to_uppercase();
    let secret = secret.trim_end_matches('=');
    if secret.is_empty() || !secret.chars().all(|c| matches!(c, 'A'..='Z' | '2'..='7')) {
        bail!("--otp needs an otpauth:// URI or a base32 secret");
    }
    Ok(format!(
        "otpauth://totp/pkc?secret={secret}&algorithm=SHA1&digits=6&period=30"
    ))
}

pub fn sha256_hex(data: &[u8]) -> String {
    use sha2::Digest;
    hex::encode(sha2::Sha256::digest(data))
}
