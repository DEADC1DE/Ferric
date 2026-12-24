//! The server list in a SQLite file (`ferric.db`): the rows the Server manager edits, their order,
//! network names and start flags, and the server passwords.
//!
//! A master password is optional. Without one the passwords are stored as they are. With one, a
//! key is derived from it (Argon2id with a random salt) and each password is stored encrypted
//! (AES-256-GCM with a random nonce); optional login unlock stores a wrapped copy of the key. A known value
//! encrypted with the key tells a wrong master password from a right one.
//!
//! A `connectd.mrc` found next to the database is imported once and then deleted, together with
//! the old order file, so the passwords do not stay on disk in plain text.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use rusqlite::{params, Connection, OptionalExtension};
use zeroize::Zeroizing;

use crate::config_loader::{
    blow_key_map, current_date_str, list_blow_ini_entries, load_server_meta, server_meta_key, BlowEntry,
    ConfigServerEntry, ServerMeta,
};
use crate::server_list::{check_row, rows_from_text, ServerRow};

#[cfg(target_os = "linux")]
mod keyring;

#[cfg(windows)]
const LOGIN_KEY: &str = "windows_key";
#[cfg(target_os = "linux")]
const LOGIN_KEY: &str = "linux_key";

const CHECK_TEXT: &[u8] = b"ferric master password check";
const NONCE_LEN: usize = 12;

/// Why a store call failed. `Locked` asks the caller for the master password.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StoreError {
    Locked,
    WrongPassword,
    Other(String),
}

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StoreError::Locked => f.write_str("LOCKED: the server list is protected by a master password"),
            StoreError::WrongPassword => f.write_str("Wrong master password."),
            StoreError::Other(e) => f.write_str(e),
        }
    }
}

impl From<rusqlite::Error> for StoreError {
    fn from(e: rusqlite::Error) -> Self {
        StoreError::Other(format!("server database: {e}"))
    }
}

type R<T> = Result<T, StoreError>;

pub struct ServerStore {
    conn: Connection,
    key: Option<Zeroizing<[u8; 32]>>,
}

impl ServerStore {
    /// Opens or creates the database.
    pub fn open(path: &Path) -> R<Self> {
        crate::private_files::private_db(path);
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA secure_delete = ON;
             CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value BLOB NOT NULL);
             CREATE TABLE IF NOT EXISTS servers (
                position INTEGER NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL,
                use_tls INTEGER NOT NULL, password BLOB, nick TEXT NOT NULL, altnick TEXT NOT NULL,
                username TEXT NOT NULL, realname TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
                enabled INTEGER NOT NULL DEFAULT 1);
             CREATE TABLE IF NOT EXISTS fish_keys (
                section TEXT PRIMARY KEY COLLATE NOCASE, key BLOB NOT NULL, date TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS ui_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
        )?;
        let mut store = ServerStore { conn, key: None };
        // 0: written by a version that left deleted passwords in the file, or the last scrub failed.
        if store.conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? == 0 {
            store.scrub();
        }
        #[cfg(any(windows, target_os = "linux"))]
        if let (Some(blob), Some(check)) = (store.meta(LOGIN_KEY)?, store.meta("check")?) {
            // Another profile, a stale key or damaged data must leave manual unlock available.
            #[cfg(windows)]
            let raw = dpapi(&blob, false);
            #[cfg(target_os = "linux")]
            let raw = keyring::unwrap_key(&blob);
            if let Some(raw) = raw.filter(|v| v.len() == 32) {
                let mut key = Zeroizing::new([0; 32]);
                key.copy_from_slice(&raw);
                if decrypt(&key, &check).as_deref() == Ok(CHECK_TEXT) {
                    store.key = Some(key);
                }
            }
        }
        Ok(store)
    }

    /// Rebuilds the file, so no deleted or replaced password stays readable in its unused parts.
    /// `secure_delete` only covers what is deleted while it is on. The data is already saved, so a
    /// failure is not reported; `user_version` stays 0 and the next `open` retries.
    fn scrub(&self) {
        let _ = self.conn.execute_batch("VACUUM; PRAGMA user_version = 1;");
    }

    fn meta(&self, key: &str) -> R<Option<Vec<u8>>> {
        Ok(self.conn.query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0)).optional()?)
    }

    fn set_meta(&self, key: &str, value: &[u8]) -> R<()> {
        self.conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?1, ?2)", params![key, value])?;
        Ok(())
    }

    /// The interface settings and the address book, one row per setting. They are stored as they
    /// are, so they are there before the master password is given. No password belongs here.
    pub fn ui_state(&self) -> R<BTreeMap<String, String>> {
        let mut rows = self.conn.prepare("SELECT key, value FROM ui_state")?;
        let pairs = rows.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(pairs.collect::<Result<_, _>>()?)
    }

    /// Stores changed settings and drops removed ones, all or nothing.
    pub fn save_ui_state(&mut self, set: &BTreeMap<String, String>, remove: &[String]) -> R<()> {
        let tx = self.conn.transaction()?;
        for key in remove {
            tx.execute("DELETE FROM ui_state WHERE key = ?1", [key])?;
        }
        for (key, value) in set {
            tx.execute("INSERT OR REPLACE INTO ui_state (key, value) VALUES (?1, ?2)", params![key, value])?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Keeps a copy of a small text file of the Scripts folder, so that it travels with the
    /// database. A file that is there wins and updates the copy; a missing one is written back.
    pub fn keep_file(&self, path: &Path) -> R<()> {
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else { return Ok(()) };
        let key = format!("file:{name}");
        match std::fs::read(path) {
            Ok(bytes) => self.set_meta(&key, &bytes)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if let Some(bytes) = self.meta(&key)? {
                    // Writing it back can fail on a read-only folder; the next start tries again.
                    let _ = std::fs::write(path, bytes);
                }
            }
            Err(_) => {}
        }
        Ok(())
    }

    /// True when a master password is set.
    pub fn has_master(&self) -> R<bool> {
        Ok(self.meta("check")?.is_some())
    }

    /// True when a master password is set and not yet given.
    pub fn is_locked(&self) -> R<bool> {
        Ok(self.key.is_none() && self.has_master()?)
    }

    /// The change counter; a save with an older one is refused.
    pub fn revision(&self) -> R<u64> {
        Ok(self.meta("revision")?.and_then(|v| v.try_into().ok()).map(u64::from_le_bytes).unwrap_or(0))
    }

    fn bump(&self) -> R<u64> {
        let next = self.revision()? + 1;
        self.set_meta("revision", &next.to_le_bytes())?;
        Ok(next)
    }

    /// Gives the master password. A wrong one changes nothing.
    pub fn unlock(&mut self, master: &str) -> R<()> {
        let (Some(salt), Some(check)) = (self.meta("salt")?, self.meta("check")?) else {
            return Ok(());
        };
        let key = derive_key(master, &salt)?;
        match decrypt(&key, &check) {
            Ok(plain) if plain == CHECK_TEXT => {
                self.key = Some(key);
                Ok(())
            }
            _ => Err(StoreError::WrongPassword),
        }
    }

    pub fn remembered(&self) -> R<bool> {
        #[cfg(any(windows, target_os = "linux"))]
        return Ok(self.meta(LOGIN_KEY)?.is_some());
        #[cfg(not(any(windows, target_os = "linux")))]
        Ok(false)
    }

    pub fn forget_unlock(&self) -> R<()> {
        #[cfg(any(windows, target_os = "linux"))]
        self.conn.execute("DELETE FROM meta WHERE key = ?1", [LOGIN_KEY])?;
        Ok(())
    }

    pub fn unlock_for_login(&mut self, master: &str, remember: bool) -> R<()> {
        self.unlock(master)?;
        #[cfg(any(windows, target_os = "linux"))]
        if remember {
            let key = self.key.as_ref().ok_or(StoreError::Locked)?;
            #[cfg(windows)]
            let wrapped = dpapi(&key[..], true);
            #[cfg(target_os = "linux")]
            let wrapped = keyring::wrap_key(key);
            if !wrapped.is_some_and(|blob| self.set_meta(LOGIN_KEY, &blob).is_ok()) {
                self.key = None;
                return Err(StoreError::Other("REMEMBER_FAILED".into()));
            }
        } else {
            self.forget_unlock()?;
        }
        #[cfg(not(any(windows, target_os = "linux")))]
        let _ = remember;
        Ok(())
    }

    /// Sets, changes or removes the master password. `current` is needed when one is set;
    /// `new` of `None` removes it and stores the passwords as they are.
    pub fn set_master(&mut self, current: Option<&str>, new: Option<&str>) -> R<()> {
        if self.has_master()? {
            self.unlock(current.unwrap_or(""))?;
        }
        let new = new.filter(|p| !p.is_empty());
        let rows = self.rows()?;
        let fish = self.fish_entries()?;
        let tx_key = match new {
            Some(master) => {
                let mut salt = [0u8; 16];
                getrandom::fill(&mut salt).map_err(|e| StoreError::Other(format!("random: {e}")))?;
                let key = derive_key(master, &salt)?;
                Some((salt, key))
            }
            None => None,
        };
        let old_key = self.key.clone();
        self.conn.execute_batch("BEGIN")?;
        let result = (|| {
            self.conn.execute("DELETE FROM meta WHERE key IN ('salt', 'check', 'windows_key', 'linux_key')", [])?;
            if let Some((salt, key)) = &tx_key {
                self.set_meta("salt", salt)?;
                self.set_meta("check", &encrypt(key, CHECK_TEXT)?)?;
            }
            self.key = tx_key.as_ref().map(|(_, k)| k.clone());
            for (i, row) in rows.iter().enumerate() {
                let stored = self.seal(row.password.as_deref())?;
                self.conn.execute("UPDATE servers SET password = ?1 WHERE position = ?2", params![stored, i as i64])?;
            }
            for e in &fish {
                let stored = self.seal(Some(&e.key))?;
                self.conn.execute("UPDATE fish_keys SET key = ?1 WHERE section = ?2", params![stored, e.section])?;
            }
            self.bump()?;
            self.conn.execute_batch("PRAGMA user_version = 0")?;
            Ok(())
        })();
        if result.is_err() {
            // The rollback restores the old salt, check and ciphertexts: the old key goes with them.
            self.key = old_key;
        }
        self.conn.execute_batch(if result.is_ok() { "COMMIT" } else { "ROLLBACK" })?;
        if result.is_ok() {
            self.scrub();
        }
        result
    }

    /// For a forgotten master password: removes it, every stored server password and every FiSH
    /// key, which cannot be read without it. The servers stay.
    pub fn forget_master(&mut self) -> R<()> {
        self.conn.execute_batch(
            "BEGIN; DELETE FROM meta WHERE key IN ('salt', 'check', 'windows_key', 'linux_key'); UPDATE servers SET password = NULL;
             DELETE FROM fish_keys; PRAGMA user_version = 0; COMMIT;",
        )?;
        self.key = None;
        self.bump()?;
        self.scrub();
        Ok(())
    }

    /// A password as stored: encrypted with the key, or as it is without a master password.
    fn seal(&self, password: Option<&str>) -> R<Option<Vec<u8>>> {
        let Some(p) = password.filter(|p| !p.is_empty()) else { return Ok(None) };
        match (&self.key, self.has_master()?) {
            (Some(key), _) => Ok(Some(encrypt(key, p.as_bytes())?)),
            (None, true) => Err(StoreError::Locked),
            (None, false) => Ok(Some(p.as_bytes().to_vec())),
        }
    }

    fn open_secret(&self, stored: Option<Vec<u8>>) -> R<Option<String>> {
        let Some(bytes) = stored else { return Ok(None) };
        let plain = match &self.key {
            Some(key) => decrypt(key, &bytes).map_err(|_| StoreError::WrongPassword)?,
            None if self.has_master()? => return Err(StoreError::Locked),
            None => bytes,
        };
        Ok(Some(String::from_utf8_lossy(&plain).into_owned()))
    }

    /// The server rows in start order, with their passwords.
    pub fn rows(&self) -> R<Vec<ServerRow>> {
        if self.is_locked()? {
            return Err(StoreError::Locked);
        }
        let mut stmt = self.conn.prepare(
            "SELECT host, port, use_tls, password, nick, altnick, username, realname FROM servers ORDER BY position",
        )?;
        let raw = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, u16>(1)?,
                    r.get::<_, bool>(2)?,
                    r.get::<_, Option<Vec<u8>>>(3)?,
                    [r.get::<_, String>(4)?, r.get(5)?, r.get(6)?, r.get(7)?],
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        raw.into_iter()
            .map(|(host, port, use_tls, password, [nick, altnick, username, realname])| {
                Ok(ServerRow { host, port, use_tls, password: self.open_secret(password)?, nick, altnick, username, realname })
            })
            .collect()
    }

    /// Order, network names and start flags, in start order.
    pub fn order(&self) -> R<Vec<ServerMeta>> {
        let mut stmt = self.conn.prepare("SELECT host, port, username, name, enabled FROM servers ORDER BY position")?;
        let rows = stmt
            .query_map([], |r| Ok(ServerMeta { host: r.get(0)?, port: r.get(1)?, ident: r.get(2)?, name: r.get(3)?, enabled: r.get(4)? }))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Replaces the rows; names and start flags stay with the server they belong to. Refused when
    /// `expected` is not the current revision. Returns the new revision.
    pub fn save_rows(&mut self, rows: &[ServerRow], expected: Option<u64>) -> R<u64> {
        let current = self.revision()?;
        if expected.is_some_and(|e| e != current) {
            return Err(StoreError::Other("The server list changed since it was read; reload it before saving.".into()));
        }
        for row in rows {
            check_row(row).map_err(StoreError::Other)?;
        }
        let mut kept: HashMap<String, VecDeque<ServerMeta>> = HashMap::new();
        for m in self.order()? {
            kept.entry(server_meta_key(&m.host, m.port, &m.ident)).or_default().push_back(m);
        }
        let sealed = rows.iter().map(|r| self.seal(r.password.as_deref())).collect::<R<Vec<_>>>()?;
        self.conn.execute_batch("BEGIN")?;
        let result = (|| {
            self.conn.execute("DELETE FROM servers", [])?;
            for (i, (row, password)) in rows.iter().zip(sealed).enumerate() {
                let meta = kept
                    .get_mut(&server_meta_key(&row.host, row.port, &row.username))
                    .and_then(VecDeque::pop_front);
                self.conn.execute(
                    "INSERT INTO servers (position, host, port, use_tls, password, nick, altnick, username, realname, name, enabled)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![
                        i as i64, row.host, row.port, row.use_tls, password, row.nick, row.altnick, row.username,
                        row.realname, meta.as_ref().map_or("", |m| m.name.as_str()), meta.as_ref().is_none_or(|m| m.enabled)
                    ],
                )?;
            }
            self.bump()
        })();
        self.conn.execute_batch(if result.is_ok() { "COMMIT" } else { "ROLLBACK" })?;
        result
    }

    /// Sets order, names and start flags. Entries are matched by host, port and ident; servers
    /// not named keep their place after the named ones.
    pub fn save_order(&mut self, entries: &[ServerMeta]) -> R<u64> {
        let current = self.order()?;
        let mut buckets: HashMap<String, VecDeque<usize>> = HashMap::new();
        for (i, e) in entries.iter().enumerate() {
            buckets.entry(server_meta_key(&e.host, e.port, &e.ident)).or_default().push_back(i);
        }
        let mut assigned: Vec<Option<usize>> = Vec::with_capacity(current.len());
        let mut ranked: Vec<(usize, usize)> = Vec::with_capacity(current.len());
        for (i, m) in current.iter().enumerate() {
            let matched = buckets
                .get_mut(&server_meta_key(&m.host, m.port, &m.ident))
                .and_then(VecDeque::pop_front);
            assigned.push(matched);
            ranked.push((matched.unwrap_or(entries.len() + i), i));
        }
        ranked.sort();
        self.conn.execute_batch("BEGIN")?;
        let result = (|| {
            self.conn.execute("UPDATE servers SET position = position + 1000000", [])?;
            for (new_pos, (_, old_pos)) in ranked.iter().enumerate() {
                let m = &current[*old_pos];
                let wanted = assigned[*old_pos].map(|idx| &entries[idx]);
                let (name, enabled) = wanted.map_or((m.name.as_str(), m.enabled), |e| (e.name.trim(), e.enabled));
                self.conn.execute(
                    "UPDATE servers SET position = ?1, name = ?2, enabled = ?3 WHERE position = ?4",
                    params![new_pos as i64, name, enabled, (*old_pos + 1_000_000) as i64],
                )?;
            }
            let rev = self.bump()?;
            Ok(rev)
        })();
        self.conn.execute_batch(if result.is_ok() { "COMMIT" } else { "ROLLBACK" })?;
        result
    }

    /// The servers to connect, in start order, with network ids, names and start flags.
    pub fn entries(&self) -> R<Vec<ConfigServerEntry>> {
        let mut entries = crate::config_loader::entries_from_rows(self.rows()?);
        crate::config_loader::apply_server_meta(&mut entries, &self.order()?);
        Ok(entries)
    }

    /// Imports `connectd.mrc` and the old order file next to it, then deletes both. Servers that
    /// are in the database already are skipped. Returns the number of servers added; 0 without a file.
    pub fn import_connectd(&mut self, connectd: &Path) -> R<usize> {
        let Ok(bytes) = fs::read(connectd) else { return Ok(0) };
        if self.is_locked()? {
            return Err(StoreError::Locked);
        }
        let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
        let text = crate::text::decode_lossy(bytes);
        let order_file = order_file_of(connectd);
        let meta = load_server_meta(&order_file);
        let mut rows = self.rows()?;
        let before = rows.len();
        let key_of = |r: &ServerRow| server_meta_key(&r.host, r.port, &r.username);
        for row in rows_from_text(&text) {
            if check_row(&row).is_err() {
                continue;
            }
            // A server that is stored already takes the line's values, password included.
            match rows.iter().position(|x| key_of(x) == key_of(&row)) {
                Some(i) => rows[i] = row,
                None => rows.push(row),
            }
        }
        let added = rows.len() - before;
        let revision = self.revision()?;
        self.save_rows(&rows, Some(revision))?;
        let mut order = self.order()?;
        for m in &mut order {
            if let Some(old) = meta.iter().find(|o| server_meta_key(&o.host, o.port, &o.ident) == server_meta_key(&m.host, m.port, &m.ident)) {
                m.name = old.name.clone();
                m.enabled = old.enabled;
            }
        }
        let rank = |m: &ServerMeta| {
            meta.iter().position(|o| server_meta_key(&o.host, o.port, &o.ident) == server_meta_key(&m.host, m.port, &m.ident)).unwrap_or(usize::MAX)
        };
        order.sort_by_key(rank);
        self.save_order(&order)?;
        // Only when every row is in the database are the plain-text files removed.
        let stored = self.rows()?;
        // A line that could not be stored, or is not stored as written, keeps the file.
        if rows_from_text(&text).iter().all(|r| stored.contains(r)) {
            fs::remove_file(connectd).map_err(|e| StoreError::Other(format!("cannot remove {}: {e}", connectd.display())))?;
            let _ = fs::remove_file(&order_file);
        }
        Ok(added)
    }
}

/// What a blow.ini import found, or did. `added`, `same` and `different` count the file's keys
/// against the stored ones; `cbc` and `ecb` count the file's keys by mode.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
pub struct FishImport {
    pub path: String,
    pub total: usize,
    pub added: usize,
    pub same: usize,
    pub different: usize,
    pub cbc: usize,
    pub ecb: usize,
    /// Keys that could not be decrypted (a blow.ini with its own password); they are not stored.
    pub unreadable: usize,
    /// True when the file was deleted after the import.
    pub removed: bool,
}

/// A key read from blow.ini that decrypted to usable text. A failed decryption leaves the `+OK`
/// value or gives control characters.
fn readable_key(key: &str) -> bool {
    !key.is_empty() && !key.starts_with("+OK ") && !key.chars().any(char::is_control)
}

/// True when the blow.ini sets its own password for the keys, which Ferric cannot read.
fn has_own_ini_password(path: &Path) -> bool {
    fs::read(path).is_ok_and(|b| String::from_utf8_lossy(&b).to_ascii_lowercase().contains("ini_password"))
}

impl ServerStore {
    /// The FiSH keys, decrypted, in section order. A CBC key keeps its `cbc:` prefix.
    pub fn fish_entries(&self) -> R<Vec<BlowEntry>> {
        if self.is_locked()? {
            return Err(StoreError::Locked);
        }
        let mut stmt = self.conn.prepare("SELECT section, key, date FROM fish_keys ORDER BY section COLLATE NOCASE")?;
        let raw = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?, r.get::<_, String>(2)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        raw.into_iter()
            .map(|(section, key, date)| {
                let target = section.split_once(':').map_or(section.as_str(), |(_, t)| t).to_string();
                Ok(BlowEntry { target, key: self.open_secret(Some(key))?.unwrap_or_default(), section, date })
            })
            .collect()
    }

    /// The keys for the connections, as `parse_blow_ini` gives them.
    pub fn fish_key_map(&self) -> R<HashMap<String, String>> {
        Ok(blow_key_map(self.fish_entries()?.into_iter().map(|e| (e.section, e.key))))
    }

    /// Stores or replaces one key; `section` is "network:target" or a bare target.
    pub fn set_fish_key(&mut self, section: &str, key: &str) -> R<()> {
        let section = section.trim();
        if section.is_empty() || key.is_empty() {
            return Err(StoreError::Other("A FiSH key needs a target and a key.".into()));
        }
        let sealed = self.seal(Some(key))?;
        self.conn.execute(
            "INSERT OR REPLACE INTO fish_keys (section, key, date) VALUES (?1, ?2, ?3)",
            params![section, sealed, current_date_str()],
        )?;
        Ok(())
    }

    /// Removes one key. False when there was none.
    pub fn delete_fish_key(&mut self, section: &str) -> R<bool> {
        Ok(self.conn.execute("DELETE FROM fish_keys WHERE section = ?1", [section.trim()])? > 0)
    }

    /// Reads a blow.ini and counts its keys against the stored ones. With `apply` the new keys
    /// are stored, and with `overwrite` also the ones that differ. With `remove`, the file is
    /// deleted afterwards when every key of it is stored with the same value.
    pub fn import_blow_ini(&mut self, path: &Path, apply: bool, overwrite: bool, remove: bool) -> R<FishImport> {
        let file = list_blow_ini_entries(path).map_err(StoreError::Other)?;
        let stored: HashMap<String, String> =
            self.fish_entries()?.into_iter().map(|e| (e.section.to_lowercase(), e.key)).collect();
        let mut report = FishImport { path: path.display().to_string(), total: file.len(), ..Default::default() };
        let own_password = has_own_ini_password(path);
        for e in &file {
            if own_password || !readable_key(&e.key) {
                report.unreadable += 1;
                continue;
            }
            if e.key.starts_with("cbc:") {
                report.cbc += 1;
            } else {
                report.ecb += 1;
            }
            let (store, count) = match stored.get(&e.section.to_lowercase()) {
                None => (true, &mut report.added),
                Some(k) if *k == e.key => (false, &mut report.same),
                Some(_) => (overwrite, &mut report.different),
            };
            *count += 1;
            if apply && store {
                self.set_fish_key(&e.section, &e.key)?;
                if !e.date.is_empty() {
                    self.conn.execute("UPDATE fish_keys SET date = ?1 WHERE section = ?2", params![e.date, e.section])?;
                }
            }
        }
        // The file goes only when it had keys, all of them were read, and all are stored as in the file.
        if apply && remove && !file.is_empty() && report.unreadable == 0 {
            let now: HashMap<String, String> =
                self.fish_entries()?.into_iter().map(|e| (e.section.to_lowercase(), e.key)).collect();
            if file.iter().all(|e| now.get(&e.section.to_lowercase()) == Some(&e.key)) {
                fs::remove_file(path).map_err(|e| StoreError::Other(format!("cannot remove {}: {e}", path.display())))?;
                report.removed = true;
            }
        }
        Ok(report)
    }
}

/// The old order file next to `connectd.mrc`.
pub fn order_file_of(connectd: &Path) -> PathBuf {
    connectd.with_file_name("ferric-servers.txt")
}

#[cfg(windows)]
fn dpapi(data: &[u8], protect: bool) -> Option<Zeroizing<Vec<u8>>> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN,
    }};
    use zeroize::Zeroize;

    let input = CRYPT_INTEGER_BLOB { cbData: data.len().try_into().ok()?, pbData: data.as_ptr().cast_mut() };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    // SAFETY: DPAPI reads input synchronously. Success gives us cbData bytes owned
    // by the caller. Wipe them before releasing the Windows allocation.
    unsafe {
        let ok = if protect {
            CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        };
        if ok == 0 || output.pbData.is_null() {
            return None;
        }
        let bytes = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let result = Zeroizing::new(bytes.to_vec());
        bytes.zeroize();
        LocalFree(output.pbData.cast());
        Some(result)
    }
}

fn derive_key(master: &str, salt: &[u8]) -> R<Zeroizing<[u8; 32]>> {
    let mut key = Zeroizing::new([0u8; 32]);
    argon2::Argon2::default()
        .hash_password_into(master.as_bytes(), salt, key.as_mut())
        .map_err(|e| StoreError::Other(format!("key derivation: {e}")))?;
    Ok(key)
}

fn encrypt(key: &[u8; 32], plain: &[u8]) -> R<Vec<u8>> {
    let mut nonce = [0u8; NONCE_LEN];
    getrandom::fill(&mut nonce).map_err(|e| StoreError::Other(format!("random: {e}")))?;
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| StoreError::Other(e.to_string()))?;
    let sealed = cipher
        .encrypt(&Nonce::from(nonce), plain)
        .map_err(|_| StoreError::Other("encryption failed".into()))?;
    Ok([nonce.as_slice(), &sealed].concat())
}

fn decrypt(key: &[u8; 32], data: &[u8]) -> Result<Vec<u8>, ()> {
    if data.len() < NONCE_LEN {
        return Err(());
    }
    let (nonce, sealed) = data.split_at(NONCE_LEN);
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| ())?;
    let nonce: [u8; NONCE_LEN] = nonce.try_into().map_err(|_| ())?;
    cipher.decrypt(&Nonce::from(nonce), sealed).map_err(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_copied_database_brings_the_settings_and_the_small_files_along() {
        let old = temp_dir("ui-old");
        let new = temp_dir("ui-new");
        let pins = "host:1\tab12\n";
        fs::write(old.join("ferric-tls-pins.txt"), pins).unwrap();
        {
            let mut s = ServerStore::open(&old.join("ferric.db")).unwrap();
            let set = BTreeMap::from([("ferric-theme".to_string(), "dark".to_string()), ("ferric-gone".to_string(), "1".to_string())]);
            s.save_ui_state(&set, &[]).unwrap();
            s.save_ui_state(&BTreeMap::new(), &["ferric-gone".to_string()]).unwrap();
            s.keep_file(&old.join("ferric-tls-pins.txt")).unwrap();
        }
        fs::copy(old.join("ferric.db"), new.join("ferric.db")).unwrap();
        let s = ServerStore::open(&new.join("ferric.db")).unwrap();
        assert_eq!(s.ui_state().unwrap(), BTreeMap::from([("ferric-theme".to_string(), "dark".to_string())]));
        s.keep_file(&new.join("ferric-tls-pins.txt")).unwrap();
        assert_eq!(fs::read_to_string(new.join("ferric-tls-pins.txt")).unwrap(), pins);
        // A file that is there wins over the copy, so deleting a line in it stays deleted.
        fs::write(new.join("ferric-tls-pins.txt"), "").unwrap();
        s.keep_file(&new.join("ferric-tls-pins.txt")).unwrap();
        fs::remove_file(new.join("ferric-tls-pins.txt")).unwrap();
        s.keep_file(&new.join("ferric-tls-pins.txt")).unwrap();
        assert_eq!(fs::read_to_string(new.join("ferric-tls-pins.txt")).unwrap(), "");
    }

    fn row(host: &str, password: Option<&str>) -> ServerRow {
        ServerRow {
            host: host.into(),
            port: 6697,
            use_tls: true,
            password: password.map(str::to_string),
            nick: "Nick".into(),
            altnick: "Nick_".into(),
            username: "ident".into(),
            realname: "Real Name".into(),
        }
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ferric-store-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn raw_passwords(path: &Path) -> Vec<Option<Vec<u8>>> {
        let c = Connection::open(path).unwrap();
        let mut s = c.prepare("SELECT password FROM servers ORDER BY position").unwrap();
        s.query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap()
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[cfg_attr(target_os = "linux", ignore = "requires an isolated unlocked Secret Service keyring")]
    #[test]
    fn desktop_login_unlock() {
        let dir = temp_dir("login-unlock");
        let db = dir.join("ferric.db");
        let open = || ServerStore::open(&db).unwrap();
        let mut s = open();
        s.set_master(None, Some("test-master")).unwrap();
        s.save_rows(&[row("a.example.invalid", Some("test-secret"))], None).unwrap();
        drop(s);
        let mut s = open();
        assert!(s.is_locked().unwrap());
        assert_eq!(s.unlock_for_login("bad", true), Err(StoreError::WrongPassword));
        assert!(!s.remembered().unwrap());
        s.unlock_for_login("test-master", true).unwrap();
        let blob = s.meta(LOGIN_KEY).unwrap().unwrap();
        assert_ne!(blob.as_slice(), &s.key.as_ref().unwrap()[..]);
        drop(s);
        let mut s = open();
        assert_eq!(s.rows().unwrap()[0].password.as_deref(), Some("test-secret"));
        s.forget_unlock().unwrap();
        assert!(open().is_locked().unwrap());
        s.set_meta(LOGIN_KEY, b"broken").unwrap();
        assert!(open().is_locked().unwrap());
        s.unlock_for_login("test-master", true).unwrap();
        let other = if cfg!(windows) { "linux_key" } else { "windows_key" };
        s.set_meta(other, b"other platform").unwrap();
        s.set_master(Some("test-master"), Some("new-master")).unwrap();
        assert!(s.meta(other).unwrap().is_none());
        assert!(!s.remembered().unwrap());
        s.set_meta(LOGIN_KEY, &blob).unwrap();
        assert!(open().is_locked().unwrap());
        s.forget_master().unwrap();
        assert!(!s.remembered().unwrap());
        drop(s);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn plain_then_master_then_removed() {
        let dir = temp_dir("master");
        let db = dir.join("ferric.db");
        let mut s = ServerStore::open(&db).unwrap();
        s.save_rows(&[row("a.example.invalid", Some("secret")), row("b.example.invalid", None)], Some(0)).unwrap();
        assert_eq!(raw_passwords(&db)[0].as_deref(), Some(b"secret".as_slice()));

        s.set_master(None, Some("m4ster")).unwrap();
        let raw = raw_passwords(&db);
        assert!(raw[0].as_ref().is_some_and(|p| !p.windows(6).any(|w| w == b"secret")));
        assert_eq!(raw[1], None);

        let mut again = ServerStore::open(&db).unwrap();
        assert!(again.is_locked().unwrap());
        assert_eq!(again.rows(), Err(StoreError::Locked));
        assert_eq!(again.unlock("wrong"), Err(StoreError::WrongPassword));
        again.unlock("m4ster").unwrap();
        assert_eq!(again.rows().unwrap()[0].password.as_deref(), Some("secret"));
        assert_eq!(again.set_master(Some("bad"), None), Err(StoreError::WrongPassword));

        let mut forgot = ServerStore::open(&db).unwrap();
        forgot.forget_master().unwrap();
        assert!(!forgot.has_master().unwrap());
        assert_eq!(forgot.rows().unwrap()[0].password, None);
        assert_eq!(forgot.rows().unwrap()[0].host, "a.example.invalid");
        forgot.save_rows(&[row("a.example.invalid", Some("secret")), row("b.example.invalid", None)], None).unwrap();
        forgot.set_master(None, Some("m4ster")).unwrap();
        again = ServerStore::open(&db).unwrap();
        again.unlock("m4ster").unwrap();

        again.set_master(Some("m4ster"), None).unwrap();
        assert!(!ServerStore::open(&db).unwrap().is_locked().unwrap());
        assert_eq!(raw_passwords(&db)[0].as_deref(), Some(b"secret".as_slice()));
    }

    /// How many of `secrets` can be read in the database file or a file SQLite keeps next to it.
    fn readable(db: &Path, secrets: &[String]) -> usize {
        let mut bytes = fs::read(db).unwrap();
        for side in ["-journal", "-wal"] {
            bytes.extend(fs::read(format!("{}{side}", db.display())).unwrap_or_default());
        }
        secrets.iter().filter(|s| bytes.windows(s.len()).any(|w| w == s.as_bytes())).count()
    }

    #[test]
    fn a_master_password_leaves_no_plain_text_in_the_file() {
        let dir = temp_dir("scrub");
        let db = dir.join("ferric.db");
        let passwords: Vec<String> = (0..17).map(|i| format!("server-password-{i:02}")).collect();
        let keys: Vec<String> = (0..17).map(|i| format!("cbc:channel-key-{i:02}")).collect();
        let secrets = [passwords.clone(), keys.clone()].concat();
        let rows: Vec<_> = (0..17).map(|i| row(&format!("s{i}.example.net"), Some(&passwords[i]))).collect();
        let mut s = ServerStore::open(&db).unwrap();
        s.save_rows(&rows, None).unwrap();
        for (i, key) in keys.iter().enumerate() {
            s.set_fish_key(&format!("net{i}:#room"), key).unwrap();
        }
        assert_eq!(readable(&db, &secrets), 34);
        s.set_master(None, Some("m4ster")).unwrap();
        assert_eq!(readable(&db, &secrets), 0);
        assert_eq!(s.rows().unwrap(), rows);

        // Removed and set again, and forgotten afterwards.
        s.set_master(Some("m4ster"), None).unwrap();
        assert_eq!(readable(&db, &secrets), 34);
        s.set_master(None, Some("m4ster")).unwrap();
        assert_eq!(readable(&db, &secrets), 0);
        s.forget_master().unwrap();
        assert_eq!(readable(&db, &secrets), 0);

        // Without a master password a deleted key is overwritten at once.
        s.set_fish_key("net:#room", &keys[0]).unwrap();
        assert_eq!(readable(&db, &secrets), 1);
        s.delete_fish_key("net:#room").unwrap();
        assert_eq!(readable(&db, &secrets), 0);
        drop(s);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn plain_text_left_by_an_older_version_goes_at_the_next_start() {
        let dir = temp_dir("scrub-old");
        let db = dir.join("ferric.db");
        let secrets = ["left-by-an-older-version".to_string()];
        let s = ServerStore::open(&db).unwrap();
        let old = Connection::open(&db).unwrap();
        old.execute("INSERT INTO fish_keys VALUES ('net:#room', ?1, '')", [secrets[0].as_bytes()]).unwrap();
        old.execute_batch("PRAGMA secure_delete = OFF; DELETE FROM fish_keys; PRAGMA user_version = 0;").unwrap();
        assert_eq!(readable(&db, &secrets), 1);

        // Another reader has the file: the scrub fails, which is not an error, and is tried again.
        s.conn.busy_timeout(std::time::Duration::ZERO).unwrap();
        old.execute_batch("BEGIN; SELECT * FROM meta;").unwrap();
        s.scrub();
        assert_eq!(readable(&db, &secrets), 1);
        drop(old);
        drop(s);
        drop(ServerStore::open(&db).unwrap());
        assert_eq!(readable(&db, &secrets), 0);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn order_names_and_stale_saves() {
        let dir = temp_dir("order");
        let mut s = ServerStore::open(&dir.join("ferric.db")).unwrap();
        let rev = s.save_rows(&[row("a.example.invalid", None), row("b.example.invalid", None)], None).unwrap();
        let mut order = s.order().unwrap();
        order.reverse();
        order[0].name = "Bee".into();
        order[1].enabled = false;
        s.save_order(&order).unwrap();
        let entries = s.entries().unwrap();
        assert_eq!(entries.iter().map(|e| (e.host.as_str(), e.label.as_str(), e.enabled)).collect::<Vec<_>>(),
            [("b.example.invalid", "Bee", true), ("a.example.invalid", "", false)]);
        assert!(s.save_rows(&[], Some(rev)).is_err(), "revision moved on");
        let rows = s.rows().unwrap();
        s.save_rows(&rows, Some(s.revision().unwrap())).unwrap();
        assert_eq!(s.order().unwrap()[0].name, "Bee");
    }

    #[test]
    fn duplicate_host_port_ident_keeps_individual_names_and_flags() {
        let dir = temp_dir("dup_znc");
        let mut s = ServerStore::open(&dir.join("ferric.db")).unwrap();
        let mut first = row("127.0.0.1", Some("user/one:pw"));
        first.port = 5000;
        let mut second = row("127.0.0.1", Some("user/two:pw"));
        second.port = 5000;
        let rev = s.save_rows(&[first.clone(), second.clone()], None).unwrap();
        let mut order = s.order().unwrap();
        order[0].name = "SiteA".into();
        order[1].name = "sitenamen-ircd".into();
        order[1].enabled = false;
        s.save_order(&order).unwrap();
        let entries = s.entries().unwrap();
        assert_eq!(
            entries.iter().map(|e| (e.label.as_str(), e.enabled)).collect::<Vec<_>>(),
            [("SiteA", true), ("sitenamen-ircd", false)]
        );
        // Updating rows preserves each duplicate's individual name and enabled flag.
        let mut third = row("127.0.0.1", Some("user/three:pw"));
        third.port = 5000;
        s.save_rows(&[first, second, third], Some(s.revision().unwrap())).unwrap();
        let saved_order = s.order().unwrap();
        assert_eq!(
            saved_order.iter().map(|m| (m.name.as_str(), m.enabled)).collect::<Vec<_>>(),
            [("SiteA", true), ("sitenamen-ircd", false), ("", true)]
        );
        assert!(rev < s.revision().unwrap());
    }

    #[test]
    fn fish_keys_import_encrypt_and_forget() {
        let dir = temp_dir("fish");
        let ini = dir.join("blow.ini");
        let enc = crate::crypto::fish::encrypt_ini_key;
        fs::write(
            &ini,
            format!(
                "[FiSH]\r\nprocess_incoming=1\r\n[net:#a]\r\nkey={}\r\ncbc=1\r\ndate=01.01.2026\r\n[net:#b]\r\nkey={}\r\n[Nick]\r\nkey={}\r\n",
                enc("one"),
                enc("two"),
                enc("cbc:three")
            ),
        )
        .unwrap();
        let db = dir.join("ferric.db");
        let mut s = ServerStore::open(&db).unwrap();
        s.set_fish_key("net:#b", "old").unwrap();

        let preview = s.import_blow_ini(&ini, false, false, true).unwrap();
        assert_eq!((preview.total, preview.added, preview.same, preview.different, preview.cbc, preview.ecb, preview.removed), (3, 2, 0, 1, 2, 1, false));
        assert_eq!(s.fish_entries().unwrap().len(), 1, "a preview stores nothing");

        let kept = s.import_blow_ini(&ini, true, false, true).unwrap();
        assert!(!kept.removed, "a differing key keeps the file");
        assert_eq!(s.fish_key_map().unwrap()["net:#b"], "old");
        let done = s.import_blow_ini(&ini, true, true, true).unwrap();
        assert!(done.removed && !ini.exists());
        let map = s.fish_key_map().unwrap();
        assert_eq!((map["net:#a"].as_str(), map["net:#b"].as_str(), map["nick"].as_str()), ("cbc:one", "two", "cbc:three"));
        assert_eq!(s.fish_entries().unwrap()[0].date, "01.01.2026");

        s.set_master(None, Some("pw")).unwrap();
        let c = Connection::open(&db).unwrap();
        let raw: Vec<u8> = c.query_row("SELECT key FROM fish_keys WHERE section = 'net:#b'", [], |r| r.get(0)).unwrap();
        assert!(!raw.windows(3).any(|w| w == b"two"));
        let mut locked = ServerStore::open(&db).unwrap();
        assert_eq!(locked.fish_key_map(), Err(StoreError::Locked));
        locked.unlock("pw").unwrap();
        assert_eq!(locked.fish_key_map().unwrap()["net:#b"], "two");
        assert!(locked.delete_fish_key("NET:#B").unwrap());
        locked.forget_master().unwrap();
        assert!(locked.fish_entries().unwrap().is_empty());
    }

    #[test]
    fn blow_ini_without_readable_keys_is_kept() {
        let dir = temp_dir("fishkeep");
        let db = dir.join("ferric.db");
        let mut s = ServerStore::open(&db).unwrap();
        // Only settings, no key: nothing to import, the file stays.
        let empty = dir.join("empty.ini");
        fs::write(&empty, "[FiSH]\r\nprocess_incoming=1\r\n").unwrap();
        assert!(!s.import_blow_ini(&empty, true, false, true).unwrap().removed);
        assert!(empty.exists());
        // Its own ini password: the keys cannot be read, none is stored, the file stays.
        let own = dir.join("own.ini");
        fs::write(&own, format!("[FiSH]\r\nini_password_Hash=abc\r\n[net:#a]\r\nkey={}\r\n", crate::crypto::fish::encrypt_ini_key("x"))).unwrap();
        let r = s.import_blow_ini(&own, true, false, true).unwrap();
        assert_eq!((r.unreadable, r.added, r.removed), (1, 0, false));
        assert!(own.exists() && s.fish_entries().unwrap().is_empty());
        // A value that does not decrypt stays as +OK: not stored, file kept.
        let bad = dir.join("bad.ini");
        fs::write(&bad, "[net:#b]\r\nkey=+OK notreallyencrypted\r\n").unwrap();
        let r = s.import_blow_ini(&bad, true, false, true).unwrap();
        assert!(r.unreadable == 1 && !r.removed && bad.exists());
    }

    #[test]
    fn a_changed_connectd_line_updates_the_stored_server() {
        let dir = temp_dir("connectd-update");
        let connectd = dir.join("connectd.mrc");
        let mut s = ServerStore::open(&dir.join("ferric.db")).unwrap();
        s.save_rows(&[row("one.example.invalid", Some("old"))], None).unwrap();
        fs::write(&connectd, "server -m one.example.invalid:+6697 new -i Nick Nick_ ident@ Real Name\r\n").unwrap();
        assert_eq!(s.import_connectd(&connectd).unwrap(), 0);
        assert_eq!(s.rows().unwrap()[0].password.as_deref(), Some("new"));
        assert!(!connectd.exists());
    }

    #[test]
    fn imports_connectd_and_deletes_it() {
        let dir = temp_dir("import");
        let connectd = dir.join("connectd.mrc");
        fs::write(
            &connectd,
            "On *:START:{\r\n  server -m one.example.invalid:+6697 pw1 -i A B c@ Real\r\n  server -m two.example.invalid:6667 -i D E f@\r\n}\r\n",
        )
        .unwrap();
        fs::write(order_file_of(&connectd), "two.example.invalid\t6667\tf\tTwo\t0\none.example.invalid\t6697\tc\tOne\t1\n").unwrap();
        let mut s = ServerStore::open(&dir.join("ferric.db")).unwrap();
        assert_eq!(s.import_connectd(&connectd).unwrap(), 2);
        assert!(!connectd.exists() && !order_file_of(&connectd).exists());
        let entries = s.entries().unwrap();
        assert_eq!(entries.iter().map(|e| (e.host.as_str(), e.label.as_str(), e.enabled)).collect::<Vec<_>>(),
            [("two.example.invalid", "Two", false), ("one.example.invalid", "One", true)]);
        assert_eq!(entries[1].password.as_deref(), Some("pw1"));
        assert_eq!(s.import_connectd(&connectd).unwrap(), 0);
    }
}
