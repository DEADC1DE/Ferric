//! The `/play` queue: text files played to a channel or a nick, line by line, one request after
//! the other (`/play`, Play Central).
//!
//! A request keeps its lines, so the file may change or go away while it plays. The queue lives
//! in the timer table: the runtime plays one line per tick of its timer driver, when the delay of
//! the request has passed. Requests of a network that disconnects are dropped.

use std::time::{Duration, Instant};

use serde::Serialize;

use super::runtime::ScriptContext;

/// Requests in the queue at once.
pub(crate) const MAX_PLAYS: usize = 32;
/// The default delay between two lines when the command gives none.
pub(crate) const DEFAULT_DELAY_MS: u64 = 1000;
/// The shortest and the longest delay between two lines.
pub(crate) const MIN_DELAY_MS: u64 = 100;
pub(crate) const MAX_DELAY_MS: u64 = 3_600_000;
/// The most bytes of one sent line; longer lines are split.
pub(crate) const CHUNK_BYTES: usize = 400;
/// The most lines of one request.
pub(crate) const MAX_LINES: usize = 200_000;

/// How the lines of a request go out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum PlayKind {
    /// `/msg` (the default).
    Message,
    /// `-n`: `/notice`.
    Notice,
    /// `-c`: each line is a command, run in the window of the target.
    Command,
    /// `-s`: each line is a command, run in the status window; works offline.
    Status,
    /// `-a <alias>`: each line goes to the alias, with the target in front.
    Alias(String),
}

impl PlayKind {
    fn label(&self) -> String {
        match self {
            PlayKind::Message => "msg".into(),
            PlayKind::Notice => "notice".into(),
            PlayKind::Command => "commands".into(),
            PlayKind::Status => "status".into(),
            PlayKind::Alias(a) => format!("alias {a}"),
        }
    }
}

pub(crate) struct PlayJob {
    pub(crate) id: u64,
    pub(crate) network: Option<String>,
    /// The channel or nick. Empty for a `-s` play without one.
    pub(crate) target: String,
    /// The file as given, or `clipboard`.
    pub(crate) file: String,
    pub(crate) topic: Option<String>,
    pub(crate) kind: PlayKind,
    /// `-e`: also echo each line to the local window.
    pub(crate) echo: bool,
    pub(crate) delay: Duration,
    pub(crate) lines: Vec<String>,
    pub(crate) pos: usize,
    pub(crate) next_due: Instant,
    /// The context the request was made in, for command lines.
    pub(crate) context: ScriptContext,
}

/// One line that is due.
pub(crate) struct PlayStep {
    pub(crate) network: Option<String>,
    pub(crate) context: ScriptContext,
    pub(crate) target: String,
    pub(crate) kind: PlayKind,
    pub(crate) echo: bool,
    /// The line. A blank line only costs one delay.
    pub(crate) text: String,
}

/// A request as the interface shows it in Play Central.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PlayInfo {
    pub id: u64,
    pub network: Option<String>,
    pub target: String,
    pub file: String,
    pub topic: Option<String>,
    /// `msg`, `notice`, `commands`, `status` or `alias <name>`.
    pub kind: String,
    pub delay_ms: u64,
    /// Lines played so far, and all lines of the request.
    pub pos: usize,
    pub lines: usize,
    /// `playing` (the head of the queue), `queued`, or `paused` (the whole queue is paused).
    pub status: String,
}

#[derive(Default)]
pub(crate) struct PlayQueue {
    jobs: Vec<PlayJob>,
    paused: bool,
    next_id: u64,
    /// The clipboard text the interface handed over for the next `/play -b`.
    clipboard: Option<String>,
}

impl PlayQueue {
    pub(crate) fn is_active(&self) -> bool {
        !self.jobs.is_empty()
    }

    pub(crate) fn paused(&self) -> bool {
        self.paused
    }

    pub(crate) fn set_clipboard(&mut self, text: Option<String>) {
        self.clipboard = text;
    }

    pub(crate) fn take_clipboard(&mut self) -> Option<String> {
        self.clipboard.take()
    }

    /// Adds a request. A priority request goes to the head: the one playing waits for it.
    pub(crate) fn add(&mut self, mut job: PlayJob, priority: bool, now: Instant) -> Result<u64, String> {
        if job.lines.is_empty() {
            return Err("there is nothing to play".into());
        }
        if self.jobs.len() >= MAX_PLAYS {
            return Err(format!("the play queue is full ({MAX_PLAYS} requests)"));
        }
        self.next_id += 1;
        job.id = self.next_id;
        job.next_due = now;
        let id = job.id;
        if priority {
            self.jobs.insert(0, job);
        } else {
            self.jobs.push(job);
        }
        Ok(id)
    }

    /// The line that is due now, if any. The head of the queue plays; when it has no line left it
    /// is removed, and the next request starts after one delay of the finished one.
    pub(crate) fn step(&mut self, now: Instant) -> Option<PlayStep> {
        if self.paused {
            return None;
        }
        let (step, done, delay) = {
            let job = self.jobs.first_mut()?;
            if job.next_due > now {
                return None;
            }
            let text = job.lines.get(job.pos).cloned().unwrap_or_default();
            job.pos += 1;
            let step = PlayStep {
                network: job.network.clone(),
                context: job.context.clone(),
                target: job.target.clone(),
                kind: job.kind.clone(),
                echo: job.echo,
                text,
            };
            let done = job.pos >= job.lines.len();
            if !done {
                job.next_due = now + job.delay;
            }
            (step, done, job.delay)
        };
        if done {
            self.jobs.remove(0);
            if let Some(next) = self.jobs.first_mut() {
                next.next_due = next.next_due.max(now + delay);
            }
        }
        Some(step)
    }

    pub(crate) fn set_paused(&mut self, paused: bool, now: Instant) {
        self.paused = paused;
        if !paused {
            if let Some(head) = self.jobs.first_mut() {
                head.next_due = head.next_due.max(now);
            }
        }
    }

    /// Removes one request. True when it was there.
    pub(crate) fn stop(&mut self, id: u64) -> bool {
        let Some(at) = self.jobs.iter().position(|j| j.id == id) else {
            return false;
        };
        self.jobs.remove(at);
        true
    }

    /// `/play stop`: ends the request that plays and clears the queue.
    pub(crate) fn clear(&mut self) {
        self.jobs.clear();
    }

    /// Moves a request one place up or down. True when it moved.
    pub(crate) fn move_job(&mut self, id: u64, up: bool) -> bool {
        let Some(at) = self.jobs.iter().position(|j| j.id == id) else {
            return false;
        };
        let to = if up { at.checked_sub(1) } else { Some(at + 1).filter(|&n| n < self.jobs.len()) };
        let Some(to) = to else {
            return false;
        };
        self.jobs.swap(at, to);
        true
    }

    /// Changes the delay of a request by `delta_ms`, within the limits. True when it is there.
    pub(crate) fn adjust_delay(&mut self, id: u64, delta_ms: i64) -> bool {
        let Some(job) = self.jobs.iter_mut().find(|j| j.id == id) else {
            return false;
        };
        let ms = (job.delay.as_millis() as i64).saturating_add(delta_ms);
        job.delay = Duration::from_millis(ms.clamp(MIN_DELAY_MS as i64, MAX_DELAY_MS as i64) as u64);
        true
    }

    pub(crate) fn remove_network(&mut self, network: &str) {
        self.jobs.retain(|j| j.network.as_deref() != Some(network));
    }

    pub(crate) fn info(&self) -> Vec<PlayInfo> {
        self.jobs
            .iter()
            .enumerate()
            .map(|(i, j)| PlayInfo {
                id: j.id,
                network: j.network.clone(),
                target: j.target.clone(),
                file: j.file.clone(),
                topic: j.topic.clone(),
                kind: j.kind.label(),
                delay_ms: j.delay.as_millis() as u64,
                pos: j.pos,
                lines: j.lines.len(),
                status: if self.paused {
                    "paused"
                } else if i == 0 {
                    "playing"
                } else {
                    "queued"
                }
                .into(),
            })
            .collect()
    }
}

/// Which lines of the source a request plays.
#[derive(Default)]
pub(crate) struct Selection {
    /// `-t<topic>`: the lines under `[topic]`.
    pub(crate) topic: Option<String>,
    /// `-r`: one random line.
    pub(crate) random: bool,
    /// `-l<N>`: only line N.
    pub(crate) only: Option<usize>,
    /// `-f<N>`: from line N on.
    pub(crate) from: Option<usize>,
    /// `-x`: a first line that is a number is text.
    pub(crate) keep_first: bool,
}

/// The lines a request plays. With `-r`, `-l` or `-f`, a first line that is only a number is the
/// line count of the file and is not played, unless `-x` says it is text.
pub(crate) fn select(mut lines: Vec<String>, sel: &Selection, rng: &mut u64) -> Result<Vec<String>, String> {
    if let Some(topic) = &sel.topic {
        let header = format!("[{}]", topic.to_lowercase());
        let start = lines
            .iter()
            .position(|l| l.trim().to_lowercase() == header)
            .ok_or_else(|| format!("topic [{topic}] is not in the file"))?;
        let rest = &lines[start + 1..];
        let end = rest
            .iter()
            .position(|l| {
                let t = l.trim();
                t.starts_with('[') && t.ends_with(']')
            })
            .unwrap_or(rest.len());
        lines = rest[..end].to_vec();
    } else if (sel.random || sel.only.is_some() || sel.from.is_some()) && !sel.keep_first {
        let counts = lines.first().is_some_and(|l| {
            let t = l.trim();
            !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit())
        });
        if counts {
            lines.remove(0);
        }
    }
    if sel.random {
        let candidates: Vec<usize> = (0..lines.len()).filter(|&i| !lines[i].trim().is_empty()).collect();
        if candidates.is_empty() {
            return Err("there is no line to choose".into());
        }
        let pick = candidates[(super::text_funcs::next_u64(rng) % candidates.len() as u64) as usize];
        lines = vec![lines[pick].clone()];
    } else if let Some(n) = sel.only {
        let line = lines.get(n.wrapping_sub(1)).cloned().ok_or_else(|| format!("the file has no line {n}"))?;
        lines = vec![line];
    } else if let Some(n) = sel.from {
        let skip = n.saturating_sub(1).min(lines.len());
        lines.drain(..skip);
    }
    lines.truncate(MAX_LINES);
    Ok(lines)
}

/// Splits a text line into pieces of at most `max` bytes, at a space when one is near the end.
pub(crate) fn chunks(line: &str, max: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = line;
    while rest.len() > max {
        let mut cut = max;
        while !rest.is_char_boundary(cut) {
            cut -= 1;
        }
        if let Some(space) = rest[..cut].rfind(' ') {
            if space > cut / 2 {
                cut = space;
            }
        }
        out.push(rest[..cut].trim_end().to_string());
        rest = rest[cut..].trim_start();
    }
    out.push(rest.trim_end().to_string());
    out.retain(|c| !c.is_empty());
    out
}

/// `$pnick` in a command line: the nick or channel that is played to.
pub(crate) fn replace_pnick(line: &str, target: &str) -> String {
    let lower = line.to_ascii_lowercase();
    let mut out = String::with_capacity(line.len());
    let mut at = 0;
    while let Some(found) = lower[at..].find("$pnick") {
        out.push_str(&line[at..at + found]);
        out.push_str(target);
        at += found + "$pnick".len();
    }
    out.push_str(&line[at..]);
    out
}

/// Splits the words of a command, a `"quoted path"` staying one word without its quotes.
pub(crate) fn words(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = s.trim_start();
    while !rest.is_empty() {
        if let Some(q) = rest.strip_prefix('"') {
            if let Some(end) = q.find('"') {
                out.push(q[..end].to_string());
                rest = q[end + 1..].trim_start();
                continue;
            }
        }
        let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        out.push(rest[..end].to_string());
        rest = rest[end..].trim_start();
    }
    out
}
