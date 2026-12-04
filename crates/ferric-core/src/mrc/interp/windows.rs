//! Custom `@windows`: the lines of each window live in the `Runtime`, so `$window` and `$line`
//! can read them; the caller shows the windows that are not hidden.

use std::collections::BTreeMap;

use super::text_funcs::CallError;

/// Lines kept per window; the oldest go first.
const MAX_LINES: usize = 10_000;
const MAX_WINDOWS: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Win {
    pub(crate) name: String,
    pub(crate) hidden: bool,
    pub(crate) lines: Vec<String>,
}

/// Reads a chat window of the app: (network, window) to its lines, oldest first. `None` when
/// there is no such window.
pub type ChatReader = Box<dyn Fn(&str, &str) -> Option<Vec<String>> + Send>;

/// The windows, by lower-case name, and the reader for chat windows.
#[derive(Default)]
pub(crate) struct Windows {
    map: BTreeMap<String, Win>,
    pub(crate) chat: Option<ChatReader>,
}

impl Windows {
    pub(crate) fn get(&self, name: &str) -> Option<&Win> {
        self.map.get(&name.to_lowercase())
    }

    /// Opens a window. Returns false when it was open already.
    pub(crate) fn open(&mut self, name: &str, hidden: bool) -> Result<bool, String> {
        let key = name.to_lowercase();
        if self.map.contains_key(&key) {
            return Ok(false);
        }
        if self.map.len() >= MAX_WINDOWS {
            return Err(format!("more than {MAX_WINDOWS} custom windows"));
        }
        self.map.insert(key, Win { name: name.to_string(), hidden, lines: Vec::new() });
        Ok(true)
    }

    pub(crate) fn close(&mut self, name: &str) -> Option<Win> {
        self.map.remove(&name.to_lowercase())
    }

    /// Adds a line; `None` when the window is not open.
    pub(crate) fn add(&mut self, name: &str, text: String) -> Option<&Win> {
        let win = self.map.get_mut(&name.to_lowercase())?;
        if win.lines.len() >= MAX_LINES {
            win.lines.remove(0);
        }
        win.lines.push(text);
        Some(win)
    }

    pub(crate) fn clear(&mut self, name: &str) -> Option<&Win> {
        let win = self.map.get_mut(&name.to_lowercase())?;
        win.lines.clear();
        Some(win)
    }
}

/// `$window(@name)` and `$line(@name, N)`.
pub(crate) fn ident(windows: &Windows, name: &str, values: &[String], prop: Option<&str>) -> Result<String, CallError> {
    if prop.is_some() {
        return Err(CallError::Arguments(format!("properties of ${name} are not supported")));
    }
    let win = values.first().map(|w| w.trim()).filter(|w| w.starts_with('@'));
    match (name, values.len()) {
        ("window", 1) => match win {
            Some(w) => Ok(windows.get(w).map(|w| w.name.clone()).unwrap_or_default()),
            None => Err(CallError::Arguments("$window takes a @window name".into())),
        },
        ("line", 2) | ("line", 3) => {
            let (Some(w), Ok(n)) = (win, values[1].trim().parse::<usize>()) else {
                return Err(CallError::Arguments("$line takes a @window and a line number".into()));
            };
            let Some(win) = windows.get(w) else { return Ok(String::new()) };
            Ok(match n {
                0 => win.lines.len().to_string(),
                n => win.lines.get(n - 1).cloned().unwrap_or_default(),
            })
        }
        _ => Err(CallError::Arguments(format!("${name}: wrong number of arguments"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_and_lookups() {
        let mut w = Windows::default();
        assert!(w.open("@Test", false).unwrap());
        assert!(!w.open("@test", true).unwrap());
        w.add("@TEST", "one".into());
        w.add("@test", "two".into());
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(ident(&w, "window", &s(&["@test"]), None).unwrap(), "@Test");
        assert_eq!(ident(&w, "window", &s(&["@nope"]), None).unwrap(), "");
        assert_eq!(ident(&w, "line", &s(&["@test", "0"]), None).unwrap(), "2");
        assert_eq!(ident(&w, "line", &s(&["@test", "2"]), None).unwrap(), "two");
        assert_eq!(ident(&w, "line", &s(&["@test", "3"]), None).unwrap(), "");
        w.clear("@test");
        assert_eq!(ident(&w, "line", &s(&["@test", "0"]), None).unwrap(), "0");
        assert!(w.close("@TEST").is_some());
        assert!(w.add("@test", "x".into()).is_none());
    }
}
