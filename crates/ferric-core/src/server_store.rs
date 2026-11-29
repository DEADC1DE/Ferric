//! The server list in a SQLite file (`ferric.db`): the rows the Server manager edits, their order,
//! network names and start flags, and the server passwords.
//!
//! A master password is optional. Without one the passwords are stored as they are. With one, a
//! key is derived from it (Argon2id with a random salt) and each password is stored encrypted
//! (AES-256-GCM with a random nonce); the key lives only in memory after `unlock`. A known value
//! encrypted with the key tells a wrong master password from a right one.
//!
//! A `connectd.mrc` found next to the database is imported once and then deleted, together with
//! the old order file, so the passwords do not stay on disk in plain text.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use rusqlite::{params, Connection, OptionalExtension};
use zeroize::Zeroizing;

use crate::config_loader::{load_server_meta, server_meta_key, ConfigServerEntry, ServerMeta};
use crate::server_list::{check_row, rows_from_text, ServerRow};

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
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value BLOB NOT NULL);
             CREATE TABLE IF NOT EXISTS servers (
                position INTEGER NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL,
                use_tls INTEGER NOT NULL, password BLOB, nick TEXT NOT NULL, altnick TEXT NOT NULL,
                username TEXT NOT NULL, realname TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
                enabled INTEGER NOT NULL DEFAULT 1);",
        )?;
        Ok(ServerStore { conn, key: None })
    }

    fn meta(&self, key: &str) -> R<Option<Vec<u8>>> {
        Ok(self.conn.query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0)).optional()?)
    }

    fn set_meta(&self, key: &str, value: &[u8]) -> R<()> {
        self.conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?1, ?2)", params![key, value])?;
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

    /// Sets, changes or removes the master password. `current` is needed when one is set;
    /// `new` of `None` removes it and stores the passwords as they are.
    pub fn set_master(&mut self, current: Option<&str>, new: Option<&str>) -> R<()> {
        if self.has_master()? {
            self.unlock(current.unwrap_or(""))?;
        }
        let new = new.filter(|p| !p.is_empty());
        let rows = self.rows()?;
        let tx_key = match new {
            Some(master) => {
                let mut salt = [0u8; 16];
                getrandom::fill(&mut salt).map_err(|e| StoreError::Other(format!("random: {e}")))?;
                let key = derive_key(master, &salt)?;
                Some((salt, key))
            }
            None => None,
        };
        self.conn.execute_batch("BEGIN")?;
        let result = (|| {
            self.conn.execute("DELETE FROM meta WHERE key IN ('salt', 'check')", [])?;
            if let Some((salt, key)) = &tx_key {
                self.set_meta("salt", salt)?;
                self.set_meta("check", &encrypt(key, CHECK_TEXT)?)?;
            }
            self.key = tx_key.as_ref().map(|(_, k)| k.clone());
            for (i, row) in rows.iter().enumerate() {
                let stored = self.seal(row.password.as_deref())?;
                self.conn.execute("UPDATE servers SET password = ?1 WHERE position = ?2", params![stored, i as i64])?;
            }
            self.bump()?;
            Ok(())
        })();
        self.conn.execute_batch(if result.is_ok() { "COMMIT" } else { "ROLLBACK" })?;
        result
    }

    /// For a forgotten master password: removes it and every stored password. The servers stay.
    pub fn forget_master(&mut self) -> R<()> {
        self.conn.execute_batch("BEGIN; DELETE FROM meta WHERE key IN ('salt', 'check'); UPDATE servers SET password = NULL; COMMIT;")?;
        self.key = None;
        self.bump()?;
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
        let kept: HashMap<String, ServerMeta> =
            self.order()?.into_iter().map(|m| (server_meta_key(&m.host, m.port, &m.ident), m)).collect();
        let sealed = rows.iter().map(|r| self.seal(r.password.as_deref())).collect::<R<Vec<_>>>()?;
        self.conn.execute_batch("BEGIN")?;
        let result = (|| {
            self.conn.execute("DELETE FROM servers", [])?;
            for (i, (row, password)) in rows.iter().zip(sealed).enumerate() {
                let meta = kept.get(&server_meta_key(&row.host, row.port, &row.username));
                self.conn.execute(
                    "INSERT INTO servers (position, host, port, use_tls, password, nick, altnick, username, realname, name, enabled)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![
                        i as i64, row.host, row.port, row.use_tls, password, row.nick, row.altnick, row.username,
                        row.realname, meta.map_or("", |m| m.name.as_str()), meta.is_none_or(|m| m.enabled)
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
    pub fn save_order(&mut self, entries: &[ServerMeta]) -> R<()> {
        let current = self.order()?;
        let mut position: HashMap<String, usize> = HashMap::new();
        for (i, e) in entries.iter().enumerate() {
            position.entry(server_meta_key(&e.host, e.port, &e.ident)).or_insert(i);
        }
        let mut ranked: Vec<(usize, usize)> = current
            .iter()
            .enumerate()
            .map(|(i, m)| (position.get(&server_meta_key(&m.host, m.port, &m.ident)).copied().unwrap_or(entries.len() + i), i))
            .collect();
        ranked.sort();
        self.conn.execute_batch("BEGIN")?;
        let result = (|| {
            self.conn.execute("UPDATE servers SET position = position + 1000000", [])?;
            for (new_pos, (_, old_pos)) in ranked.iter().enumerate() {
                let m = &current[*old_pos];
                let wanted = entries.iter().find(|e| server_meta_key(&e.host, e.port, &e.ident) == server_meta_key(&m.host, m.port, &m.ident));
                let (name, enabled) = wanted.map_or((m.name.as_str(), m.enabled), |e| (e.name.trim(), e.enabled));
                self.conn.execute(
                    "UPDATE servers SET position = ?1, name = ?2, enabled = ?3 WHERE position = ?4",
                    params![new_pos as i64, name, enabled, (*old_pos + 1_000_000) as i64],
                )?;
            }
            self.bump()?;
            Ok(())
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
        let known = |rows: &[ServerRow], r: &ServerRow| {
            rows.iter().any(|x| server_meta_key(&x.host, x.port, &x.username) == server_meta_key(&r.host, r.port, &r.username))
        };
        for row in rows_from_text(&text) {
            if check_row(&row).is_ok() && !known(&rows, &row) {
                rows.push(row);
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
        // A line that could not be stored keeps the file, so nothing is lost.
        if rows_from_text(&text).iter().all(|r| known(&stored, r)) {
            fs::remove_file(connectd).map_err(|e| StoreError::Other(format!("cannot remove {}: {e}", connectd.display())))?;
            let _ = fs::remove_file(&order_file);
        }
        Ok(added)
    }
}

/// The old order file next to `connectd.mrc`.
pub fn order_file_of(connectd: &Path) -> PathBuf {
    connectd.with_file_name("ferric-servers.txt")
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
