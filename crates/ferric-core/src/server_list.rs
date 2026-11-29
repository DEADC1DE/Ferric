//! One server of the Server manager, and the `server -m` lines of a connectd.mrc that is imported
//! into the server database. Only lines that start with `server -m ` are servers.

use serde::{Deserialize, Serialize};

use crate::config_loader::parse_server_port;

const PREFIX: &str = "server -m ";

/// One server line: `server -m HOST:PORT [PASSWORD] -i NICK ALTNICK USERNAME@ [REALNAME]`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ServerRow {
    pub host: String,
    pub port: u16,
    pub use_tls: bool,
    pub password: Option<String>,
    pub nick: String,
    pub altnick: String,
    pub username: String,
    pub realname: String,
}

/// Reads one line of the file. `None` unless it is a server line with a host.
/// The defaults for missing parts match the connection code (`Ferric`, `ferric`, `Ferric User`).
pub fn parse_server_line(line: &str) -> Option<ServerRow> {
    let line = line.trim();
    if !line.starts_with(PREFIX) {
        return None;
    }
    let after_prefix = line.trim_start_matches(PREFIX).trim();
    let parts: Vec<&str> = after_prefix.split_whitespace().collect();
    let (host, port, use_tls) = parse_server_port(parts.first()?);

    let mut password = None;
    let mut nick = "Ferric".to_string();
    let mut altnick = nick.clone();
    let mut username = "ferric".to_string();
    let mut realname = "Ferric User".to_string();

    let mut i = 1;
    while i < parts.len() {
        if parts[i] == "-i" {
            if i + 1 < parts.len() {
                nick = parts[i + 1].to_string();
            }
            altnick = parts.get(i + 2).map_or_else(|| nick.clone(), |a| a.to_string());
            // -i <nick> <anick> <email> [name]. The ident is the user part of the e-mail.
            if i + 3 < parts.len() {
                let email_part = parts[i + 3].trim_end_matches('@').trim();
                username = if email_part.is_empty() { nick.clone() } else { email_part.to_string() };
                realname = if i + 4 < parts.len() { parts[i + 4..].join(" ") } else { nick.clone() };
            } else {
                username = nick.clone();
                realname = nick.clone();
            }
            break;
        } else if password.is_none() {
            password = Some(parts[i].to_string());
        }
        i += 1;
    }

    Some(ServerRow {
        host,
        port,
        use_tls,
        password,
        nick,
        altnick,
        username,
        realname,
    })
}

/// All server rows of a file, in file order.
pub fn rows_from_text(text: &str) -> Vec<ServerRow> {
    text.lines().filter_map(parse_server_line).collect()
}

/// Rejects a row whose fields would not read back as written. Fields are single words, except
/// the real name.
pub fn check_row(row: &ServerRow) -> Result<(), String> {
    let word = |s: &str| !s.is_empty() && !s.chars().any(|c| c.is_whitespace() || c.is_control());
    if !word(&row.host) || row.host.contains(['[', ']', '@']) {
        return Err(format!("Host \"{}\" must be one word without [ ] or @.", row.host));
    }
    if row.port == 0 {
        return Err("Port must be between 1 and 65535.".to_string());
    }
    if let Some(password) = row.password.as_deref().filter(|p| !p.is_empty()) {
        if !word(password) || password == "-i" {
            return Err("Password must be one word and not -i.".to_string());
        }
    }
    for (label, value) in [("Nick", &row.nick), ("Alt nick", &row.altnick)] {
        if !word(value) || value.starts_with('-') {
            return Err(format!("{label} must be one word and must not start with -."));
        }
    }
    if !word(&row.username) || row.username.contains('@') {
        return Err("Ident must be one word without @.".to_string());
    }
    if row.realname.is_empty() || row.realname.chars().any(char::is_control) {
        return Err("Real name must not be empty or contain control characters (tabs, line breaks).".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(host: &str, port: u16, use_tls: bool) -> ServerRow {
        ServerRow {
            host: host.into(),
            port,
            use_tls,
            password: None,
            nick: "ferric".into(),
            altnick: "ferric_".into(),
            username: "ferric".into(),
            realname: "Ferric User".into(),
        }
    }

    #[test]
    fn parses_server_lines_in_file_order_and_skips_other_lines() {
        let text = "; a comment\nalias x { echo hi }\nserver -m irc.one.org:6667 -i nick alt me@ Real Name\n  server -m two.org:+6697 pw -i n2 a2 u2@\n";
        let rows = rows_from_text(text);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].host, "irc.one.org");
        assert_eq!(rows[0].altnick, "alt");
        assert_eq!(rows[0].username, "me");
        assert_eq!(rows[0].realname, "Real Name");
        assert!(rows[1].use_tls);
        assert_eq!(rows[1].port, 6697);
        assert_eq!(rows[1].password.as_deref(), Some("pw"));
    }

    #[test]
    fn refuses_fields_that_would_not_read_back() {
        assert!(check_row(&ServerRow { nick: "two words".into(), ..row("a.org", 6667, false) }).is_err());
        assert!(check_row(&ServerRow { port: 0, ..row("a.org", 6667, false) }).is_err());
        assert!(check_row(&ServerRow { password: Some("pass word".into()), ..row("a.org", 6667, false) }).is_err());
        assert!(check_row(&ServerRow { username: "me@x".into(), ..row("a.org", 6667, false) }).is_err());
        assert!(check_row(&ServerRow { realname: "x\ny".into(), ..row("a.org", 6667, false) }).is_err());
        assert!(check_row(&row("a.org", 6667, false)).is_ok());
    }
}
