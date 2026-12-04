//! Text files: `/write`, `/remove`, `$read`, `$readini`, `$isfile`, `$envvar`, and the file
//! side of `/loadbuf` and `/filter`. A relative path is relative to the working folder of the
//! app. Files are read as UTF-8, or byte by byte as Latin-1 when they are not UTF-8, and
//! written as UTF-8 with CRLF line ends.

use std::fs;

use super::runtime::wildcard_match;
use super::text_funcs::CallError;

/// Largest file read or rewritten.
const MAX_FILE_BYTES: u64 = 16 << 20;

/// The first word as a path, or a `"quoted path"`, and the rest.
pub(crate) fn take_path(s: &str) -> (&str, &str) {
    let s = s.trim_start();
    if let Some(q) = s.strip_prefix('"') {
        if let Some(end) = q.find('"') {
            return (&q[..end], q[end + 1..].trim_start());
        }
    }
    super::value::split_word(s)
}

/// A file argument of an identifier, without its quotes.
fn unquote(s: &str) -> &str {
    let s = s.trim();
    s.strip_prefix('"').and_then(|r| r.strip_suffix('"')).unwrap_or(s)
}

/// The lines of a file; an error when it is missing or too large.
pub(crate) fn read_lines(path: &str) -> Result<Vec<String>, String> {
    let meta = fs::metadata(path).map_err(|_| format!("file not found: {path}"))?;
    if meta.len() > MAX_FILE_BYTES {
        return Err(format!("file is larger than 16 MB: {path}"));
    }
    let bytes = fs::read(path).map_err(|e| format!("cannot read {path}: {e}"))?;
    let text = match String::from_utf8(bytes) {
        Ok(text) => text,
        Err(e) => e.into_bytes().iter().map(|&b| b as char).collect(),
    };
    Ok(text.lines().map(str::to_string).collect())
}

fn read_or_empty(path: &str) -> Result<Vec<String>, String> {
    if fs::metadata(path).is_err() {
        return Ok(Vec::new());
    }
    read_lines(path)
}

/// True when the file exists and is not UTF-8: read_lines took it as ANSI (one byte per character).
fn is_ansi_file(path: &str) -> bool {
    fs::read(path).is_ok_and(|b| !b.is_empty() && std::str::from_utf8(&b).is_err())
}

/// Writes the lines. A file that was ANSI stays ANSI: each character goes back as the byte it was read
/// from. A character an ANSI file cannot hold is an error, not a silent change of encoding.
pub(crate) fn write_lines(path: &str, lines: &[String]) -> Result<(), String> {
    let mut out = lines.join("\r\n");
    if !lines.is_empty() {
        out.push_str("\r\n");
    }
    let bytes: Vec<u8> = if is_ansi_file(path) {
        out.chars()
            .map(|c| u8::try_from(u32::from(c)).map_err(|_| format!("{path} is an ANSI file; it cannot hold the character {c:?}")))
            .collect::<Result<_, _>>()?
    } else {
        out.into_bytes()
    };
    fs::write(path, bytes).map_err(|e| format!("cannot write {path}: {e}"))
}

/// Adds lines to the end of a file, or replaces its content when `clear`.
pub(crate) fn append_lines(path: &str, extra: &[String], clear: bool) -> Result<(), String> {
    let mut lines = if clear { Vec::new() } else { read_or_empty(path)? };
    lines.extend_from_slice(extra);
    write_lines(path, &lines)
}

/// `/write [-cidal<N>s<text>w<text>] <file> [text]`.
pub(crate) fn write(args: &str) -> Result<(), String> {
    let (mut clear, mut insert, mut delete, mut append) = (false, false, false, false);
    let mut line: Option<usize> = None;
    let mut scan: Option<(bool, String)> = None;
    let mut rest = args.trim_start();
    if let Some(sw) = rest.strip_prefix('-') {
        let (word, after) = super::value::split_word(sw);
        rest = after;
        let mut chars = word.char_indices();
        while let Some((i, c)) = chars.next() {
            match c {
                'c' => clear = true,
                'i' => insert = true,
                'd' => delete = true,
                'a' => append = true,
                'l' => {
                    let digits: String = word[i + 1..].chars().take_while(char::is_ascii_digit).collect();
                    let n: usize = digits.parse().map_err(|_| "/write -l needs a line number".to_string())?;
                    if n == 0 {
                        return Err("/write -l needs a line number from 1".into());
                    }
                    line = Some(n - 1);
                    for _ in 0..digits.len() {
                        chars.next();
                    }
                }
                // -s and -w take the rest of the switch word as the scan text.
                's' | 'w' => {
                    scan = Some((c == 'w', word[i + 1..].to_string()));
                    break;
                }
                other => return Err(format!("/write -{other} is not supported by Ferric")),
            }
        }
    }
    let (path, text) = take_path(rest);
    if path.is_empty() {
        return Err("/write needs a file name".into());
    }
    let mut lines = if clear { Vec::new() } else { read_or_empty(path)? };
    if let Some((wild, needle)) = scan {
        let found = lines.iter().position(|l| {
            if wild {
                wildcard_match(&needle, l)
            } else {
                l.split_whitespace().next().is_some_and(|w| w.eq_ignore_ascii_case(&needle))
            }
        });
        match found {
            Some(i) => line = Some(i),
            None if delete => return Ok(()),
            None => {}
        }
    }
    match line {
        Some(i) if i < lines.len() => {
            if delete {
                lines.remove(i);
            } else if insert {
                lines.insert(i, text.to_string());
            } else if append {
                lines[i].push_str(text);
            } else {
                lines[i] = text.to_string();
            }
        }
        Some(i) => {
            if !delete {
                lines.resize(i, String::new());
                lines.push(text.to_string());
            }
        }
        None if delete => {
            lines.pop();
        }
        None if append && !lines.is_empty() => {
            let last = lines.len() - 1;
            lines[last].push_str(text);
        }
        None if clear && text.is_empty() => {}
        None => lines.push(text.to_string()),
    }
    write_lines(path, &lines)
}

/// `/remove [-b] <file>`. A missing file is not an error.
pub(crate) fn remove(args: &str) -> Result<(), String> {
    let args = args.trim_start();
    let args = args.strip_prefix("-b ").unwrap_or(args);
    let (path, _) = take_path(args);
    if path.is_empty() {
        return Err("/remove needs a file name".into());
    }
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("cannot remove {path}: {e}")),
    }
}

fn arg_error(msg: impl Into<String>) -> CallError {
    CallError::Arguments(msg.into())
}

/// `$read(file, [ntswr], [matchtext], [N])`: the line, and whether it is to be evaluated
/// (no `n` switch). Sets `readn` to the matched line number, or 0.
pub(crate) fn read(values: &[String], rng: &mut u64, readn: &mut usize) -> Result<(String, bool), CallError> {
    let Some(path) = values.first() else { return Err(arg_error("$read needs a file name")) };
    *readn = 0;
    let lines = read_lines(unquote(path)).map_err(arg_error)?;
    // The second argument is either N or the switches.
    let numeric = values.get(1).is_some_and(|s| s.trim().parse::<usize>().is_ok());
    let switches = if numeric { "" } else { values.get(1).map(|s| s.trim()).unwrap_or("") };
    let rest: &[String] = if numeric { &values[1..] } else { values.get(2..).unwrap_or(&[]) };
    if let Some(bad) = switches.chars().find(|c| !"ntsw".contains(*c)) {
        return Err(arg_error(format!("$read switch {bad} is not supported by Ferric")));
    }
    let eval = !switches.contains('n');
    // A number on the first line is the line count, unless `t`.
    let skip = usize::from(!switches.contains('t') && lines.first().is_some_and(|l| l.trim().parse::<u64>().is_ok()));
    let body = &lines[skip..];
    if switches.contains('s') || switches.contains('w') {
        let needle = rest.first().map(|s| s.trim()).unwrap_or("");
        let start = rest.get(1).and_then(|n| n.trim().parse::<usize>().ok()).unwrap_or(1).max(1);
        for (i, l) in body.iter().enumerate().skip(start - 1) {
            let hit = if switches.contains('w') {
                wildcard_match(needle, l).then(|| l.clone())
            } else {
                let (first, after) = super::value::split_word(l);
                first.eq_ignore_ascii_case(needle).then(|| after.to_string())
            };
            if let Some(text) = hit {
                *readn = i + 1;
                return Ok((text, eval));
            }
        }
        return Ok((String::new(), false));
    }
    let n = match rest.first() {
        Some(n) => n.trim().parse::<usize>().map_err(|_| arg_error("$read line number is not a number"))?,
        None => {
            if body.is_empty() {
                return Ok((String::new(), false));
            }
            // xorshift, as $rand.
            *rng ^= *rng << 13;
            *rng ^= *rng >> 7;
            *rng ^= *rng << 17;
            (*rng % body.len() as u64) as usize + 1
        }
    };
    if n == 0 {
        let count = if skip == 1 { lines[0].trim().to_string() } else { body.len().to_string() };
        return Ok((count, false));
    }
    match body.get(n - 1) {
        Some(l) => {
            *readn = n;
            Ok((l.clone(), eval))
        }
        None => Ok((String::new(), false)),
    }
}

/// `$readini(file, [np], section, item)`: the value, and whether it is to be evaluated.
pub(crate) fn readini(values: &[String]) -> Result<(String, bool), CallError> {
    let (path, switches, section, item) = match values {
        [p, s, i] => (p, "", s, i),
        [p, sw, s, i] => (p, sw.trim(), s, i),
        _ => return Err(arg_error("$readini takes a file, a section and an item")),
    };
    let Ok(lines) = read_lines(unquote(path)) else { return Ok((String::new(), false)) };
    let (section, item) = (section.trim(), item.trim());
    let mut inside = false;
    for l in &lines {
        let l = l.trim_start();
        if let Some(name) = l.strip_prefix('[').and_then(|r| r.split(']').next()) {
            inside = name.trim().eq_ignore_ascii_case(section);
        } else if inside {
            if let Some((key, value)) = l.split_once('=') {
                if key.trim().eq_ignore_ascii_case(item) {
                    return Ok((value.to_string(), !switches.contains('n')));
                }
            }
        }
    }
    Ok((String::new(), false))
}

/// `$isfile(file)`: 1 or 0, as `$true` and `$false`.
pub(crate) fn isfile(values: &[String]) -> Result<String, CallError> {
    let [path] = values else { return Err(arg_error("$isfile takes a file name")) };
    Ok(if fs::metadata(unquote(path)).is_ok_and(|m| m.is_file()) { "1" } else { "0" }.to_string())
}

/// `$envvar(name)`: the value; `$envvar(0)` the count.
pub(crate) fn envvar(values: &[String]) -> Result<String, CallError> {
    let [name] = values else { return Err(arg_error("$envvar takes a name")) };
    let name = name.trim();
    if name == "0" {
        return Ok(std::env::vars_os().count().to_string());
    }
    Ok(std::env::var(name).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str, body: &str) -> String {
        let dir = std::env::temp_dir().join(format!("ferric-files-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        fs::write(&path, body).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn v(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn an_ansi_file_stays_ansi() {
        let p = temp("ansi.txt", "");
        fs::write(&p, b"a\r\n\xe4\xf6\r\nc\r\n").unwrap();
        write(&format!("-l3 \"{p}\" d")).unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"a\r\n\xe4\xf6\r\nd\r\n");
        assert!(write(&format!("\"{p}\" \u{20ac}")).is_err(), "euro sign is not in a byte");
        assert_eq!(fs::read(&p).unwrap(), b"a\r\n\xe4\xf6\r\nd\r\n");
        let _ = fs::remove_file(&p);
    }

    #[test]
    fn write_switches() {
        let p = temp("w.txt", "");
        write(&format!("-c \"{p}\" one")).unwrap();
        write(&format!("\"{p}\" two")).unwrap();
        write(&format!("-a \"{p}\" +")).unwrap();
        write(&format!("-il1 \"{p}\" zero")).unwrap();
        write(&format!("-l3 \"{p}\" three")).unwrap();
        assert_eq!(read_lines(&p).unwrap(), ["zero", "one", "three"]);
        write(&format!("-dsone \"{p}\"")).unwrap();
        write(&format!("-dw*hr* \"{p}\"")).unwrap();
        assert_eq!(read_lines(&p).unwrap(), ["zero"]);
        assert!(write(&format!("-x \"{p}\" y")).is_err());
        remove(&format!("\"{p}\"")).unwrap();
        assert!(fs::metadata(&p).is_err());
        remove(&format!("\"{p}\"")).unwrap();
    }

    #[test]
    fn read_and_readini() {
        let p = temp("r.txt", "alpha 1\r\nbeta $me\r\ntradesite=0\r\n");
        let (mut rng, mut n) = (7u64, 0usize);
        assert_eq!(read(&v(&[&p, "2"]), &mut rng, &mut n).unwrap(), ("beta $me".into(), true));
        assert_eq!(read(&v(&[&p, "n", "2"]), &mut rng, &mut n).unwrap(), ("beta $me".into(), false));
        assert_eq!(read(&v(&[&p, "w", "*trade*"]), &mut rng, &mut n).unwrap(), ("tradesite=0".into(), true));
        assert_eq!(n, 3);
        assert_eq!(read(&v(&[&p, "s", "alpha"]), &mut rng, &mut n).unwrap(), ("1".into(), true));
        assert_eq!(read(&v(&[&p, "0"]), &mut rng, &mut n).unwrap().0, "3");
        assert_eq!(read(&v(&[&p, "w", "*none*"]), &mut rng, &mut n).unwrap().0, "");
        assert_eq!(n, 0);
        let ini = temp("i.ini", "[General]\r\nsiteaffils=A B\r\n[other]\r\nsiteaffils=x\r\n");
        assert_eq!(readini(&v(&[&ini, "general", "SITEAFFILS"])).unwrap().0, "A B");
        assert_eq!(readini(&v(&[&ini, "n", "nope", "x"])).unwrap().0, "");
        assert_eq!(isfile(&v(&[&ini])).unwrap(), "1");
        assert_eq!(isfile(&v(&["Z:\\no\\such.file"])).unwrap(), "0");
    }
}
