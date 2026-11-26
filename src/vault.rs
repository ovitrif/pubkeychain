//! KeePass (KDBX) operations on top of the `keepass` crate.

use std::path::Path;

use anyhow::{Context, Result, anyhow, bail};
use keepass::{
    Database, DatabaseKey,
    config::{DatabaseVersion, KdfConfig},
    db::{Entry, EntryId, EntryRef, GroupId, GroupRef, History, Value, fields},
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
    /// Id of the entry's custom icon (its image comes from [`icons`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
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
        icon: entry.custom_icon().map(|i| i.id().uuid().to_string()),
    }
}

/// Custom icon images by id, for the icons that live entries use.
pub fn icons(db: &Database) -> std::collections::BTreeMap<String, Vec<u8>> {
    db.iter_all_entries()
        .filter(|e| !in_recycle_bin(db, e))
        .filter_map(|e| e.custom_icon().map(|i| (i.id().uuid().to_string(), i.data.clone())))
        .collect()
}

/// Give an entry a custom icon (PNG bytes), or remove it with `None`. Identical images share one
/// icon, and icons nothing uses any more are dropped from the database.
///
/// Updates `last_modification` so sync/merge propagates the icon without polluting field history.
pub fn set_icon(db: &mut Database, query: &str, image: Option<Vec<u8>>) -> Result<()> {
    if image.as_ref().is_some_and(|d| d.len() > 256 * 1024) {
        bail!("icons are limited to 256 KB");
    }
    let id = find_entry_id(db, query)?;
    let existing = image
        .as_ref()
        .and_then(|d| db.iter_all_custom_icons().find(|i| &i.data == d).map(|i| i.id()));
    let mut entry = db.entry_mut(id).ok_or_else(|| anyhow!("entry vanished"))?;
    match (image, existing) {
        (None, _) => entry.set_icon_none(),
        (Some(_), Some(icon)) => {
            entry.set_icon_custom(icon).map_err(|e| anyhow!("{e}"))?;
        }
        (Some(data), None) => {
            entry.set_icon_custom_new(data);
        }
    }
    entry.times.last_modification = Some(keepass::db::Times::now());
    let unused: Vec<_> = db
        .iter_all_custom_icons()
        .filter(|i| i.entries(true).next().is_none() && i.groups().next().is_none())
        .map(|i| i.id())
        .collect();
    for icon in unused {
        if let Some(i) = db.custom_icon_mut(icon) {
            i.remove();
        }
    }
    Ok(())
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
    if title.contains('#') {
        bail!("titles cannot contain `#`");
    }
    if parts.iter().any(|p| p.contains('#')) {
        bail!("group names cannot contain `#`");
    }
    for (k, _, _) in &update.fields {
        if matches!(
            k.as_str(),
            fields::TITLE
                | fields::USERNAME
                | fields::PASSWORD
                | fields::URL
                | fields::NOTES
                | fields::OTP
        ) {
            bail!("`{k}` is a standard KeePass field; use its dedicated option instead of --field");
        }
    }
    let existing = find_entry(db, path)
        .ok()
        .filter(|e| entry_path(e).eq_ignore_ascii_case(path))
        .map(|e| e.id());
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
            let group_id = ensure_group_path(db, &parts);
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

/// Move an entry to the recycle bin (creating it, like KeePass), updating `location_changed`
/// so the deletion propagates across sync merges.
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
    let now = keepass::db::Times::now();
    // Ensure location_changed advances strictly past any previous timestamp so merge sees the move.
    let next = match entry.times.location_changed {
        Some(prev) if prev >= now => prev + chrono::Duration::seconds(1),
        _ => now,
    };
    entry.times.location_changed = Some(next);
    Ok(())
}

/// Entries currently in the KeePass Recycle Bin.
pub fn list_trash(db: &Database) -> Vec<EntryInfo> {
    let Some(bin) = db.recycle_bin().map(|g| g.id()) else {
        return Vec::new();
    };
    let mut out: Vec<EntryInfo> = db
        .iter_all_entries()
        .filter(|e| ancestry(db, e.parent().id()).contains(&bin))
        .map(|e| entry_info(&e))
        .collect();
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out
}

/// Restore an entry from the Recycle Bin back to the Root group, advancing `location_changed`.
pub fn restore_from_trash(db: &mut Database, uuid: &str) -> Result<EntryId> {
    let bin = db
        .recycle_bin()
        .map(|g| g.id())
        .ok_or_else(|| anyhow!("recycle bin is empty"))?;
    let id = db
        .iter_all_entries()
        .find(|e| {
            ancestry(db, e.parent().id()).contains(&bin)
                && e.id().uuid().to_string().eq_ignore_ascii_case(uuid)
        })
        .map(|e| e.id())
        .ok_or_else(|| anyhow!("no trashed entry `{uuid}`"))?;
    let root_id = db.root().id();
    let mut entry = db.entry_mut(id).ok_or_else(|| anyhow!("entry vanished"))?;
    entry.move_to(root_id).map_err(|e| anyhow!("{e}"))?;
    let now = keepass::db::Times::now();
    let next = match entry.times.location_changed {
        Some(prev) if prev >= now => prev + chrono::Duration::seconds(1),
        _ => now,
    };
    entry.times.location_changed = Some(next);
    Ok(id)
}

/// Permanently delete an entry from the Recycle Bin, recording a KeePass DeletedObject tombstone
/// via `track_changes().remove()` so the deletion propagates across sync merges.
pub fn purge_from_trash(db: &mut Database, uuid: &str) -> Result<()> {
    let bin = db
        .recycle_bin()
        .map(|g| g.id())
        .ok_or_else(|| anyhow!("recycle bin is empty"))?;
    let id = db
        .iter_all_entries()
        .find(|e| {
            ancestry(db, e.parent().id()).contains(&bin)
                && e.id().uuid().to_string().eq_ignore_ascii_case(uuid)
        })
        .map(|e| e.id())
        .ok_or_else(|| anyhow!("no trashed entry `{uuid}`"))?;
    let mut entry = db.entry_mut(id).ok_or_else(|| anyhow!("entry vanished"))?;
    entry.track_changes().remove();
    Ok(())
}

pub fn add_attachment(db: &mut Database, path: &str, name: &str, data: Vec<u8>) -> Result<()> {
    let id = find_entry_id(db, path)?;
    let mut entry = db.entry_mut(id).ok_or_else(|| anyhow!("entry vanished"))?;
    entry.edit_tracking(|t| {
        t.as_mut().remove_attachment_by_name(name);
        t.as_mut()
            .add_attachment(name.to_string(), Value::protected(data));
        let now = keepass::db::Times::now();
        let next = match t.times.last_modification {
            Some(prev) if prev >= now => prev + chrono::Duration::seconds(1),
            _ => now,
        };
        t.times.last_modification = Some(next);
    });
    Ok(())
}

pub fn remove_attachment(db: &mut Database, path: &str, name: &str) -> Result<()> {
    let id = find_entry_id(db, path)?;
    let mut entry = db.entry_mut(id).ok_or_else(|| anyhow!("entry vanished"))?;
    entry.edit_tracking(|t| {
        t.as_mut().remove_attachment_by_name(name);
        let now = keepass::db::Times::now();
        let next = match t.times.last_modification {
            Some(prev) if prev >= now => prev + chrono::Duration::seconds(1),
            _ => now,
        };
        t.times.last_modification = Some(next);
    });
    Ok(())
}

/// Group paths (`Work/Infra`), excluding the recycle bin and the root.
pub fn groups(db: &Database) -> Vec<String> {
    let bin = db.recycle_bin().map(|g| g.id());
    let mut out: Vec<String> = db
        .iter_all_groups()
        .filter(|g| g.id() != db.root().id())
        .filter(|g| bin.is_none_or(|b| !ancestry(db, g.id()).contains(&b)))
        .map(|g| group_path(&g).join("/"))
        .collect();
    out.sort();
    out
}

const STANDARD_FIELDS: [&str; 6] = [
    fields::TITLE,
    fields::USERNAME,
    fields::PASSWORD,
    fields::URL,
    fields::NOTES,
    fields::OTP,
];
const POLICY_FIELDS: [&str; 3] = [POLICY_CMDS, POLICY_HOSTS, POLICY_REVEAL];

#[derive(Debug, Clone, Serialize, serde::Deserialize, Default)]
#[serde(default)]
pub struct Field {
    pub name: String,
    pub value: String,
    pub protected: bool,
}

#[derive(Debug, Clone, Serialize, serde::Deserialize, Default)]
#[serde(default)]
pub struct Policy {
    pub cmds: Option<Vec<String>>,
    pub hosts: Option<Vec<String>>,
    pub reveal: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Attachment {
    pub name: String,
    pub size: usize,
}

/// Everything about an entry, secret values included: for the human UI only, never for agents.
#[derive(Debug, Clone, Serialize)]
pub struct EntryDetail {
    pub uuid: String,
    pub path: String,
    pub group: String,
    pub title: String,
    pub username: String,
    pub password: String,
    pub url: String,
    pub notes: String,
    pub otp: String,
    pub fields: Vec<Field>,
    pub tags: Vec<String>,
    pub attachments: Vec<Attachment>,
    pub icon: Option<String>,
    pub policy: Policy,
    pub created: Option<String>,
    pub modified: Option<String>,
    pub history: usize,
}

pub fn entry_detail(entry: &EntryRef<'_>) -> EntryDetail {
    let get = |k: &str| entry.get(k).unwrap_or("").to_string();
    let mut custom: Vec<Field> = entry
        .fields
        .iter()
        .filter(|(k, _)| {
            !STANDARD_FIELDS.contains(&k.as_str()) && !POLICY_FIELDS.contains(&k.as_str())
        })
        .map(|(k, v)| Field {
            name: k.clone(),
            value: v.get().clone(),
            protected: v.is_protected(),
        })
        .collect();
    custom.sort_by(|a, b| a.name.cmp(&b.name));
    let mut attachments: Vec<Attachment> = entry
        .attachments_named()
        .map(|(n, a)| Attachment {
            name: n.to_string(),
            size: a.data.get().len(),
        })
        .collect();
    attachments.sort_by(|a, b| a.name.cmp(&b.name));
    let ts =
        |t: Option<chrono::NaiveDateTime>| t.map(|t| t.format("%Y-%m-%dT%H:%M:%SZ").to_string());
    EntryDetail {
        uuid: entry.id().uuid().to_string(),
        path: entry_path(entry),
        group: group_path(&entry.parent()).join("/"),
        title: get(fields::TITLE),
        username: get(fields::USERNAME),
        password: get(fields::PASSWORD),
        url: get(fields::URL),
        notes: get(fields::NOTES),
        otp: get(fields::OTP),
        fields: custom,
        tags: entry.tags.clone(),
        attachments,
        icon: entry.custom_icon().map(|i| i.id().uuid().to_string()),
        policy: Policy {
            cmds: policy_list(entry, POLICY_CMDS),
            hosts: policy_list(entry, POLICY_HOSTS),
            reveal: policy_flag(entry, POLICY_REVEAL),
        },
        created: ts(entry.times.creation),
        modified: ts(entry.times.last_modification),
        history: entry
            .history
            .as_ref()
            .map(|h| h.get_entries().len())
            .unwrap_or(0),
    }
}

/// An earlier version of an entry, as kept in its KeePass history.
#[derive(Debug, Clone, serde::Serialize)]
pub struct Version {
    pub modified: Option<String>,
    pub title: String,
    pub username: String,
    pub password: String,
    pub url: String,
    pub notes: String,
    pub otp: String,
    pub fields: Vec<Field>,
}

/// The entry's earlier versions, newest first.
pub fn entry_history(entry: &EntryRef<'_>) -> Vec<Version> {
    let Some(history) = entry.history.as_ref() else {
        return Vec::new();
    };
    let mut versions: Vec<Version> = history
        .get_entries()
        .iter()
        .map(|e| {
            let get = |k: &str| e.get(k).unwrap_or("").to_string();
            let mut fields: Vec<Field> = e
                .fields
                .iter()
                .filter(|(k, _)| {
                    !STANDARD_FIELDS.contains(&k.as_str()) && !POLICY_FIELDS.contains(&k.as_str())
                })
                .map(|(k, v)| Field {
                    name: k.clone(),
                    value: v.get().clone(),
                    protected: v.is_protected(),
                })
                .collect();
            fields.sort_by(|a, b| a.name.cmp(&b.name));
            Version {
                modified: e
                    .times
                    .last_modification
                    .map(|t| t.format("%Y-%m-%dT%H:%M:%SZ").to_string()),
                title: get(fields::TITLE),
                username: get(fields::USERNAME),
                password: get(fields::PASSWORD),
                url: get(fields::URL),
                notes: get(fields::NOTES),
                otp: get(fields::OTP),
                fields,
            }
        })
        .collect();
    versions.sort_by(|a, b| b.modified.cmp(&a.modified));
    versions
}

/// Bring back the fields and tags of an earlier version; the current one moves into history.
///
/// Agent policy fields (`pkc.cmds`, `pkc.hosts`, `pkc.reveal`) are preserved from the current
/// entry so restoring an old version cannot silently loosen access controls.
pub fn restore_version(
    db: &mut Database,
    uuid: &str,
    modified: Option<&str>,
    index: Option<usize>,
) -> Result<EntryId> {
    let id = find_entry_id(db, uuid)?;
    let fmt_ts = |e: &Entry| {
        e.times
            .last_modification
            .map(|t| t.format("%Y-%m-%dT%H:%M:%SZ").to_string())
    };
    let old = db
        .entry(id)
        .and_then(|e| {
            let mut sorted: Vec<Entry> = e.history.as_ref()?.get_entries().clone();
            sorted.sort_by_key(|a| std::cmp::Reverse(fmt_ts(a)));
            if let Some(i) = index
                && let Some(v) = sorted.get(i)
                && (modified.is_none() || fmt_ts(v).as_deref() == modified)
            {
                return Some(v.clone());
            }
            let target = modified?;
            sorted
                .into_iter()
                .find(|v| fmt_ts(v).as_deref() == Some(target))
        })
        .ok_or_else(|| anyhow!("no matching version in history"))?;
    let mut entry = db.entry_mut(id).ok_or_else(|| anyhow!("entry vanished"))?;
    entry.edit_tracking(|t| {
        let policies: Vec<(String, Value<String>)> = POLICY_FIELDS
            .iter()
            .filter_map(|&k| t.fields.get(k).map(|v| (k.to_string(), v.clone())))
            .collect();
        t.fields = old.fields.clone();
        for &k in &POLICY_FIELDS {
            t.fields.remove(k);
        }
        for (k, v) in policies {
            t.fields.insert(k, v);
        }
        t.tags = old.tags.clone();
        let now = keepass::db::Times::now();
        let next = match t.times.last_modification {
            Some(prev) if prev >= now => prev + chrono::Duration::seconds(1),
            _ => now,
        };
        t.times.last_modification = Some(next);
    });
    Ok(id)
}

/// A full entry as edited in the UI; saving replaces every field (absent custom fields are removed).
#[derive(Debug, Clone, serde::Deserialize, Default)]
#[serde(default)]
pub struct EntryInput {
    pub uuid: Option<String>,
    pub group: String,
    pub title: String,
    pub username: String,
    pub password: String,
    pub url: String,
    pub notes: String,
    pub otp: String,
    pub fields: Vec<Field>,
    pub tags: Vec<String>,
    pub policy: Policy,
    /// Optional optimistic concurrency token (previous `modified` timestamp); rejected on mismatch
    /// unless `force` is true so an open editor never silently clobbers a remote sync edit.
    pub expected_modified: Option<String>,
    pub force: bool,
}

pub fn save_entry(db: &mut Database, input: &EntryInput) -> Result<EntryId> {
    let title = input.title.trim();
    if title.is_empty() {
        bail!("an entry needs a title");
    }
    if title.contains('/') || title.contains('#') {
        bail!("titles cannot contain `/` or `#`");
    }
    let otp = if input.otp.trim().is_empty() {
        None
    } else {
        Some(otp_uri(&input.otp)?)
    };
    for f in &input.fields {
        let n = f.name.trim();
        if n.is_empty() || STANDARD_FIELDS.contains(&n) || POLICY_FIELDS.contains(&n) {
            bail!("invalid custom field name `{n}`");
        }
    }
    let parts: Vec<&str> = input
        .group
        .split('/')
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect();
    let group_id = ensure_group_path(db, &parts);
    let join = |v: &Option<Vec<String>>| {
        v.as_ref()
            .map(|l| {
                l.iter()
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(",")
            })
            .filter(|s| !s.is_empty())
    };
    let cmds = join(&input.policy.cmds);
    let hosts = join(&input.policy.hosts);
    let apply = |t: &mut dyn FnMut(&str, Option<Value<String>>)| {
        t(fields::TITLE, Some(Value::unprotected(title.to_string())));
        t(
            fields::USERNAME,
            Some(Value::unprotected(input.username.clone())),
        );
        t(
            fields::PASSWORD,
            Some(Value::protected(input.password.clone())),
        );
        t(fields::URL, Some(Value::unprotected(input.url.clone())));
        t(fields::NOTES, Some(Value::unprotected(input.notes.clone())));
        t(fields::OTP, otp.clone().map(Value::protected));
        t(POLICY_CMDS, cmds.clone().map(Value::unprotected));
        t(POLICY_HOSTS, hosts.clone().map(Value::unprotected));
        t(
            POLICY_REVEAL,
            input
                .policy
                .reveal
                .then(|| Value::unprotected("true".to_string())),
        );
        for f in &input.fields {
            let v = if f.protected {
                Value::protected(f.value.clone())
            } else {
                Value::unprotected(f.value.clone())
            };
            t(f.name.trim(), Some(v));
        }
    };
    let keep: Vec<String> = input
        .fields
        .iter()
        .map(|f| f.name.trim().to_string())
        .collect();
    let existing = match &input.uuid {
        Some(u) if !u.is_empty() => Some(find_entry_id(db, u)?),
        _ => None,
    };
    let id = match existing {
        Some(id) => {
            if !input.force
                && let Some(expected) = input.expected_modified.as_deref()
            {
                let current_mod = db.entry(id).and_then(|e| {
                    e.times
                        .last_modification
                        .map(|t| t.format("%Y-%m-%dT%H:%M:%SZ").to_string())
                });
                if current_mod.as_deref() != Some(expected) {
                    bail!(
                        "CONFLICT: this entry was updated elsewhere since you opened it; reload or overwrite"
                    );
                }
            }
            let current_parent = db
                .entry(id)
                .map(|e| e.parent().id())
                .ok_or_else(|| anyhow!("entry vanished"))?;
            let mut entry = db.entry_mut(id).ok_or_else(|| anyhow!("entry vanished"))?;
            let mut move_err = None;
            entry.edit_tracking(|t| {
                let stale: Vec<String> = t
                    .fields
                    .keys()
                    .filter(|k| {
                        !STANDARD_FIELDS.contains(&k.as_str())
                            && !POLICY_FIELDS.contains(&k.as_str())
                    })
                    .filter(|k| !keep.contains(k))
                    .cloned()
                    .collect();
                for k in stale {
                    t.fields.remove(&k);
                }
                apply(&mut |k, v| match v {
                    Some(v) => t.set(k, v),
                    None => {
                        t.fields.remove(k);
                    }
                });
                t.tags = input.tags.clone();
                if current_parent != group_id
                    && let Err(e) = t.move_to(group_id)
                {
                    move_err = Some(anyhow!("{e}"));
                }
            });
            if let Some(e) = move_err {
                return Err(e);
            }
            id
        }
        None => {
            let mut group = db
                .group_mut(group_id)
                .ok_or_else(|| anyhow!("group vanished"))?;
            let mut entry = group.add_entry();
            apply(&mut |k, v| {
                if let Some(v) = v {
                    entry.set(k, v)
                }
            });
            entry.tags = input.tags.clone();
            entry.id()
        }
    };
    Ok(id)
}

fn entry_attachments(entry: &EntryRef<'_>) -> std::collections::BTreeMap<String, Vec<u8>> {
    entry
        .attachments_named()
        .map(|(n, a)| (n.to_string(), a.data.get().clone()))
        .collect()
}

/// Merge `other` into `db` (KeePass-style, newest change wins per entry, history kept).
pub fn merge(db: &mut Database, other: &Database) -> Result<usize> {
    // keepass 0.15 drops the older side's current version when the destination wins, skips
    // entries whose current versions match, errors on same-second divergence, and has a
    // `// TODO: attachments` in `merge_entries`. Handle all four around `db.merge(&other)`.
    let mut other = other.clone();
    let mut remote_attachments_win: Vec<(EntryId, std::collections::BTreeMap<String, Vec<u8>>)> =
        Vec::new();

    let ids: Vec<EntryId> = db.iter_all_entries().map(|e| e.id()).collect();
    for id in ids {
        let (Some(mine), Some(theirs)) = (db.entry(id), other.entry(id)) else {
            continue;
        };
        let mine_att = entry_attachments(&mine);
        let theirs_att = entry_attachments(&theirs);
        let same = mine.fields == theirs.fields
            && mine.tags == theirs.tags
            && mine.custom_icon().map(|i| i.data.clone())
                == theirs.custom_icon().map(|i| i.data.clone())
            && mine_att == theirs_att;
        let (m, t) = (mine.times.last_modification, theirs.times.last_modification);
        let mut for_mine: Vec<Entry> = theirs
            .history
            .iter()
            .flat_map(|h| h.get_entries())
            .cloned()
            .collect();
        let mut for_theirs: Vec<Entry> = mine
            .history
            .iter()
            .flat_map(|h| h.get_entries())
            .cloned()
            .collect();
        let mut bump_mine_ts = false;
        if !same {
            if t < m {
                for_mine.push((*theirs).clone());
            } else if m < t {
                for_theirs.push((*mine).clone());
                if mine_att != theirs_att {
                    remote_attachments_win.push((id, theirs_att));
                }
            } else {
                // Same 1-second timestamp with different contents: keep `mine` as current,
                // preserve `theirs` in history, and advance `mine`'s timestamp by 1s so
                // keepass::Database::merge never aborts with EntryModificationTimeNotUpdated.
                for_mine.push((*theirs).clone());
                bump_mine_ts = true;
            }
        }
        if let Some(mut e) = db.entry_mut(id) {
            add_versions(&mut e, for_mine);
            if bump_mine_ts {
                let next = m
                    .unwrap_or_else(keepass::db::Times::now)
                    + chrono::Duration::seconds(1);
                e.times.last_modification = Some(next);
            }
        }
        if let Some(mut e) = other.entry_mut(id) {
            add_versions(&mut e, for_theirs);
        }
    }

    // If both databases created separate Recycle Bins offline, unify entries moved into `other`'s
    // recycle bin into `db`'s recycle bin after merge.
    let other_bin = other.recycle_bin().map(|g| g.id());
    let my_bin = db.recycle_bin().map(|g| g.id());
    let log = db.merge(&other).map_err(|e| anyhow!("merge failed: {e}"))?;

    for (id, atts) in remote_attachments_win {
        if let Some(mut entry) = db.entry_mut(id) {
            let existing_names: Vec<String> = entry
                .as_ref()
                .attachments_named()
                .map(|(n, _)| n.to_string())
                .collect();
            for n in existing_names {
                entry.remove_attachment_by_name(&n);
            }
            for (n, data) in atts {
                entry.add_attachment(n, Value::protected(data));
            }
        }
    }

    if let (Some(ob), Some(mb)) = (other_bin, my_bin)
        && ob != mb
    {
        let moved_ids: Vec<EntryId> = db
            .group(ob)
            .map(|g| g.entries().map(|e| e.id()).collect())
            .unwrap_or_default();
        for eid in moved_ids {
            if let Some(mut e) = db.entry_mut(eid) {
                let _ = e.move_to(mb);
            }
        }
        if let Some(g) = db.group_mut(ob)
            && g.as_ref().entries().next().is_none()
            && g.as_ref().groups().next().is_none()
        {
            g.remove();
        }
    } else if my_bin.is_none()
        && let Some(ob) = other_bin
        && db.group(ob).is_some()
    {
        db.meta.recyclebin_enabled = Some(true);
        db.meta.recyclebin_uuid = Some(ob.uuid());
    }

    Ok(log.events.len())
}

/// Add the versions an entry's history lacks, keeping it ordered newest first like KeePass does.
fn add_versions(entry: &mut Entry, versions: Vec<Entry>) {
    let mut all: Vec<Entry> = entry
        .history
        .iter()
        .flat_map(|h| h.get_entries())
        .cloned()
        .collect();
    for v in versions {
        let dup = all.iter().any(|h| {
            h.times.last_modification == v.times.last_modification
                && h.fields == v.fields
                && h.tags == v.tags
        });
        if !dup {
            all.push(v);
        }
    }
    all.sort_by_key(|v| v.times.last_modification);
    let mut history = History::default();
    for v in all {
        history.add_entry(v);
    }
    entry.history = Some(history);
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

#[cfg(test)]
mod tests {
    use super::*;

    fn edit(db: &mut Database, uuid: &str, password: &str) {
        let mut input = EntryInput {
            uuid: Some(uuid.into()),
            group: "Dev".into(),
            title: "GitHub".into(),
            password: password.into(),
            ..Default::default()
        };
        input.username = "ovi".into();
        save_entry(db, &input).unwrap();
    }

    fn passwords(db: &Database, uuid: &str) -> (String, Vec<String>) {
        let e = find_entry(db, uuid).unwrap();
        let old = entry_history(&e).into_iter().map(|v| v.password).collect();
        (e.get(fields::PASSWORD).unwrap_or("").to_string(), old)
    }

    // Edit timestamps have second resolution; merging needs distinct ones.
    fn tick() {
        std::thread::sleep(std::time::Duration::from_millis(1100));
    }

    #[test]
    fn merge_keeps_the_newest_edit_and_the_other_in_history() {
        let creds = Credentials::password("test-pass");
        let mut a = Database::new();
        let input = EntryInput { group: "Dev".into(), title: "GitHub".into(), password: "one".into(), ..Default::default() };
        let uuid = save_entry(&mut a, &input).unwrap().uuid().to_string();
        let mut b = open_bytes(&save_bytes(&mut a, &creds).unwrap(), &creds).unwrap();

        tick();
        edit(&mut a, &uuid, "two-on-a");
        tick();
        edit(&mut b, &uuid, "three-on-b");

        merge(&mut a, &b).unwrap();
        let (now, old) = passwords(&a, &uuid);
        assert_eq!(now, "three-on-b");
        assert_eq!(old, ["two-on-a", "one"]);

        merge(&mut b, &a).unwrap();
        assert_eq!(passwords(&b, &uuid), passwords(&a, &uuid));
    }

    #[test]
    fn restore_brings_back_a_version_and_keeps_the_current_one() {
        let mut db = Database::new();
        let input = EntryInput { group: "Dev".into(), title: "GitHub".into(), password: "one".into(), ..Default::default() };
        let uuid = save_entry(&mut db, &input).unwrap().uuid().to_string();
        tick();
        edit(&mut db, &uuid, "two");
        let first = entry_history(&find_entry(&db, &uuid).unwrap())[0].modified.clone().unwrap();
        tick();

        restore_version(&mut db, &uuid, Some(&first), None).unwrap();
        let (now, old) = passwords(&db, &uuid);
        assert_eq!(now, "one");
        assert_eq!(old, ["two", "one"]);
    }

    #[test]
    fn restore_preserves_current_policies_and_supports_index() {
        let mut db = Database::new();
        let mut input = EntryInput {
            group: "Dev".into(),
            title: "API".into(),
            password: "v1".into(),
            policy: Policy {
                cmds: None,
                hosts: None,
                reveal: true,
            },
            ..Default::default()
        };
        let uuid = save_entry(&mut db, &input).unwrap().uuid().to_string();
        tick();
        input.uuid = Some(uuid.clone());
        input.password = "v2".into();
        input.policy = Policy {
            cmds: Some(vec!["gh".into()]),
            hosts: Some(vec!["api.github.com".into()]),
            reveal: false,
        };
        save_entry(&mut db, &input).unwrap();

        restore_version(&mut db, &uuid, None, Some(0)).unwrap();
        let e = find_entry(&db, &uuid).unwrap();
        assert_eq!(e.get(fields::PASSWORD), Some("v1"));
        assert!(!policy_flag(&e, POLICY_REVEAL));
        assert_eq!(policy_list(&e, POLICY_CMDS), Some(vec!["gh".to_string()]));
        assert_eq!(
            policy_list(&e, POLICY_HOSTS),
            Some(vec!["api.github.com".to_string()])
        );
    }

    #[test]
    fn merge_propagates_deletions_attachments_and_same_second_edits() {
        let creds = Credentials::password("test-pass");
        let mut a = Database::new();
        let input = EntryInput {
            group: "Dev".into(),
            title: "GitHub".into(),
            password: "one".into(),
            ..Default::default()
        };
        let uuid = save_entry(&mut a, &input).unwrap().uuid().to_string();
        let del_id = save_entry(
            &mut a,
            &EntryInput {
                group: "Dev".into(),
                title: "DeleteMe".into(),
                password: "gone".into(),
                ..Default::default()
            },
        )
        .unwrap()
        .uuid()
        .to_string();
        let mut b = open_bytes(&save_bytes(&mut a, &creds).unwrap(), &creds).unwrap();

        // Same-second concurrent edits must merge cleanly without EntryModificationTimeNotUpdated.
        edit(&mut a, &uuid, "same-sec-a");
        edit(&mut b, &uuid, "same-sec-b");
        // Attachment added on B and entry deleted on B.
        add_attachment(&mut b, &uuid, "id.pub", b"ssh-ed25519 AAAA".to_vec()).unwrap();
        remove(&mut b, &del_id).unwrap();

        merge(&mut a, &b).unwrap();
        let e = find_entry(&a, &uuid).unwrap();
        assert_eq!(
            e.attachment_by_name("id.pub").map(|a| a.data.get().clone()),
            Some(b"ssh-ed25519 AAAA".to_vec())
        );
        assert!(find_entry(&a, &del_id).is_err(), "deleted entry resurrected after merge");
    }

    #[test]
    fn set_icon_does_not_pollute_history() {
        let mut db = Database::new();
        let input = EntryInput {
            group: "Dev".into(),
            title: "GitHub".into(),
            password: "one".into(),
            ..Default::default()
        };
        let uuid = save_entry(&mut db, &input).unwrap().uuid().to_string();
        set_icon(&mut db, &uuid, Some(vec![0x89, b'P', b'N', b'G'])).unwrap();
        let e = find_entry(&db, &uuid).unwrap();
        assert!(entry_history(&e).is_empty());
        assert!(e.custom_icon().is_some());
    }

    #[test]
    fn purge_from_trash_records_tombstone_and_survives_merge() {
        let creds = Credentials::password("tombstone-pass");
        let mut a = new_database("a");
        let id = save_entry(
            &mut a,
            &EntryInput {
                group: "Dev".into(),
                title: "PurgeMe".into(),
                password: "secret".into(),
                ..Default::default()
            },
        )
        .unwrap()
        .uuid()
        .to_string();
        let mut b = open_bytes(&save_bytes(&mut a, &creds).unwrap(), &creds).unwrap();

        remove(&mut a, &id).unwrap();
        purge_from_trash(&mut a, &id).unwrap();
        assert!(list_trash(&a).is_empty());

        merge(&mut b, &a).unwrap();
        assert!(find_entry(&b, &id).is_err(), "purged entry resurrected on merge");
        assert!(list_trash(&b).is_empty(), "purged entry reappeared in trash on merge");
    }
}
