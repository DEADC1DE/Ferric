//! Chat logging to files in the Ferric folder. Off by default.
//!
//! Privacy: `ChatLog::append` only ever writes the single `line` its caller
//! passes. It has no other input and no access to UI state, so callers must
//! never pass text typed into a password field (NickServ passwords, server
//! passwords, proxy credentials, and so on). Nothing here filters secrets.
//!
//! Files are `<base_dir>/<network>/<target>.log`. Network and target names
//! are validated by `log_path`, so a name from the wire cannot escape
//! `base_dir`. Std only.

use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

const DEFAULT_MAX_BYTES: u64 = 10 * 1024 * 1024;
const MAX_NAME_LEN: usize = 64;
/// The most of a log file that `read_tail` reads, counted from its end.
const READ_TAIL_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct LoggedSearchHit {
    pub network: String,
    pub target: String,
    pub secs: u64,
    pub text: String,
}

/// One line read back from a log file. `secs` is the Unix time in whole seconds (UTC) it was
/// written, `text` the part after the time stamp.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoggedLine {
    pub secs: u64,
    pub text: String,
}

pub struct ChatLog {
    base_dir: PathBuf,
    enabled: bool,
    max_bytes: u64,
}

impl ChatLog {
    /// Disabled by default; 10 MiB cap per file.
    pub fn new(base_dir: PathBuf) -> Self {
        Self {
            base_dir,
            enabled: false,
            max_bytes: DEFAULT_MAX_BYTES,
        }
    }

    pub fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
    }

    /// `base_dir/<network>/<target>.log`, or `None` if either name is unsafe.
    pub fn log_path(&self, network: &str, target: &str) -> Option<PathBuf> {
        if !is_safe_name(network) || !is_safe_name(target) {
            return None;
        }
        Some(self.base_dir.join(network).join(format!("{target}.log")))
    }

    /// Append one timestamped line. `Ok(false)` when disabled, when the name is
    /// unsafe, or when the file already reached `max_bytes`; `Ok(true)` when
    /// written. CR, LF and NUL are stripped from `line`.
    pub fn append(&self, network: &str, target: &str, line: &str) -> io::Result<bool> {
        self.append_lines(network, target, [line])
    }

    /// Like `append`, for several lines of one window: the file is opened and written once.
    pub fn append_lines<'a>(
        &self,
        network: &str,
        target: &str,
        lines: impl IntoIterator<Item = &'a str>,
    ) -> io::Result<bool> {
        if !self.enabled {
            return Ok(false);
        }
        let Some(path) = self.log_path(network, target) else {
            return Ok(false);
        };
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let mut file = OpenOptions::new().create(true).append(true).open(&path)?;
        if file.metadata()?.len() >= self.max_bytes {
            // Keep one previous file as <target>.1.log and start a new one, as DebugLog does.
            drop(file);
            let rotated = path.with_extension("1.log");
            let _ = fs::remove_file(&rotated);
            fs::rename(&path, &rotated)?;
            file = OpenOptions::new().create(true).append(true).open(&path)?;
        }
        let stamp = timestamp_utc(SystemTime::now());
        let mut out = String::new();
        for line in lines {
            out.push_str(&stamp);
            out.push(' ');
            out.extend(line.chars().filter(|c| !matches!(c, '\r' | '\n' | '\0')));
            out.push('\n');
        }
        // One write call keeps the lines contiguous in append mode.
        file.write_all(out.as_bytes())?;
        Ok(true)
    }

    /// The newest `max_lines` lines of `<network>/<target>.log` that were written before
    /// `before_secs`, oldest first. Reads at most the last `READ_TAIL_BYTES` of the file. Empty when
    /// the file does not exist or a name is unsafe. Works whether or not logging is on.
    pub fn read_tail(
        &self,
        network: &str,
        target: &str,
        max_lines: usize,
        before_secs: u64,
    ) -> io::Result<Vec<LoggedLine>> {
        self.read_tail_within(network, target, max_lines, before_secs, READ_TAIL_BYTES)
    }

    fn read_tail_within(
        &self,
        network: &str,
        target: &str,
        max_lines: usize,
        before_secs: u64,
        window: u64,
    ) -> io::Result<Vec<LoggedLine>> {
        let Some(path) = self.log_path(network, target) else {
            return Ok(Vec::new());
        };
        let mut file = match File::open(&path) {
            Ok(file) => file,
            Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(err) => return Err(err),
        };
        let start = file.metadata()?.len().saturating_sub(window);
        file.seek(SeekFrom::Start(start))?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        let text = String::from_utf8_lossy(&bytes);
        let mut lines = text.lines();
        if start > 0 {
            // The window may begin inside a line. That line is not whole, so it is skipped.
            lines.next();
        }
        let mut out: VecDeque<LoggedLine> = VecDeque::new();
        for line in lines {
            let Some((secs, rest)) = parse_line_time(line) else {
                continue;
            };
            if secs >= before_secs {
                continue;
            }
            out.push_back(LoggedLine {
                secs,
                text: rest.to_string(),
            });
            if out.len() > max_lines {
                out.pop_front();
            }
        }
        Ok(out.into())
    }

    /// Searches the last `READ_TAIL_BYTES` of every saved `.log` file and returns the `limit` newest
    /// lines that `keep(network, text)` accepts, newest first.
    pub fn search_logs(
        &self,
        keep: impl Fn(&str, &str) -> bool,
        network_filter: Option<&str>,
        target_filter: Option<&str>,
        limit: usize,
    ) -> io::Result<Vec<LoggedSearchHit>> {
        let cap = limit.clamp(1, 200);
        let mut hits: Vec<LoggedSearchHit> = Vec::new();
        let Ok(nets) = fs::read_dir(&self.base_dir) else {
            return Ok(hits);
        };
        for net_entry in nets.flatten() {
            if !net_entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                continue;
            }
            let net_name = net_entry.file_name().to_string_lossy().to_string();
            if let Some(nf) = network_filter.filter(|s| !s.is_empty()) {
                if !net_name.eq_ignore_ascii_case(nf) {
                    continue;
                }
            }
            let Ok(files) = fs::read_dir(net_entry.path()) else {
                continue;
            };
            for file_entry in files.flatten() {
                if !file_entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                    continue;
                }
                let fname = file_entry.file_name().to_string_lossy().to_string();
                let Some(stem) = fname.strip_suffix(".log") else { continue };
                if stem.ends_with(".1") {
                    continue;
                }
                let target = stem.to_string();
                if let Some(tf) = target_filter.filter(|s| !s.is_empty()) {
                    if !target.eq_ignore_ascii_case(tf) {
                        continue;
                    }
                }
                let Ok(mut f) = File::open(file_entry.path()) else {
                    continue;
                };
                let len = f.metadata().map(|m| m.len()).unwrap_or(0);
                let start = len.saturating_sub(READ_TAIL_BYTES);
                if f.seek(SeekFrom::Start(start)).is_err() {
                    continue;
                }
                let mut bytes = Vec::new();
                if f.read_to_end(&mut bytes).is_err() {
                    continue;
                }
                let text = String::from_utf8_lossy(&bytes);
                let mut lines = text.lines();
                if start > 0 {
                    lines.next();
                }
                // Newest first, at most `cap` per file: more of one file can never be in the result.
                hits.extend(
                    lines
                        .rev()
                        .filter_map(parse_line_time)
                        .filter(|(_, rest)| keep(&net_name, rest))
                        .take(cap)
                        .map(|(secs, rest)| LoggedSearchHit {
                            network: net_name.clone(),
                            target: target.clone(),
                            secs,
                            text: rest.to_string(),
                        }),
                );
            }
        }
        hits.sort_by(|a, b| b.secs.cmp(&a.secs));
        hits.truncate(cap);
        Ok(hits)
    }
}

/// Splits a line as `append` writes it, "YYYY-MM-DD HH:MM:SS text", into Unix seconds and `text`.
/// None when the time stamp is not there.
fn parse_line_time(line: &str) -> Option<(u64, &str)> {
    let head = line.get(..19)?;
    if !head.is_ascii() || line.as_bytes().get(19) != Some(&b' ') {
        return None;
    }
    let b = head.as_bytes();
    if b[4] != b'-' || b[7] != b'-' || b[10] != b' ' || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let year = head[0..4].parse::<i64>().ok()?;
    let month = head[5..7].parse::<u32>().ok()?;
    let day = head[8..10].parse::<u32>().ok()?;
    let hour = head[11..13].parse::<u64>().ok()?;
    let min = head[14..16].parse::<u64>().ok()?;
    let sec = head[17..19].parse::<u64>().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || min > 59 || sec > 59 {
        return None;
    }
    let days = days_from_civil(year, month, day);
    if days < 0 {
        return None;
    }
    let secs = days as u64 * 86_400 + hour * 3600 + min * 60 + sec;
    Some((secs, line.get(20..).unwrap_or("")))
}

fn is_safe_name(name: &str) -> bool {
    if name.is_empty() || name.len() > MAX_NAME_LEN {
        return false;
    }
    // Letters of any script are allowed (#äpfel). Separators are not, so no path can escape.
    if !name
        .chars()
        .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | '#' | '@'))
    {
        return false;
    }
    // No ".." anywhere (also covers a lone ".."), no lone ".", and no trailing
    // dot because Windows strips it and the name would alias another file.
    if name.contains("..") || name == "." || name.ends_with('.') {
        return false;
    }
    !is_reserved_windows_name(name)
}

fn is_reserved_windows_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    match stem.as_str() {
        "CON" | "PRN" | "AUX" | "NUL" => true,
        s if s.len() == 4 && (s.starts_with("COM") || s.starts_with("LPT")) => {
            matches!(s.as_bytes()[3], b'1'..=b'9')
        }
        _ => false,
    }
}

/// "YYYY-MM-DD HH:MM:SS" in UTC. Times before 1970 clamp to the epoch.
pub fn timestamp_utc(t: SystemTime) -> String {
    let secs = t.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02}",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// "YYYY-MM-DDThh:mm:ss.sssZ" UTC ISO-8601 format for IRCv3 server-time / MARKREAD / CHATHISTORY.
pub fn format_server_time_ms(ms: u64) -> String {
    let secs = ms / 1000;
    let millis = ms % 1000;
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{millis:03}Z",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// Days since 1970-01-01 to (year, month, day), proleptic Gregorian.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m, d)
}

/// Inverse of `civil_from_days`: (year, month, day) to days since 1970-01-01.
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let m = i64::from(month);
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + i64::from(day) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    static COUNTER: AtomicU32 = AtomicU32::new(0);

    /// Unique temp dir, removed on drop (also when an assert fails).
    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let n = COUNTER.fetch_add(1, Ordering::SeqCst);
            Self(std::env::temp_dir().join(format!(
                "ferric-logging-test-{}-{nanos}-{n}",
                std::process::id()
            )))
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn enabled_log(dir: &TempDir) -> ChatLog {
        let mut log = ChatLog::new(dir.0.clone());
        log.set_enabled(true);
        log
    }

    #[test]
    fn safe_name_accepted() {
        let log = ChatLog::new(PathBuf::from("base"));
        let p = log.log_path("Libera-Chat", "#rust_lang@x.y").unwrap();
        assert_eq!(
            p,
            PathBuf::from("base").join("Libera-Chat").join("#rust_lang@x.y.log")
        );
        assert!(log.log_path("net", "COMET").is_some());
    }

    #[test]
    fn unsafe_names_refused() {
        let log = ChatLog::new(PathBuf::from("base"));
        for bad in ["..", "a/b", "a\\b", "CON", "con.txt", "COM1", "lpt9", "NUL", "", ".", "a..b", "x.", "a b", "a:b"] {
            assert!(log.log_path("net", bad).is_none(), "target {bad:?}");
            assert!(log.log_path(bad, "chan").is_none(), "network {bad:?}");
        }
        let long = "a".repeat(65);
        assert!(log.log_path("net", &long).is_none());
        assert!(log.log_path("net", &"a".repeat(64)).is_some());
    }

    #[test]
    fn disabled_writes_nothing() {
        let dir = TempDir::new();
        let log = ChatLog::new(dir.0.clone());
        assert!(!log.append("net", "#chan", "hello").unwrap());
        assert!(!dir.0.exists());
    }

    #[test]
    fn enabled_writes_timestamped_line() {
        let dir = TempDir::new();
        let log = enabled_log(&dir);
        assert!(log.append("net", "#chan", "hello").unwrap());
        let text = fs::read_to_string(log.log_path("net", "#chan").unwrap()).unwrap();
        assert!(text.ends_with(" hello\n"), "{text:?}");
        let b = text.as_bytes();
        assert_eq!(text.lines().count(), 1);
        // "YYYY-MM-DD HH:MM:SS " shape
        assert!(b[..4].iter().all(u8::is_ascii_digit));
        assert_eq!((b[4], b[7], b[10], b[13], b[16], b[19]), (b'-', b'-', b' ', b':', b':', b' '));
        assert!(b[11..13].iter().chain(&b[14..16]).chain(&b[17..19]).all(u8::is_ascii_digit));
    }

    #[test]
    fn cr_lf_nul_removed() {
        let dir = TempDir::new();
        let log = enabled_log(&dir);
        assert!(log.append("net", "#chan", "a\r\nb\nc\rd\0e").unwrap());
        let text = fs::read_to_string(log.log_path("net", "#chan").unwrap()).unwrap();
        assert!(text.ends_with(" abcde\n"), "{text:?}");
        assert_eq!(text.lines().count(), 1);
    }

    #[test]
    fn full_file_rotates_and_logging_continues() {
        let dir = TempDir::new();
        let mut log = enabled_log(&dir);
        log.max_bytes = 30;
        assert!(log.append("net", "#chan", "first line").unwrap());
        // The first line is 31 bytes with its timestamp: at or above the cap now.
        assert!(log.append("net", "#chan", "second line").unwrap());
        let path = log.log_path("net", "#chan").unwrap();
        let rotated = path.with_extension("1.log");
        assert!(fs::read_to_string(&rotated).unwrap().ends_with(" first line\n"));
        assert!(fs::read_to_string(&path).unwrap().ends_with(" second line\n"));
    }

    #[test]
    fn non_ascii_channel_names_are_logged() {
        let dir = TempDir::new();
        let log = enabled_log(&dir);
        assert!(log.append("net", "#äpfel", "hallo").unwrap());
        assert!(log.log_path("net", "#äpfel").unwrap().exists());
        assert!(log.log_path("net", "../escape").is_none());
    }

    #[test]
    fn civil_dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(19_782), (2024, 2, 29));
    }

    #[test]
    fn days_from_civil_inverts_civil_from_days() {
        for days in (0..60_000).step_by(37) {
            let (y, m, d) = civil_from_days(days);
            assert_eq!(days_from_civil(y, m, d), days, "{y}-{m}-{d}");
        }
    }

    #[test]
    fn parse_line_time_reads_what_append_writes() {
        let stamp = timestamp_utc(UNIX_EPOCH + std::time::Duration::from_secs(1_733_140_000));
        let line = format!("{stamp} <bob> hi there");
        let (secs, rest) = parse_line_time(&line).unwrap();
        assert_eq!(secs, 1_733_140_000);
        assert_eq!(rest, "<bob> hi there");
    }

    #[test]
    fn parse_line_time_rejects_other_lines() {
        for bad in [
            "",
            "no time stamp here at all",
            "2024-13-01 10:00:00 x",
            "2024-01-01 25:00:00 x",
            "2024-01-01 10:00:00",
            "2024/01/01 10:00:00 x",
        ] {
            assert!(parse_line_time(bad).is_none(), "{bad:?}");
        }
    }

    fn write_log(dir: &TempDir, network: &str, target: &str, text: &str) -> ChatLog {
        let log = ChatLog::new(dir.0.clone());
        let path = log.log_path(network, target).unwrap();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
        log
    }

    #[test]
    fn read_tail_returns_the_newest_lines_before_the_cut() {
        let dir = TempDir::new();
        let text = "2024-01-01 10:00:00 <a> one\n2024-01-01 10:00:05 <b> two\n2024-01-01 10:00:09 <a> three\n";
        let log = write_log(&dir, "net", "#chan", text);
        let cut = parse_line_time("2024-01-01 10:00:09 x").unwrap().0;
        let lines = log.read_tail("net", "#chan", 10, cut).unwrap();
        let texts: Vec<&str> = lines.iter().map(|l| l.text.as_str()).collect();
        assert_eq!(texts, ["<a> one", "<b> two"]);
        let newest = log.read_tail("net", "#chan", 1, u64::MAX).unwrap();
        assert_eq!(newest, vec![LoggedLine { secs: cut, text: "<a> three".into() }]);
    }

    #[test]
    fn read_tail_skips_a_partial_first_line_in_the_window() {
        let dir = TempDir::new();
        let text = "2024-01-01 10:00:00 <a> first\n2024-01-01 10:00:05 <b> second\n";
        let log = write_log(&dir, "net", "#chan", text);
        // A 40-byte window starts inside "first": that line is cut and dropped, "second" is whole.
        let partial = log.read_tail_within("net", "#chan", 10, u64::MAX, 40).unwrap();
        assert_eq!(partial.len(), 1);
        assert_eq!(partial[0].text, "<b> second");
        // A window larger than the file reads every line.
        let whole = log.read_tail_within("net", "#chan", 10, u64::MAX, 1000).unwrap();
        assert_eq!(whole.len(), 2);
    }

    #[test]
    fn read_tail_is_empty_for_a_missing_file_or_an_unsafe_name() {
        let dir = TempDir::new();
        let log = ChatLog::new(dir.0.clone());
        assert!(log.read_tail("net", "#none", 10, u64::MAX).unwrap().is_empty());
        assert!(log.read_tail("net", "../escape", 10, u64::MAX).unwrap().is_empty());
    }

    #[test]
    fn search_logs_finds_and_filters_across_files() {
        let dir = TempDir::new();
        let log = write_log(&dir, "net1", "#alpha", "2024-01-01 10:00:00 <alice> check https://example.org\n");
        let _ = write_log(&dir, "net2", "#beta", "2024-01-01 10:01:00 <bob> ordinary line\n");
        let has = |word: &'static str| move |_: &str, text: &str| text.contains(word);
        let all = log.search_logs(has("https://"), None, None, 10).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].network, "net1");
        assert_eq!(all[0].target, "#alpha");
        let filtered = log.search_logs(has("line"), Some("net2"), Some("#alpha"), 10).unwrap();
        assert!(filtered.is_empty());
        assert_eq!(format_server_time_ms(1_795_341_600_250), "2026-11-22T10:00:00.250Z");
    }

    #[test]
    fn search_logs_returns_the_newest_matches_of_all_files() {
        let dir = TempDir::new();
        let many: String = (0..50).map(|i| format!("2024-01-01 10:00:{i:02} <alice> needle {i}\n")).collect();
        let log = write_log(&dir, "net", "#busy", &many);
        let _ = write_log(&dir, "net", "#quiet", "2025-01-01 10:00:00 <bob> needle newest\n");
        let found = log.search_logs(|_, text| text.contains("needle"), None, None, 3).unwrap();
        let texts: Vec<&str> = found.iter().map(|hit| hit.text.as_str()).collect();
        assert_eq!(texts, ["<bob> needle newest", "<alice> needle 49", "<alice> needle 48"]);
    }
}
