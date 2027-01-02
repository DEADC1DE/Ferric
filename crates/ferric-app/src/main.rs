// Prevents additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, State, WindowEvent};
use tokio::sync::{mpsc, Mutex};

use ferric_core::server_list::ServerRow;
use ferric_core::server_store::ServerStore;
use ferric_core::{
    is_python_script, AppState, BlowEntry, BufferState, ConnectConfig,
    FishPrefs, IrcClient, IrcEvent, IrcPrefs, NetworkState, ScriptContent, ScriptError, ScriptFileInfo, ScriptStore,
};
use ferric_core::crypto::dh1080::{self, Dh1080Keypair, Dh1080Kind};
use ferric_core::debuglog::DebugLog;
use ferric_core::identd;
use ferric_core::logging::{format_server_time_ms, ChatLog};
use ferric_core::mrc::interp::{
    script_events, Effect, EchoTarget, MenuAddress, MenuNode, PlayInfo, RunResult, Runtime, ScriptContext, ScriptEvent,
    WindowEffect, WINDOW_KINDS,
};
use ferric_core::private_files::{private_dir, restrict_file};
use ferric_core::proxy::{ProxyConfig, ProxyKind};

mod python_runtime;
use python_runtime::{DialogOp, PythonRuntime};
mod script_irc;
use script_irc::{send_effects, SendBudget};
mod perf;
mod avatar;
use perf::{spawn_perf_logger, BackendPerfReport, PerfTelemetry};

#[derive(Clone)]
struct AppConfigPaths {
    blow_ini: PathBuf,
    connectd_mrc: PathBuf,
    /// Ferric project folder: logs\ and notes.txt live here.
    project_dir: PathBuf,
    app_config_dir: PathBuf,
}

impl AppConfigPaths {
    /// Folder the script editor works in: the folder of the loaded connectd.mrc (Scripts\).
    /// Falls back to the blow.ini folder if connectd.mrc has no parent.
    fn script_dir(&self) -> PathBuf {
        self.connectd_mrc
            .parent()
            .or_else(|| self.blow_ini.parent())
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."))
    }
}

fn push_unique(roots: &mut Vec<PathBuf>, path: Option<PathBuf>) {
    if let Some(path) = path {
        if !roots.contains(&path) {
            roots.push(path);
        }
    }
}

fn find_config_file(roots: &[PathBuf], names: &[&str]) -> Option<PathBuf> {
    roots.iter().find_map(|root| {
        names
            .iter()
            .map(|name| root.join(name))
            .find(|path| path.is_file())
    })
}

fn resolve_config_paths(
    app_handle: &tauri::AppHandle,
) -> Result<AppConfigPaths, Box<dyn std::error::Error>> {
    let config_dir = app_handle.path().app_config_dir()?;
    fs::create_dir_all(&config_dir)?;
    let override_config_dir = std::env::var_os("FERRIC_CONFIG_DIR").map(PathBuf::from);
    let preferred_config_dir = override_config_dir
        .clone()
        .unwrap_or_else(|| config_dir.clone());
    fs::create_dir_all(&preferred_config_dir)?;

    let executable_dir = std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf));

    // blow.ini: override, then the Ferric project folder, then the app config folder.
    // Never the working directory or parent folders, so a moved Ferric folder keeps
    // working and an old copy elsewhere is not picked up.
    let project_root = executable_dir.as_deref().map(|dir| {
        // Cargo layout target\release\app.exe: the project root is two levels up.
        if dir.ends_with("target/release") || dir.ends_with("target/debug") {
            dir.parent().and_then(Path::parent).unwrap_or(dir).to_path_buf()
        } else {
            dir.to_path_buf()
        }
    });
    let project_dir = project_root
        .clone()
        .unwrap_or_else(|| preferred_config_dir.clone());
    let mut blow_roots = Vec::new();
    push_unique(&mut blow_roots, override_config_dir.clone());
    push_unique(&mut blow_roots, project_root.clone());
    push_unique(&mut blow_roots, Some(config_dir.clone()));
    // With no blow.ini yet, the first save creates it in the project folder.
    let blow_ini = find_config_file(&blow_roots, &["blow.ini"]).unwrap_or_else(|| {
        project_root
            .clone()
            .unwrap_or_else(|| preferred_config_dir.clone())
            .join("blow.ini")
    });

    // connectd.mrc: same roots and order as blow.ini (override, project folder, app config).
    // It lives in the Scripts folder. Never the working directory, parent folders or resource
    // folder. A missing file defaults to Scripts\connectd.mrc in the project folder; the
    // Server manager creates it on the first save.
    let connectd_mrc = find_config_file(&blow_roots, &["Scripts/connectd.mrc", "connectd.mrc"])
        .unwrap_or_else(|| {
            let scripts_dir = project_root
                .unwrap_or_else(|| preferred_config_dir.clone())
                .join("Scripts");
            let _ = fs::create_dir_all(&scripts_dir);
            scripts_dir.join("connectd.mrc")
        });

    Ok(AppConfigPaths {
        blow_ini,
        connectd_mrc,
        project_dir,
        app_config_dir: preferred_config_dir,
    })
}

/// Shown, with the reason after it, when the FiSH keys are locked or cannot be read.
const FISH_KEYS_NOTICE: &str = "FiSH keys could not be loaded";

/// The FiSH keys from ferric.db. The app's own blow.ini is imported first (new keys only) and
/// deleted when all its keys are stored. A locked store or an error gives the line to show.
fn load_fish_keys(state: &AppSharedState) -> Result<HashMap<String, String>, String> {
    with_store(state, |s| {
        import_own_blow_ini(state, s)?;
        s.fish_key_map()
    })
    .map_err(|error| format!("{FISH_KEYS_NOTICE}: {error}"))
}

/// Imports the app's own blow.ini, if there is one: new keys only, then deletes the file when
/// every key of it is stored.
fn import_own_blow_ini(state: &AppSharedState, store: &mut ServerStore) -> Result<(), ferric_core::server_store::StoreError> {
    if state.paths.blow_ini.is_file() {
        store.import_blow_ini(&state.paths.blow_ini, true, false, true)?;
    }
    Ok(())
}

struct AppSharedState {
    app_state: Mutex<AppState>,
    clients: Mutex<HashMap<String, Arc<IrcClient>>>,
    connecting: Mutex<HashMap<String, u64>>,
    next_conn_id: AtomicU64,
    paths: AppConfigPaths,
    scripts: ScriptStore,
    script_runtime: Mutex<Runtime>,
    python_runtime: Mutex<PythonRuntime>,
    /// Send budget of the script IRC lines, per network. Never held across an await.
    script_budgets: std::sync::Mutex<HashMap<String, SendBudget>>,
    /// What each network needs to connect again after a lost connection. Memory only.
    reconnect: std::sync::Mutex<HashMap<String, ReconnectSpec>>,
    /// The server list and its passwords (`ferric.db`).
    server_store: std::sync::Mutex<ServerStore>,
    scripts_dirty: AtomicBool,
    exiting: AtomicBool,
    logging: std::sync::Mutex<LogSettings>,
    /// logs\connect-debug.log: connect steps, no secrets. On by default.
    debug_log: Arc<DebugLog>,
    identd: Mutex<Option<tokio::task::JoinHandle<()>>>,
    /// Pending DH1080 exchanges. Memory only. Never hold this lock across an await.
    dh_pending: std::sync::Mutex<DhPending>,
    /// Rate limit for incoming DH1080_INIT lines. Memory only.
    dh_init_rate: std::sync::Mutex<DhInitRate>,
    /// Cooldown for auto-initiated DH1080 exchanges. Memory only.
    auto_dh_cooldown: std::sync::Mutex<HashMap<(String, String), Instant>>,
    /// The Options setting "Allow self-signed certificates", as the UI last sent it. Every connect
    /// reads it. Starts on, which is the Options default.
    allow_self_signed: AtomicBool,
    /// Options > Connect: reconnect after a lost connection, how often, and how long to wait.
    reconnect_prefs: std::sync::Mutex<ReconnectPrefs>,
    /// Options > IRC: leave out the message of the day while connecting.
    skip_motd: AtomicBool,
    /// The Options setting "DH1080 key exchange on open". Starts on, which is the Options default.
    query_auto_keyx: AtomicBool,
    /// FiSH 10 switches. Shared with every connection so a menu change applies at once.
    fish_prefs: Arc<std::sync::Mutex<FishPrefs>>,
    /// The Options setting "Minimize to system tray".
    minimize_to_tray: AtomicBool,
    python_autoloaded: AtomicBool,
    pub perf: Arc<PerfTelemetry>,
}

/// Chat logging switches. Everything is off until `set_logging` turns it on. Lines go to a writer
/// thread (`LogWriter`), so a slow disk never holds an IRC task.
struct LogSettings {
    enabled: bool,
    writer: LogWriter,
    channel: bool,
    query: bool,
    status: bool,
    /// The folder the log files are in. Opening a window reads its log back from here.
    dir: PathBuf,
}

/// Lines that may wait for the disk. Past this, a line is dropped and counted: the queue never
/// grows without limit.
const LOG_QUEUE_LINES: usize = 4096;

/// Most waiting lines the writer thread takes at once.
const LOG_BATCH_LINES: usize = 1000;

struct LogJob {
    network: String,
    target: String,
    line: String,
}

/// Handle to the thread that appends log lines. Submitting never blocks.
struct LogWriter {
    tx: std::sync::mpsc::SyncSender<LogJob>,
    dropped: AtomicU64,
}

impl LogWriter {
    /// Starts the writer thread. It ends when the last handle is dropped.
    fn start(mut log: ChatLog) -> Self {
        let (tx, rx) = std::sync::mpsc::sync_channel::<LogJob>(LOG_QUEUE_LINES);
        log.set_enabled(true); // the on/off choice is made by `LogSettings`, before a line is queued
        let _ = std::thread::Builder::new()
            .name("ferric-log".into())
            .spawn(move || {
                // What is waiting goes out together, one write per file: opening the file for each
                // line is too slow for a burst. The sort keeps the order within a file.
                for first in &rx {
                    let mut batch = vec![first];
                    batch.extend(rx.try_iter().take(LOG_BATCH_LINES - 1));
                    batch.sort_by(|a, b| (&a.network, &a.target).cmp(&(&b.network, &b.target)));
                    for same in batch.chunk_by(|a, b| a.network == b.network && a.target == b.target) {
                        let _ = log.append_lines(&same[0].network, &same[0].target, same.iter().map(|job| job.line.as_str()));
                    }
                }
            });
        Self {
            tx,
            dropped: AtomicU64::new(0),
        }
    }

    /// Queues one line. A full queue, or a writer thread that did not start, drops it.
    fn submit(&self, network: &str, target: &str, line: &str) {
        let job = LogJob {
            network: network.to_string(),
            target: target.to_string(),
            line: line.to_string(),
        };
        if self.tx.try_send(job).is_err() {
            self.dropped.fetch_add(1, Ordering::Relaxed);
        }
    }
}

const MAX_NOTES_BYTES: usize = 64 * 1024;

/// Whether an own line typed into `target` may be logged. Nothing sent to a service, a bouncer module
/// or the status window is: a password there can stand anywhere in the line. In channels and queries
/// only a command and a mistyped credential command stay out.
fn own_line_loggable(target: &str, text: &str) -> bool {
    !takes_passwords(target) && !text.trim_start().starts_with('/') && !text.lines().any(is_credential_command)
}

/// The status window, IRC services (also as nick@server) and bouncer modules such as `*controlpanel`.
fn takes_passwords(target: &str) -> bool {
    !is_channel_name(target)
        && (target.eq_ignore_ascii_case("status")
            || target.starts_with('*')
            || target.find('@').is_some_and(|at| at > 0)
            || is_service_name(target))
}

fn is_service_name(nick: &str) -> bool {
    is_irc_service(nick) || nick.to_ascii_lowercase().ends_with("serv")
}

/// A line that begins with a credential command and as many arguments as that command takes, as in
/// "identify secret" or "msg nickserv identify secret". The upper limits let sentences through that
/// begin with such a word ("pass auf dich auf").
fn is_credential_command(line: &str) -> bool {
    let mut words = line.split_whitespace();
    while let Some(word) = words.next() {
        let word = word.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
        let max_args = match word.as_str() {
            "identify" | "password" | "register" | "recover" | "ghost" => usize::MAX,
            "auth" | "id" | "login" | "oper" | "regain" | "release" => 2,
            "pass" => 1,
            // What can stand in front of the command: "msg nickserv", "quote", "set".
            "msg" | "notice" | "query" | "quote" | "raw" | "set" | "ns" => continue,
            _ if is_service_name(&word) => continue,
            _ => return false,
        };
        return (1..=max_args).contains(&words.count());
    }
    false
}

fn format_log_line(sender: &str, text: &str, is_action: bool) -> String {
    if is_action {
        format!("* {} {}", sender, text)
    } else {
        format!("<{}> {}", sender, text)
    }
}

/// Sender, text, "is an action" and "is a notice" of a line in `format_log_line`'s form ("<nick> text"
/// or "* nick text"). Any other line is a notice.
fn split_log_line(text: &str) -> (&str, &str, bool, bool) {
    if let Some(rest) = text.strip_prefix("* ") {
        match rest.split_once(' ') {
            Some((nick, body)) => (nick, body, true, false),
            None => ("*", text, false, true),
        }
    } else if let Some(rest) = text.strip_prefix('<') {
        match rest.split_once("> ") {
            Some((nick, body)) => (nick, body, false, false),
            None => ("*", text, false, true),
        }
    } else {
        ("*", text, false, true)
    }
}

/// The chat message a log line stands for.
fn message_from_log_line(line: &ferric_core::logging::LoggedLine) -> ferric_core::state::ChatMessage {
    let (sender, body, is_action, is_notice) = split_log_line(&line.text);
    ferric_core::state::ChatMessage {
        id: 0,
        sender: sender.to_string(),
        text: body.to_string(),
        spans: Vec::new(),
        event: None,
        is_notice,
        is_action,
        is_encrypted: false,
        is_highlight: false,
        from_log: true,
        timestamp: line.secs * 1000,
        ..Default::default()
    }
}

fn is_channel_name(target: &str) -> bool {
    matches!(target.chars().next(), Some('#' | '&' | '+' | '!'))
}

#[derive(Clone, Copy)]
enum LogKind {
    Channel,
    Query,
    Status,
}

/// Append one line if logging is on and the flag for `kind` is set. Errors are
/// dropped on purpose: a full disk or a bad name must never stop the app.
fn log_line(state: &AppSharedState, network: &str, target: &str, line: &str, kind: LogKind) {
    // Key exchange lines carry public values; never write them.
    if line.to_ascii_uppercase().contains("DH1080_") {
        return;
    }
    let Ok(settings) = state.logging.lock() else {
        return;
    };
    let wanted = match kind {
        LogKind::Channel => settings.channel,
        LogKind::Query => settings.query,
        LogKind::Status => settings.status,
    };
    if settings.enabled && wanted {
        settings.writer.submit(network, &target.to_lowercase(), line);
    }
}

/// Events waiting between the connection tasks and the event loop. A full queue pauses
/// reading from that server and so bounds memory when it floods.
const EVENT_QUEUE: usize = 2048;

/// Logs an incoming event (own sends are logged in `record_own_message`).
fn log_incoming(state: &AppSharedState, own_nick: &str, event: &IrcEvent) {
    let addr = |address: &Option<String>| {
        address.as_deref().filter(|a| !a.is_empty()).map(|a| format!(" ({a})")).unwrap_or_default()
    };
    let rsn = |reason: &Option<String>| {
        reason.as_deref().filter(|r| !r.is_empty()).map(|r| format!(" ({r})")).unwrap_or_default()
    };
    match event {
        IrcEvent::Message {
            network,
            target,
            sender,
            text,
            is_notice,
            is_action,
            ..
        } => {
            // Our own lines come back from a bouncer or with echo-message. The same filter as the send
            // path applies, so a private line with a password in it is not written to the log.
            if sender.eq_ignore_ascii_case(own_nick) && !own_line_loggable(target, text) {
                return;
            }
            let line = format_log_line(sender, text, *is_action);
            if target == "status" {
                log_line(state, network, "status", &line, LogKind::Status);
            } else if is_channel_name(target) {
                log_line(state, network, target, &line, LogKind::Channel);
            } else if *is_notice {
                // Private notices (services, server) belong to status, not a query window.
                log_line(state, network, "status", &line, LogKind::Status);
            } else {
                // Our own private message, echoed back by a bouncer or echo-message, belongs to the
                // window of the person we sent it to, not to a window named after us.
                let peer = if sender.eq_ignore_ascii_case(own_nick) { target } else { sender };
                log_line(state, network, peer, &line, LogKind::Query);
            }
        }
        IrcEvent::Join { network, channel, nick, address, .. } => {
            let line = format!("*** {nick}{} has joined {channel}", addr(address));
            log_line(state, network, channel, &line, LogKind::Channel);
        }
        IrcEvent::Part { network, channel, nick, message, address } => {
            let line = format!("*** {nick}{} has left {channel}{}", addr(address), rsn(message));
            log_line(state, network, channel, &line, LogKind::Channel);
        }
        IrcEvent::Kick { network, channel, nick, by, reason } => {
            let line = format!("*** {nick} was kicked by {by}{}", rsn(reason));
            log_line(state, network, channel, &line, LogKind::Channel);
        }
        IrcEvent::Mode { network, target, by, modes, params } => {
            let who = by.as_deref().unwrap_or("*");
            let extra = if params.is_empty() { String::new() } else { format!(" {}", params.join(" ")) };
            let line = format!("*** {who} sets mode: {modes}{extra}");
            let kind = if is_channel_name(target) { LogKind::Channel } else { LogKind::Status };
            log_line(state, network, target, &line, kind);
        }
        IrcEvent::Topic { network, channel, topic, set_by } => {
            let line = match set_by {
                Some(by) => format!("*** {by} changes topic to '{topic}'"),
                None => format!("*** Topic is '{topic}'"),
            };
            log_line(state, network, channel, &line, LogKind::Channel);
        }
        IrcEvent::Quit { network, nick, message, address } => {
            let line = format!("*** {nick}{} has quit{}", addr(address), rsn(message));
            log_line(state, network, "status", &line, LogKind::Status);
        }
        IrcEvent::NickChange { network, old_nick, new_nick, .. } => {
            let line = format!("*** {old_nick} is now known as {new_nick}");
            log_line(state, network, "status", &line, LogKind::Status);
        }
        IrcEvent::Disconnected { network, reason } => {
            log_line(state, network, "status", &format!("*** Disconnected: {reason}"), LogKind::Status);
        }
        IrcEvent::Error { network, message } => {
            let line = format!("*** Error: {message}");
            log_line(state, network, "status", &line, LogKind::Status);
        }
        _ => {}
    }
}

/// Letters, digits, '-', '_', '.', at most 32 bytes. Empty is allowed (identd falls back).
fn valid_identd_username(name: &str) -> bool {
    name.len() <= 32
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn build_proxy(
    kind: Option<String>,
    host: Option<String>,
    port: Option<u16>,
    username: Option<String>,
) -> Result<Option<ProxyConfig>, String> {
    let host = match host.map(|h| h.trim().to_string()) {
        Some(h) if !h.is_empty() => h,
        _ => return Ok(None),
    };
    // The host goes into feed URLs and onto the connect line: only plain host characters.
    if !host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':')) {
        return Err("The proxy host may contain only letters, digits, dots, hyphens, underscores and colons".to_string());
    }
    let kind = match kind.as_deref().map(str::to_ascii_lowercase).as_deref() {
        Some("socks4") => ProxyKind::Socks4,
        Some("socks5") => ProxyKind::Socks5,
        Some("http") | Some("http_connect") => ProxyKind::HttpConnect,
        _ => return Err("Unknown proxy type (use socks4, socks5 or http)".to_string()),
    };
    let port = port
        .filter(|p| *p != 0)
        .ok_or_else(|| "Proxy port is required".to_string())?;
    Ok(Some(ProxyConfig {
        kind,
        host,
        port,
        username: username.filter(|u| !u.is_empty()),
    }))
}

async fn reserve_connection(state: &AppSharedState, network: &str) -> Option<u64> {
    let mut connecting = state.connecting.lock().await;
    let clients = state.clients.lock().await;
    if clients.contains_key(network) || connecting.contains_key(network) {
        return None;
    }
    let token = state.next_conn_id.fetch_add(1, Ordering::Relaxed);
    connecting.insert(network.to_string(), token);
    Some(token)
}

/// Stores a finished connection. A network closed while it was connecting has lost its
/// reservation; its client is shut down instead of being stored, and `false` is returned.
async fn store_connection(state: &AppSharedState, network: String, token: u64, client: Arc<IrcClient>) -> bool {
    let mut connecting = state.connecting.lock().await;
    if connecting.get(&network).copied() != Some(token) {
        client.shutdown();
        return false;
    }
    connecting.remove(&network);
    let mut clients = state.clients.lock().await;
    clients.insert(network, client);
    true
}

async fn release_connection(state: &AppSharedState, network: &str, token: u64) -> bool {
    let mut connecting = state.connecting.lock().await;
    if connecting.get(network).copied() == Some(token) {
        connecting.remove(network);
        true
    } else {
        false
    }
}

async fn remove_connection_if_current(
    state: &AppSharedState,
    network: &str,
    expected: &Arc<IrcClient>,
) {
    let mut clients = state.clients.lock().await;
    let is_current = clients
        .get(network)
        .map(|current| Arc::ptr_eq(current, expected))
        .unwrap_or(false);
    if is_current {
        clients.remove(network);
    }
}

/// Whether `expected` is still its network's connection: false once `close_network` has retired it or it
/// was shut down. Its late events must not re-create the closed network in the shared state. Both are
/// flags, so no client-map lock is taken per line.
async fn is_current_connection(expected: &Arc<IrcClient>) -> bool {
    !expected.is_retired() && !expected.is_shut_down()
}

/// Drops the network's client and removes it from the shared state. The UI sends QUIT first.
/// The blow.ini keys stay: there is no saved FiSH network name list to edit.
#[tauri::command]
async fn close_network(
    network: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    let removed = state.clients.lock().await.remove(&network);
    state.connecting.lock().await.remove(&network);
    // A closed network is not reconnected, not even by a try that is already waiting.
    if let Ok(mut specs) = state.reconnect.lock() {
        specs.remove(&network);
    }
    {
        let mut app_st = state.app_state.lock().await;
        app_st.remove_network(&network);
        app_st.mark_dirty();
    }
    if let Ok(mut pending) = state.dh_pending.lock() {
        pending.retain(|(net, _), _| net != &network);
    }
    // A closed network takes its online timers and its send budget with it.
    state.script_runtime.lock().await.remove_network_timers(&network);
    if let Ok(mut budgets) = state.script_budgets.lock() {
        budgets.remove(&network);
    }
    if let Some(client) = removed {
        // Not current from now on, so the event loop does not revive the network from its own
        // Disconnected event while the QUIT is still on its way.
        client.retire();
        retire_client(client);
    }
    Ok(())
}

/// How long a closed network's socket may stay open so a queued QUIT can still be sent.
const CLOSE_GRACE: Duration = Duration::from_secs(3);

/// Ends the connection tasks of a client that left the client map. Without this a closed
/// network whose server stays silent keeps its tasks, socket and event loop until exit.
fn retire_client(client: Arc<IrcClient>) {
    tokio::spawn(async move {
        tokio::time::sleep(CLOSE_GRACE).await;
        client.shutdown();
    });
}

/// Options > Connect > Retry: whether a lost connection is tried again, how many times, and the
/// seconds before each try. The count starts again once the server has registered a connection.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct ReconnectPrefs {
    enabled: bool,
    attempts: u32,
    delay_secs: u64,
}

impl Default for ReconnectPrefs {
    /// The Options defaults, until the UI sends its values.
    fn default() -> Self {
        Self { enabled: true, attempts: 10, delay_secs: 30 }
    }
}

impl ReconnectPrefs {
    /// Values from the Options page, kept in a sane range: 1 to 999 tries, 1 s to 1 hour apart.
    fn new(enabled: bool, attempts: u32, delay_secs: u64) -> Self {
        Self { enabled, attempts: attempts.clamp(1, 999), delay_secs: delay_secs.clamp(1, 3600) }
    }
}

fn reconnect_prefs(state: &AppSharedState) -> ReconnectPrefs {
    state.reconnect_prefs.lock().map(|p| *p).unwrap_or_default()
}

/// What a network needs to connect again: the settings of its last connect, and the tries its
/// current outage has used so far.
struct ReconnectSpec {
    config: ConnectConfig,
    proxy: Option<ProxyConfig>,
    proxy_password: Option<String>,
    attempts: u32,
    /// The user has been told in this outage that the FiSH keys are missing.
    keys_reported: bool,
    /// Counts up with each connect the user starts. A reconnect chain waiting from an earlier
    /// generation stops when it wakes, so only one chain runs per network.
    generation: u64,
}

/// What the next reconnect step does.
enum ReconnectStep {
    /// No settings for the network: it was closed, or it has connected again by hand.
    Stop,
    /// The tries are used up.
    GiveUp,
    Try {
        attempt: u32,
        config: ConnectConfig,
        proxy: Option<ProxyConfig>,
        proxy_password: Option<String>,
    },
}

/// Counts one more try for the network, for a chain of `generation`. Kept apart from the async code,
/// so the count can be tested.
fn next_reconnect_step(
    specs: &mut HashMap<String, ReconnectSpec>,
    network: &str,
    generation: u64,
    max_attempts: u32,
) -> ReconnectStep {
    let Some(spec) = specs.get_mut(network) else {
        return ReconnectStep::Stop;
    };
    if spec.generation != generation {
        return ReconnectStep::Stop;
    }
    if spec.attempts >= max_attempts {
        return ReconnectStep::GiveUp;
    }
    spec.attempts += 1;
    ReconnectStep::Try {
        attempt: spec.attempts,
        config: spec.config.clone(),
        proxy: spec.proxy.clone(),
        proxy_password: spec.proxy_password.clone(),
    }
}

/// Keeps what a reconnect needs from the connect that is starting. A new connect starts a new count
/// and a new generation, which ends a reconnect chain still waiting from an earlier connect. Returns
/// the generation of this connect.
fn remember_connect(
    state: &AppSharedState,
    config: &ConnectConfig,
    proxy: Option<ProxyConfig>,
    proxy_password: Option<String>,
) -> u64 {
    let Ok(mut specs) = state.reconnect.lock() else {
        return 0;
    };
    let generation = specs.get(&config.network).map_or(0, |spec| spec.generation + 1);
    specs.insert(
        config.network.clone(),
        ReconnectSpec { config: config.clone(), proxy, proxy_password, attempts: 0, keys_reported: false, generation },
    );
    generation
}

/// Reserves the network and remembers its settings before anything is tried, so a server that was never
/// reached is retried like a lost one. Returns the reservation and the generation; None when the network
/// is already connected or connecting.
async fn begin_connect(
    state: &AppSharedState,
    config: &ConnectConfig,
    proxy: Option<ProxyConfig>,
    proxy_password: Option<String>,
) -> Option<(u64, u64)> {
    let conn_token = reserve_connection(state, &config.network).await?;
    Some((conn_token, remember_connect(state, config, proxy, proxy_password)))
}

/// Whether a failed try gets a line: missing FiSH keys are reported once per outage, not on every try.
fn failure_is_news(specs: &mut HashMap<String, ReconnectSpec>, network: &str, error: &str) -> bool {
    match specs.get_mut(network) {
        Some(spec) if error.starts_with(FISH_KEYS_NOTICE) => !std::mem::replace(&mut spec.keys_reported, true),
        _ => true,
    }
}

/// Schedules the next try of the chain `generation` after a lost connection, the Options delay from now.
fn schedule_reconnect(state: Arc<AppSharedState>, app: tauri::AppHandle, network: String, generation: u64) {
    let delay = Duration::from_secs(reconnect_prefs(&state).delay_secs);
    tokio::spawn(async move {
        tokio::time::sleep(delay).await;
        reconnect_now(state, app, network, generation).await;
    });
}

/// One reconnect try. A failed try schedules the next one; a registered connection ends the outage.
async fn reconnect_now(state: Arc<AppSharedState>, app: tauri::AppHandle, network: String, generation: u64) {
    if state.exiting.load(Ordering::Relaxed) {
        return;
    }
    // Connected by hand while this try waited: that connection stays, and this chain ends without
    // counting a try against it.
    if state.clients.lock().await.contains_key(&network) {
        return;
    }
    let max_attempts = reconnect_prefs(&state).attempts;
    let step = match state.reconnect.lock() {
        Ok(mut specs) => next_reconnect_step(&mut specs, &network, generation, max_attempts),
        Err(_) => return,
    };
    let (attempt, config, proxy, proxy_password) = match step {
        ReconnectStep::Stop => return,
        ReconnectStep::GiveUp => {
            let text = format!("Giving up after {max_attempts} reconnect attempts. Connect again by hand.");
            reconnect_status(state.as_ref(), &app, &network, text).await;
            emit_outage(&app, &network, true);
            return;
        }
        ReconnectStep::Try { attempt, config, proxy, proxy_password } => (attempt, config, proxy, proxy_password),
    };
    reconnect_status(state.as_ref(), &app, &network, format!("Reconnect attempt {attempt} of {max_attempts}")).await;
    // Connected by hand while this try waited: that connection stays, and this chain ends.
    let Some(conn_token) = reserve_connection(state.as_ref(), &network).await else {
        return;
    };
    // A failure is reported there, and the next try follows from there.
    let _ = open_connection(state, app, network, conn_token, config, proxy, proxy_password, generation, true).await;
}

/// Connects `network` with the given settings and starts its event loop. `conn_token` comes from
/// reserve_connection and is released again when the connect fails. `generation` is the one of the
/// connect that started the chain this connection belongs to. A failure is shown in the status window and
/// goes the way of a lost connection; it is returned too, for the dialog. False: closed meanwhile.
async fn open_connection(
    state: Arc<AppSharedState>,
    app: tauri::AppHandle,
    network: String,
    conn_token: u64,
    config: ConnectConfig,
    proxy: Option<ProxyConfig>,
    proxy_password: Option<String>,
    generation: u64,
    keys_required: bool,
) -> Result<bool, String> {
    match start_client(&state, &network, conn_token, config, proxy, proxy_password, keys_required).await {
        Ok(Some((client, event_rx, keys_error))) => {
            if let Some(error) = keys_error {
                dh1080_status(&state, &app, &network, "", error).await;
            }
            spawn_event_loop(state, app, network, client, event_rx, generation);
            Ok(true)
        }
        Ok(None) => Ok(false),
        Err(error) => {
            let message = format!("Connection failed: {error}");
            let may_retry = !certificate_refused(&message);
            if state.reconnect.lock().is_ok_and(|mut specs| failure_is_news(&mut specs, &network, &error)) {
                let event = IrcEvent::Error { network: network.clone(), message };
                process_event(&state, Some(&app), &network, &event).await;
                emit_to_ui(&app, &event);
            }
            connection_ended(state, app, network, generation, may_retry);
            Err(error)
        }
    }
}

/// Checks the certificate, loads the FiSH keys and starts the connection. With `keys_required` nothing is
/// connected without the keys: keyed channels would be sent in plain text. Otherwise the reason comes back
/// with the client. None when the network was closed meanwhile.
async fn start_client(
    state: &AppSharedState,
    network: &str,
    conn_token: u64,
    mut config: ConnectConfig,
    proxy: Option<ProxyConfig>,
    proxy_password: Option<String>,
    keys_required: bool,
) -> Result<Option<(Arc<IrcClient>, mpsc::Receiver<IrcEvent>, Option<String>)>, String> {
    config.allow_self_signed = state.allow_self_signed.load(Ordering::Relaxed);
    config.skip_motd = state.skip_motd.load(Ordering::Relaxed);
    let started = async {
        pin_certificate(&state.paths, &mut config, proxy.as_ref(), proxy_password.as_deref()).await?;
        let (blow_keys, keys_error) = match load_fish_keys(state) {
            Ok(keys) => (keys, None),
            Err(error) if keys_required => return Err(error),
            Err(error) => (HashMap::new(), Some(error)),
        };
        let (event_tx, event_rx) = mpsc::channel::<IrcEvent>(EVENT_QUEUE);
        let mut client = IrcClient::new(config, event_tx);
        client.set_proxy(proxy, proxy_password);
        client.set_debug_log(Some(Arc::clone(&state.debug_log)));
        client.use_fish_prefs(Arc::clone(&state.fish_prefs));
        client.replace_fish_keys(blow_keys).await;
        client.connect().await?;
        Ok((Arc::new(client), event_rx, keys_error))
    }
    .await;
    match started {
        Ok((client, event_rx, keys_error)) => {
            let stored = store_connection(state, network.to_string(), conn_token, Arc::clone(&client)).await;
            Ok(stored.then_some((client, event_rx, keys_error)))
        }
        Err(error) if release_connection(state, network, conn_token).await => Err(error),
        Err(_) => Ok(None),
    }
}

/// The settings of a network's last connect, for connecting it again by hand. Starts its count of
/// reconnect tries over and a new generation, which ends a chain still waiting. Returns that
/// generation with the settings. None when this session has no settings for it.
fn remembered_settings(
    specs: &mut HashMap<String, ReconnectSpec>,
    network: &str,
) -> Option<(ConnectConfig, Option<ProxyConfig>, Option<String>, u64)> {
    let spec = specs.get_mut(network)?;
    spec.attempts = 0;
    spec.keys_reported = false;
    spec.generation += 1;
    Some((spec.config.clone(), spec.proxy.clone(), spec.proxy_password.clone(), spec.generation))
}

/// The toolbar plug for a network that is not connected: connects it with the settings of its last
/// connect. Returns false when this session has none for it, and the UI then asks for a server.
#[tauri::command]
async fn connect_remembered(
    network: String,
    state: State<'_, Arc<AppSharedState>>,
    app_handle: tauri::AppHandle,
) -> Result<bool, String> {
    if with_store(&state, |s| s.is_locked())? {
        return Err(ferric_core::server_store::StoreError::Locked.to_string());
    }
    // Reserved first: a new generation would end the retries of a try that is under way.
    let Some(conn_token) = reserve_connection(state.inner().as_ref(), &network).await else {
        return Err(format!("Network '{}' is already connected or connecting", network));
    };
    let settings = match state.reconnect.lock() {
        Ok(mut specs) => remembered_settings(&mut specs, &network),
        Err(_) => None,
    };
    let Some((config, proxy, proxy_password, generation)) = settings else {
        release_connection(state.inner().as_ref(), &network, conn_token).await;
        return Ok(false);
    };
    open_connection(Arc::clone(&state), app_handle, network, conn_token, config, proxy, proxy_password, generation, true).await?;
    Ok(true)
}

/// A line in the network's status window about the reconnect tries.
async fn reconnect_status(state: &AppSharedState, app: &tauri::AppHandle, network: &str, message: String) {
    let event = IrcEvent::Error { network: network.to_string(), message };
    state.app_state.lock().await.handle_event(&event);
    emit_to_ui(app, &event);
}

/// Tells the UI that a network is offline without the user having asked for it. `gave_up`: no
/// further try follows by itself.
fn emit_outage(app: &tauri::AppHandle, network: &str, gave_up: bool) {
    let _ = app.emit("network-outage", serde_json::json!({ "network": network, "gave_up": gave_up }));
}

/// Whether a connection that has ended was lost: neither closed nor replaced, and no QUIT was sent.
async fn connection_lost(client: &Arc<IrcClient>) -> bool {
    is_current_connection(client).await && !client.quit_sent()
}

/// Whether a "Connection failed" line says that the server's certificate was refused: it is not the pinned
/// one, or it fails the public authority check. Another try would only meet the same certificate.
fn certificate_refused(message: &str) -> bool {
    message.starts_with("Connection failed")
        && ["is not the pinned one", "invalid peer certificate"].iter().any(|reason| message.contains(reason))
}

/// What follows a lost connection or a failed connect: the next try, or the end of the tries.
fn connection_ended(state: Arc<AppSharedState>, app: tauri::AppHandle, network: String, generation: u64, may_retry: bool) {
    let retry = may_retry && reconnect_prefs(&state).enabled;
    emit_outage(&app, &network, !retry);
    if retry {
        schedule_reconnect(state, app, network, generation);
    }
}

/// Runs one connection's events through the app state and the UI until the connection ends. A lost
/// connection schedules a reconnect, and so does a connect that failed: that one ends the events
/// without a Disconnected. A refused certificate ends the tries.
fn spawn_event_loop(
    state: Arc<AppSharedState>,
    app: tauri::AppHandle,
    network: String,
    client: Arc<IrcClient>,
    mut event_rx: mpsc::Receiver<IrcEvent>,
    generation: u64,
) {
    tokio::spawn(async move {
        let mut refused = false;
        while let Some(event) = event_rx.recv().await {
            if !is_current_connection(&client).await {
                break;
            }
            if intercept_dh1080(state.as_ref(), &app, &client, &event).await {
                continue;
            }
            let disconnected = matches!(&event, IrcEvent::Disconnected { .. });
            refused |= matches!(&event, IrcEvent::Error { message, .. } if certificate_refused(message));
            process_event(state.as_ref(), Some(&app), &network, &event).await;
            emit_to_ui(&app, &event);
            if disconnected {
                break;
            }
        }
        remove_connection_if_current(state.as_ref(), &network, &client).await;
        if connection_lost(&client).await {
            connection_ended(state, app, network, generation, !refused);
        }
    });
}

#[tauri::command]
async fn connect_network(
    config: ConnectConfig,
    proxy_kind: Option<String>,
    proxy_host: Option<String>,
    proxy_port: Option<u16>,
    proxy_username: Option<String>,
    proxy_password: Option<String>,
    state: State<'_, Arc<AppSharedState>>,
    app_handle: tauri::AppHandle,
) -> Result<String, String> {
    let network_id = config.network.clone();
    let proxy = build_proxy(proxy_kind, proxy_host, proxy_port, proxy_username)?;
    let proxy_password = proxy_password.filter(|p| !p.is_empty());
    // A locked store hides the FiSH keys; connecting would send keyed channels in plain text.
    if with_store(&state, |s| s.is_locked())? {
        return Err(ferric_core::server_store::StoreError::Locked.to_string());
    }
    let Some((conn_token, generation)) = begin_connect(&state, &config, proxy.clone(), proxy_password.clone()).await else {
        return Err(format!("Network '{}' is already connected or connecting", network_id));
    };
    if !open_connection(Arc::clone(&state), app_handle, network_id.clone(), conn_token, config, proxy, proxy_password, generation, false).await? {
        return Err("The connection was closed while it was being set up".to_string());
    }
    Ok(format!("Connected to {}", network_id))
}

/// What connect-all did with one network, for the status windows.
#[derive(serde::Serialize)]
struct ConnectStart {
    network: String,
    host: String,
    port: u16,
    /// "started", "connecting" (already connecting), "connected" (already connected) or "disabled".
    outcome: &'static str,
}

#[tauri::command]
async fn load_connectd(
    proxy_kind: Option<String>,
    proxy_host: Option<String>,
    proxy_port: Option<u16>,
    proxy_username: Option<String>,
    proxy_password: Option<String>,
    state: State<'_, Arc<AppSharedState>>,
    app_handle: tauri::AppHandle,
) -> Result<Vec<ConnectStart>, String> {
    let proxy = build_proxy(proxy_kind, proxy_host, proxy_port, proxy_username)?;
    let proxy_password = proxy_password.filter(|p| !p.is_empty());

    let servers = with_store(&state, |store| {
        store.import_connectd(&state.paths.connectd_mrc)?;
        store.entries()
    })?;

    let mut net_ids = Vec::new();

    // Populate new networks while preserving live buffers on repeated loads.
    {
        let mut app_st = state.app_state.lock().await;
        for (place, s) in servers.iter().enumerate() {
            net_ids.push(s.network_id.clone());
            if !app_st.networks.contains_key(&s.network_id) {
                let mut buffers = BTreeMap::new();
                buffers.insert(
                    "status".to_string(),
                    BufferState {
                        name: "status".to_string(),
                        is_channel: false,
                        topic: Some(format!("Connecting to {}:{}...", s.host, s.port)),
                        users: BTreeMap::new(),
                        messages: Default::default(),
                        unread_count: 0,
                        highlight_count: 0,
                        topic_set_by: None,
                        topic_history: Vec::new(),
                        channel_flags: String::new(),
                        channel_key: None,
                        channel_limit: None,
                        bans: Vec::new(),
                        excepts: Vec::new(),
                        invites: Vec::new(),
                        messages_mode: String::new(),
                        lists_mode: String::new(),
                        ..Default::default()
                    },
                );

                app_st.networks.insert(
                    s.network_id.clone(),
                    NetworkState {
                        id: s.network_id.clone(),
                        server: s.host.clone(),
                        nick: s.nick.clone(),
                        connected: false,
                        active_buffer: "status".to_string(),
                        buffers,
                        label: s.label.clone(),
                        server_network: String::new(),
                        order: Some(place),
                        enabled: s.enabled,
                        caps: Vec::new(),
                        monitor_online: Vec::new(),
                        metadata: BTreeMap::new(),
                        bouncer_networks: BTreeMap::new(),
                        server_icon: None,
                        chathistory_max: 0,
                        msgreftypes: Vec::new(),
                    },
                );
            } else if let Some(net) = app_st.networks.get_mut(&s.network_id) {
                net.label = s.label.clone();
                net.order = Some(place);
                net.enabled = s.enabled;
            }
        }

        if app_st.active_network.is_none() && !net_ids.is_empty() {
            app_st.active_network = Some(net_ids[0].clone());
        }
        app_st.mark_dirty();
    }

    let mut pending_servers = Vec::new();
    let mut report = Vec::new();
    for server in servers {
        let (network, host, port) = (server.network_id.clone(), server.host.clone(), server.port);
        // A disabled server keeps its sidebar entry, shown as offline, but is not connected.
        if !server.enabled {
            report.push(ConnectStart { network, host, port, outcome: "disabled" });
            continue;
        }
        let config = ConnectConfig::from(server);
        match begin_connect(&state, &config, proxy.clone(), proxy_password.clone()).await {
            Some((conn_token, generation)) => {
                report.push(ConnectStart { network, host, port, outcome: "started" });
                pending_servers.push((config, conn_token, generation));
            }
            None => {
                let connected = state.clients.lock().await.contains_key(&network);
                let outcome = if connected { "connected" } else { "connecting" };
                report.push(ConnectStart { network, host, port, outcome });
            }
        }
    }

    // Launch each new network connection with a small stagger to avoid bouncer flood limits.
    for (idx, (config, conn_token, generation)) in pending_servers.into_iter().enumerate() {
        let (state, app, proxy, proxy_password) = (Arc::clone(&state), app_handle.clone(), proxy.clone(), proxy_password.clone());
        tokio::spawn(async move {
            if idx > 0 {
                tokio::time::sleep(tokio::time::Duration::from_millis(idx as u64 * 120)).await;
            }
            // A failure is shown in the status window.
            let _ = open_connection(state, app, config.network.clone(), conn_token, config, proxy, proxy_password, generation, false).await;
        });
    }

    Ok(report)
}

/// One message we sent, as state, the log and the UI record it.
struct SentLine<'a> {
    reply_to: Option<String>,
    network: &'a str,
    target: &'a str,
    nick: &'a str,
    /// The text as it is shown: a CTCP ACTION without its \x01 wrapper.
    text: String,
    is_action: bool,
    is_encrypted: bool,
}

/// Records a message we sent: state first, then the log, then the UI when `app` is given.
async fn record_own_message<R: tauri::Runtime>(state: &AppSharedState, app: Option<&tauri::AppHandle<R>>, sent: SentLine<'_>) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let event = IrcEvent::Message {
        sender_address: None,
        network: sent.network.to_string(),
        target: sent.target.to_string(),
        sender: sent.nick.to_string(),
        text: sent.text.clone(),
        spans: Vec::new(),
        is_notice: false,
        is_action: sent.is_action,
        is_encrypted: sent.is_encrypted,
        timestamp: now,
        sender_host: None,
        msgid: None,
        reply_to: sent.reply_to,
        is_bot: false,
    };
    state.app_state.lock().await.handle_event(&event);
    if own_line_loggable(sent.target, &sent.text) {
        let kind = if is_channel_name(sent.target) {
            LogKind::Channel
        } else {
            LogKind::Query
        };
        log_line(
            state,
            sent.network,
            sent.target,
            &format_log_line(sent.nick, &sent.text, sent.is_action),
            kind,
        );
    }
    if let Some(app) = app {
        let _ = app.emit("irc-event", &event);
    }
}

#[tauri::command]
async fn send_message(
    network: String,
    target: String,
    text: String,
    state: State<'_, Arc<AppSharedState>>,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    send_message_impl(network, target, text, state.inner().as_ref(), &app_handle).await
}

async fn send_message_impl<R: tauri::Runtime>(
    network: String,
    target: String,
    text: String,
    state: &AppSharedState,
    app_handle: &tauri::AppHandle<R>,
) -> Result<(), String> {
    if target.trim().eq_ignore_ascii_case("status") || target.trim().starts_with('@') {
        return Err("Not on a channel or query. Use /msg <nick> <text>.".to_string());
    }
    // The map lock covers the lookup only; the send and the logging below run without it.
    let client = state.clients.lock().await.get(&network).cloned();
    let Some(client) = client else {
        return Err(format!("Network '{}' not found", network));
    };
    let nick = client.current_nick();
    let (plain_text, is_enc) = client.send_privmsg(&target, &text).await?;
    // A CTCP ACTION (/me, the Slap item) echoes as an action, not as raw \x01 text.
    let action_body: Option<String> = plain_text
        .strip_prefix("\x01ACTION ")
        .and_then(|rest| rest.strip_suffix('\x01'))
        .map(str::to_string);
    let (plain_text, is_action) = match action_body {
        Some(body) => (body, true),
        None => (plain_text, false),
    };
    let sent = SentLine {
        reply_to: None,
        network: &network,
        target: &target,
        nick: &nick,
        text: plain_text,
        is_action,
        is_encrypted: is_enc,
    };
    record_own_message(state, Some(app_handle), sent).await;
    Ok(())
}

#[tauri::command]
async fn send_chat_lines(
    network: String, target: String, lines: Vec<String>, reply_to: Option<String>, multiline: Option<String>,
    state: State<'_, Arc<AppSharedState>>, app_handle: tauri::AppHandle,
) -> Result<(), String> {
    let client = state.clients.lock().await.get(&network).cloned().ok_or("Network not found")?;
    let nick = client.current_nick();
    let echoes = client.send_chat_lines(&target, &lines, reply_to.as_deref(), multiline.as_deref()).await?;
    for (text, is_encrypted) in echoes {
        record_own_message(&state, Some(&app_handle), SentLine {
            network: &network, target: &target, nick: &nick, text,
            is_action: false, is_encrypted, reply_to: reply_to.clone(),
        }).await;
    }
    Ok(())
}

/// The IRC reader drops our own TAGMSG echoes. Apply the same reaction
/// limits and snapshot handling as for incoming reactions after enqueueing.
#[tauri::command]
async fn send_reaction(
    network: String, target: String, msgid: String, emoji: String, remove: Option<bool>,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    if target.is_empty() || target.contains([' ', '\r', '\n', '\0', ',']) || target.starts_with(':')
        || emoji.len() > 64 || msgid.len() > 256
        || [&msgid, &emoji].iter().any(|tag| tag.is_empty() || tag.contains([';', ' ', '\\', '\r', '\n', '\0']))
    {
        return Err("Invalid reaction".into());
    }
    let is_remove = remove.unwrap_or(false);
    let client = state.clients.lock().await.get(&network).cloned().ok_or("Network not found")?;
    let nick = client.current_nick();
    if is_remove {
        client.send_raw(&format!("@+draft/unreact={emoji};+draft/reply={msgid} TAGMSG {target}"))?;
        state.app_state.lock().await.handle_event(&IrcEvent::ReactionRemove {
            network, target, nick, emoji, reply_to: msgid,
        });
    } else {
        client.send_raw(&format!("@+react={emoji};+draft/reply={msgid} TAGMSG {target}"))?;
        state.app_state.lock().await.handle_event(&IrcEvent::Reaction {
            network, target, nick, emoji, reply_to: msgid, timestamp: 0,
        });
    }
    Ok(())
}

#[tauri::command]
async fn redact_message(
    network: String, target: String, msgid: String, reason: Option<String>,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    if target.is_empty() || target.contains([' ', '\r', '\n', '\0', ',']) || target.starts_with(':')
        || msgid.is_empty() || msgid.len() > 256 || msgid.contains([';', ' ', '\\', '\r', '\n', '\0'])
    {
        return Err("Invalid redaction".into());
    }
    let clean_reason = reason
        .map(|r| r.chars().filter(|c| !matches!(c, '\r' | '\n' | '\0')).collect::<String>().trim().to_string())
        .filter(|r| !r.is_empty());
    let client = state.clients.lock().await.get(&network).cloned().ok_or("Network not found")?;
    let line = match clean_reason {
        Some(r) => format!("REDACT {target} {msgid} :{r}"),
        None => format!("REDACT {target} {msgid}"),
    };
    client.send_irc_line(&line).await
}

#[tauri::command]
async fn load_older_chathistory(
    network: String, buffer: String, limit: Option<usize>,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<bool, String> {
    let raw = {
        let app_st = state.app_state.lock().await;
        let Some(net) = app_st.networks.get(&network) else { return Ok(false); };
        let key = buffer.to_lowercase();
        let Some(buf) = net.buffers.get(&key) else { return Ok(false); };
        if !net.connected || key == "status" || buf.history_exhausted {
            return Ok(false);
        }
        let has_ch = net.caps.iter().any(|c| c == "chathistory" || c == "draft/chathistory");
        if !has_ch {
            return Ok(false);
        }
        let max_req = if net.chathistory_max > 0 { net.chathistory_max.min(100) } else { 50 };
        let count = limit.unwrap_or(50).clamp(1, max_req);
        let prefer_ts = net.msgreftypes.first().is_some_and(|t| t == "timestamp");
        let oldest_msgid = buf.messages.iter().find_map(|m| m.msgid.as_ref().filter(|id| !id.is_empty()).cloned());
        let oldest_ts = buf.messages.iter().find(|m| !m.from_log && m.timestamp > 0).map(|m| m.timestamp);
        let selector = if !prefer_ts {
            oldest_msgid.map(|id| format!("msgid={id}")).or_else(|| oldest_ts.map(|ts| format!("timestamp={}", format_server_time_ms(ts))))
        } else {
            oldest_ts.map(|ts| format!("timestamp={}", format_server_time_ms(ts))).or_else(|| oldest_msgid.map(|id| format!("msgid={id}")))
        }.unwrap_or_else(|| "*".to_string());
        if selector == "*" {
            format!("CHATHISTORY LATEST {} * {count}", buf.name)
        } else {
            format!("CHATHISTORY BEFORE {} {selector} {count}", buf.name)
        }
    };
    if let Some(client) = state.clients.lock().await.get(&network).cloned() {
        client.send_irc_line(&raw).await?;
        Ok(true)
    } else {
        Ok(false)
    }
}

#[derive(Debug, Clone, serde::Serialize)]
struct GlobalSearchHit {
    network: String,
    buffer: String,
    sender: String,
    text: String,
    timestamp: u64,
    from_disk: bool,
}

/// What a search looks for, the same for open windows and log files. All texts are lowercase.
struct SearchFilter {
    query: String,
    sender: String,
    links: bool,
    mentions: bool,
}

impl SearchFilter {
    fn accepts(&self, sender: &str, text: &str, highlight: bool, own: &str) -> bool {
        let (sender, text) = (sender.to_lowercase(), text.to_lowercase());
        (self.query.is_empty() || text.contains(&self.query) || sender.contains(&self.query))
            && sender.contains(&self.sender)
            && (!self.links || text.contains("https://") || text.contains("http://"))
            && (!self.mentions || highlight || (!own.is_empty() && text.contains(own)))
    }
}

#[tauri::command]
async fn search_all_history(
    query: String,
    network: Option<String>,
    buffer: Option<String>,
    sender: Option<String>,
    links_only: Option<bool>,
    mentions_only: Option<bool>,
    limit: Option<usize>,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<Vec<GlobalSearchHit>, String> {
    let filter = SearchFilter {
        query: query.trim().to_lowercase(),
        sender: sender.unwrap_or_default().trim().to_lowercase(),
        links: links_only.unwrap_or(false),
        mentions: mentions_only.unwrap_or(false),
    };
    let max_hits = limit.unwrap_or(100).clamp(1, 200);
    let mut hits: Vec<GlobalSearchHit> = Vec::new();
    let mut own_nicks: HashMap<String, String> = HashMap::new();
    let same_name = |a: &str, b: &str| a.eq_ignore_ascii_case(b) || a.to_lowercase() == b.to_lowercase();

    {
        let app_st = state.app_state.lock().await;
        for (net_id, net) in &app_st.networks {
            if let Some(ref nf) = network {
                if !nf.is_empty() && !same_name(net_id, nf) {
                    continue;
                }
            }
            let own = net.nick.to_lowercase();
            own_nicks.insert(net_id.to_lowercase(), own.clone());
            for (buf_key, buf) in &net.buffers {
                if let Some(ref bf) = buffer {
                    if !bf.is_empty() && !same_name(buf_key, bf) && !same_name(&buf.name, bf) {
                        continue;
                    }
                }
                // Newest first, at most `max_hits` per window, so one busy window cannot crowd out the rest.
                hits.extend(
                    buf.messages
                        .iter()
                        .rev()
                        .filter(|msg| !msg.redacted && filter.accepts(&msg.sender, &msg.text, msg.is_highlight, &own))
                        .take(max_hits)
                        .map(|msg| GlobalSearchHit {
                            network: net_id.clone(),
                            buffer: buf.name.clone(),
                            sender: msg.sender.clone(),
                            text: msg.text.clone(),
                            timestamp: msg.timestamp,
                            from_disk: false,
                        }),
                );
            }
        }
    }

    let log_dir = state.logging.lock().map(|s| s.dir.clone()).ok();
    if let Some(dir) = log_dir {
        let nf = network.clone();
        // The log files have lowercase names.
        let bf = buffer.map(|b| b.to_lowercase());
        let disk_hits = tokio::task::spawn_blocking(move || {
            let keep = |net: &str, line: &str| {
                let (sender, body, ..) = split_log_line(line);
                let own = own_nicks.get(&net.to_lowercase()).map_or("", String::as_str);
                filter.accepts(sender, body, false, own)
            };
            ChatLog::new(dir).search_logs(keep, nf.as_deref(), bf.as_deref(), max_hits).unwrap_or_default()
        }).await.unwrap_or_default();

        for dh in disk_hits {
            let ts = dh.secs * 1000;
            let dup = hits.iter().any(|h| {
                (h.timestamp / 1000) == dh.secs
                    && same_name(&h.network, &dh.network)
                    && same_name(&h.buffer, &dh.target)
                    && dh.text.contains(&h.text.replace('\n', " "))
            });
            if !dup {
                hits.push(GlobalSearchHit {
                    network: dh.network,
                    buffer: dh.target,
                    sender: String::new(),
                    text: dh.text,
                    timestamp: ts,
                    from_disk: true,
                });
            }
        }
    }

    hits.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));
    hits.truncate(max_hits);
    Ok(hits)
}

#[tauri::command]
async fn send_raw(
    network: String,
    raw: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    let client = state.clients.lock().await.get(&network).cloned();
    if let Some(client) = client {
        client.send_irc_line(&raw).await?;
        Ok(())
    } else {
        Err(format!("Network '{}' not found", network))
    }
}

/// The Options > IRC switches the state and the event loop act on (invite, rejoin, show in active).
#[tauri::command]
async fn set_irc_prefs(prefs: IrcPrefs, state: State<'_, Arc<AppSharedState>>) -> Result<(), String> {
    state.app_state.lock().await.irc_prefs = prefs;
    Ok(())
}

/// The Ignore entries of the address book. A sender they match raises no unread or highlight count.
#[tauri::command]
async fn set_ignore_rules(rules: Vec<ferric_core::IgnoreRule>, state: State<'_, Arc<AppSharedState>>) -> Result<(), String> {
    state.app_state.lock().await.set_ignore_rules(rules);
    Ok(())
}

/// The JOIN line for a channel, with its key when one is known.
fn join_line(channel: &str, key: Option<&str>) -> String {
    match key.filter(|k| !k.is_empty()) {
        Some(key) => format!("JOIN {channel} {key}"),
        None => format!("JOIN {channel}"),
    }
}

/// The JOIN lines an Options > IRC switch asks for after `event` has been applied to `app_st`:
/// rejoin open channels on connect, join a channel we were invited to, rejoin a channel we were
/// kicked from. Empty when no switch applies.
fn rejoin_lines(app_st: &AppState, network: &str, event: &IrcEvent) -> Vec<String> {
    let prefs = app_st.irc_prefs;
    match event {
        IrcEvent::Connected { .. } if prefs.rejoin_on_connect => app_st
            .rejoin_channels(network)
            .iter()
            .map(|(channel, key)| join_line(channel, key.as_deref()))
            .collect(),
        IrcEvent::Invite { channel, .. } if prefs.auto_join_on_invite => vec![join_line(channel, None)],
        IrcEvent::Kick { channel, nick, .. } if prefs.rejoin_when_kicked => {
            let net = app_st.networks.get(network);
            if net.is_some_and(|n| nick.eq_ignore_ascii_case(&n.nick)) {
                let key = net.and_then(|n| n.buffers.get(&channel.to_lowercase())).and_then(|b| b.channel_key.clone());
                vec![join_line(channel, key.as_deref())]
            } else {
                Vec::new()
            }
        }
        _ => Vec::new(),
    }
}

/// The FiSH 10 switches. Every open connection reads the same value.
#[tauri::command]
fn set_fish_prefs(prefs: FishPrefs, state: State<'_, Arc<AppSharedState>>) {
    if let Ok(mut slot) = state.fish_prefs.lock() {
        *slot = prefs.normalized();
    }
}

/// The Options setting for self-signed certificates. Applied to every connect from now on.
#[tauri::command]
fn set_allow_self_signed(value: bool, state: State<'_, Arc<AppSharedState>>) {
    state.allow_self_signed.store(value, Ordering::Relaxed);
}

/// Options > Connect > Retry. A chain already waiting uses the new values from its next try on.
#[tauri::command]
fn set_reconnect_prefs(enabled: bool, attempts: u32, delay_secs: u64, state: State<'_, Arc<AppSharedState>>) {
    if let Ok(mut prefs) = state.reconnect_prefs.lock() {
        *prefs = ReconnectPrefs::new(enabled, attempts, delay_secs);
    }
}

/// Options > IRC "Skip MOTD on connect". Applied to every connect from now on.
#[tauri::command]
fn set_skip_motd(value: bool, state: State<'_, Arc<AppSharedState>>) {
    state.skip_motd.store(value, Ordering::Relaxed);
}

/// The Options setting for auto DH1080 key exchange on opening queries.
#[tauri::command]
fn set_query_auto_keyx(value: bool, state: State<'_, Arc<AppSharedState>>) {
    state.query_auto_keyx.store(value, Ordering::Relaxed);
}

/// The Options setting for switching to a newly opened incoming query window.
#[tauri::command]
async fn set_query_focus_on_open(value: bool, state: State<'_, Arc<AppSharedState>>) -> Result<(), String> {
    state.app_state.lock().await.set_focus_new_query(value);
    Ok(())
}

/// What the UI last asked for. The closure reads this when it runs, so a restore that
/// arrives before the queued WebView2 call still applies the newer level.
static WEBVIEW_MEMORY_DESIRED_LOW: AtomicBool = AtomicBool::new(false);
/// The level WebView2 actually accepted. Stays unchanged when the call fails, so the next
/// minimize or restore tries again.
static WEBVIEW_MEMORY_APPLIED_LOW: AtomicBool = AtomicBool::new(false);
static WEBVIEW_MEMORY_UNSUPPORTED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "windows")]
fn set_webview_low_memory(window: &tauri::WebviewWindow, low: bool) {
    WEBVIEW_MEMORY_DESIRED_LOW.store(low, Ordering::Relaxed);
    if WEBVIEW_MEMORY_UNSUPPORTED.load(Ordering::Relaxed) {
        return;
    }
    if WEBVIEW_MEMORY_APPLIED_LOW.load(Ordering::Relaxed) == low {
        return;
    }
    let _ = window.with_webview(move |webview| {
        if WEBVIEW_MEMORY_UNSUPPORTED.load(Ordering::Relaxed) {
            return;
        }
        let low = WEBVIEW_MEMORY_DESIRED_LOW.load(Ordering::Relaxed);
        if WEBVIEW_MEMORY_APPLIED_LOW.load(Ordering::Relaxed) == low {
            return;
        }
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;
        unsafe {
            let Ok(core) = webview.controller().CoreWebView2() else {
                return;
            };
            let Ok(core19) = core.cast::<ICoreWebView2_19>() else {
                WEBVIEW_MEMORY_UNSUPPORTED.store(true, Ordering::Relaxed);
                return;
            };
            let level = if low {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            };
            if core19.SetMemoryUsageTargetLevel(level).is_ok() {
                WEBVIEW_MEMORY_APPLIED_LOW.store(low, Ordering::Relaxed);
            }
        }
    });
}

#[cfg(not(target_os = "windows"))]
fn set_webview_low_memory(_window: &tauri::WebviewWindow, low: bool) {
    WEBVIEW_MEMORY_DESIRED_LOW.store(low, Ordering::Relaxed);
    WEBVIEW_MEMORY_APPLIED_LOW.store(low, Ordering::Relaxed);
}

/// WebView2's own find bar (Ctrl+F and its options menu) cannot be styled.
/// The app draws its own. Other browser shortcuts such as reload and print go with it.
#[cfg(target_os = "windows")]
fn disable_browser_find(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
        use windows_core::Interface;
        unsafe {
            let Ok(core) = webview.controller().CoreWebView2() else {
                return;
            };
            let Ok(settings) = core.Settings() else {
                return;
            };
            if let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() {
                let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
            }
        }
    });
}

#[cfg(not(target_os = "windows"))]
fn disable_browser_find(_window: &tauri::WebviewWindow) {}

fn restore_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        set_webview_low_memory(&window, false);
        let _ = window.unminimize();
        let _ = window.set_skip_taskbar(false);
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// The tray menu. The labels come from the interface so they follow its language.
fn build_tray_menu(
    app: &tauri::AppHandle,
    show_label: &str,
    quit_label: &str,
) -> Result<tauri::menu::Menu<tauri::Wry>, String> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder};

    let show_item = MenuItemBuilder::with_id("show", show_label)
        .build(app)
        .map_err(|e| e.to_string())?;
    let quit_item = MenuItemBuilder::with_id("quit", quit_label)
        .build(app)
        .map_err(|e| e.to_string())?;
    MenuBuilder::new(app)
        .items(&[&show_item, &quit_item])
        .build()
        .map_err(|e| e.to_string())
}

/// Whether the desktop shows tray icons now. Waits at most half a second for the answer, on a
/// thread of its own because D-Bus may not answer at all.
/// shortcut: a panel with only the old XEmbed tray counts as none, ask X11 for its owner if needed.
#[cfg(target_os = "linux")]
fn tray_host_present() -> bool {
    use gtk::gio;
    use gtk::glib::variant::ToVariant;
    const WATCHER: &str = "org.kde.StatusNotifierWatcher";
    let limit = Duration::from_millis(500);
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let answer = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE).and_then(|bus| {
            bus.call_sync(
                Some(WATCHER),
                "/StatusNotifierWatcher",
                "org.freedesktop.DBus.Properties",
                "Get",
                Some(&(WATCHER, "IsStatusNotifierHostRegistered").to_variant()),
                None,
                gio::DBusCallFlags::NO_AUTO_START,
                limit.as_millis() as i32,
                gio::Cancellable::NONE,
            )
        });
        let _ = tx.send(answer.is_ok_and(|v| v.get::<(gtk::glib::Variant,)>().and_then(|(v,)| v.get()) == Some(true)));
    });
    rx.recv_timeout(limit).unwrap_or(false)
}

/// Why this desktop cannot take a tray icon, as a code the interface translates. Runs on the main
/// thread, as GTK demands.
#[cfg(target_os = "linux")]
fn tray_problem(at_start: bool) -> Option<&'static str> {
    use gtk::gdk::prelude::*;
    // GTK does not report a minimised window on Wayland.
    if gtk::gdk::Display::default().is_some_and(|display| display.backend().is_wayland()) {
        return Some("TRAY_WAYLAND");
    }
    // The tray crate panics when none of these can be loaded. The library stays loaded: GTK types
    // it may have registered must not point into unloaded code.
    let found = [
        "libayatana-appindicator3.so.1",
        "libappindicator3.so.1",
        "libayatana-appindicator3.so",
        "libappindicator3.so",
    ]
    .into_iter()
    .any(|name| unsafe { libloading::Library::new(name) }.map(std::mem::forget).is_ok());
    if !found {
        return Some("TRAY_NO_LIBRARY");
    }
    // With autostart Ferric can be there before the tray is. The icon appears once the tray does,
    // and the minimise event asks again before it hides the window.
    (!at_start && !tray_host_present()).then_some("TRAY_NO_HOST")
}

/// Hides the minimised window; the tray icon brings it back.
fn hide_to_tray(window: &tauri::Window) {
    let _ = window.set_skip_taskbar(true);
    let _ = window.hide();
}

/// `show_label` and `quit_label` are the tray menu texts in the interface language; they default
/// to English. Calling this again with new labels while the tray exists updates its menu.
#[tauri::command]
fn set_minimize_to_tray(
    app: tauri::AppHandle,
    value: bool,
    show_label: Option<String>,
    quit_label: Option<String>,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    state.minimize_to_tray.store(value, Ordering::Relaxed);
    let result = update_tray(app, value, show_label, quit_label);
    if result.is_err() {
        // Without an icon a hidden window could not be brought back.
        state.minimize_to_tray.store(false, Ordering::Relaxed);
    }
    result
}

fn update_tray(
    app: tauri::AppHandle,
    value: bool,
    show_label: Option<String>,
    quit_label: Option<String>,
) -> Result<(), String> {
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    // The interface sends the saved option once at start.
    #[cfg(target_os = "linux")]
    let at_start = {
        static CALLED: AtomicBool = AtomicBool::new(false);
        !CALLED.swap(true, Ordering::Relaxed)
    };
    if value {
        let show_label = show_label.unwrap_or_else(|| "Show Ferric".to_string());
        let quit_label = quit_label.unwrap_or_else(|| "Quit".to_string());
        if let Some(tray) = app.tray_by_id("main") {
            let menu = build_tray_menu(&app, &show_label, &quit_label)?;
            return tray.set_menu(Some(menu)).map_err(|e| e.to_string());
        }
        #[cfg(target_os = "linux")]
        if let Some(problem) = tray_problem(at_start) {
            return Err(problem.to_string());
        }
        let menu = build_tray_menu(&app, &show_label, &quit_label)?;

        let mut builder = TrayIconBuilder::with_id("main")
            .tooltip("Ferric")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, event| match event.id().as_ref() {
                "show" => restore_main_window(app),
                "quit" => {
                    if let Some(state) = app.try_state::<Arc<AppSharedState>>() {
                        if state.scripts_dirty.load(Ordering::SeqCst) {
                            restore_main_window(app);
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.emit("script-close-requested", ());
                            }
                        } else if !state.exiting.load(Ordering::SeqCst) {
                            let state = state.inner().clone();
                            let handle = app.clone();
                            tauri::async_runtime::spawn(finish_exit(state, handle));
                        }
                    } else {
                        app.exit(0);
                    }
                }
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    restore_main_window(tray.app_handle());
                }
            });
        if let Some(icon) = app.default_window_icon() {
            builder = builder.icon(icon.clone());
        }
        builder.build(&app).map_err(|e| e.to_string())?;
    } else {
        restore_main_window(&app);
        let _ = app.remove_tray_by_id("main");
    }
    Ok(())
}

#[tauri::command]
async fn set_python_settings(
    app: tauri::AppHandle,
    enabled: bool,
    path: Option<String>,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    let mut autoload_results = Vec::new();
    {
        let mut py = state.python_runtime.lock().await;
        let path_changed = py.set_custom_python_path(path);
        let enabled_changed = py.set_enabled(enabled);
        if !enabled {
            state.python_autoloaded.store(false, Ordering::SeqCst);
        } else {
            let already_loaded = state.python_autoloaded.swap(true, Ordering::SeqCst);
            if !already_loaded || path_changed || enabled_changed {
                let script_dir = state.paths.script_dir();
                for name in read_loaded_list(&script_dir) {
                    if is_python_script(&name) {
                        if let Ok(script) = state.scripts.read(&name) {
                            if let Ok((notices, mut run_result)) = py.load(&name, &script.content).await {
                                run_result.notices.extend(notices);
                                autoload_results.push(run_result);
                            }
                        }
                    }
                }
            }
        }
        let ops = py.take_dialog_ops();
        drop(py);
        emit_dialog_ops(Some(&app), ops);
    }

    if !autoload_results.is_empty() {
        let net = state.app_state.lock().await.active_network.clone();
        if let Some(net) = net {
            for run_result in &autoload_results {
                deliver_script_result(state.as_ref(), Some(&app), &net, "status", run_result).await;
            }
        }
    }
    Ok(())
}

fn tls_pins_path(paths: &AppConfigPaths) -> std::path::PathBuf {
    paths.connectd_mrc.with_file_name("ferric-tls-pins.txt")
}

/// Entry in `ferric-tls-pins.txt` for a server with a certificate from a public authority.
const TLS_PUBLIC_CA: &str = "ca";
/// Prefix of a pinned fingerprint that was saved after the public authority check failed. A bare
/// fingerprint comes from a version that pinned without that check and is looked at once more.
const TLS_SELF_PIN: &str = "self:";

/// What to do with a server, from its entry in the pins file and, when the entry does not decide
/// it, from a look at its certificate (fingerprint, passes the public authority check). Returns
/// the fingerprint to require, none for the normal check, and the entry to save.
fn tls_trust(stored: Option<&str>, probed: Option<(&str, bool)>) -> (Option<String>, Option<String>) {
    match (stored, probed) {
        (Some(TLS_PUBLIC_CA), _) => (None, None),
        (Some(entry), _) if entry.starts_with(TLS_SELF_PIN) => (Some(entry[TLS_SELF_PIN.len()..].to_string()), None),
        (_, Some((_, true))) => (None, Some(TLS_PUBLIC_CA.to_string())),
        // An older pin stays as it is, whatever the server shows now.
        (Some(old), Some(_)) => (Some(old.to_string()), Some(format!("{TLS_SELF_PIN}{old}"))),
        (Some(old), None) => (Some(old.to_string()), None),
        (None, Some((new, false))) => (Some(new.to_string()), Some(format!("{TLS_SELF_PIN}{new}"))),
        (None, None) => (None, None),
    }
}

/// Trust on first use, for self-signed certificates only. A server whose certificate passes the
/// public authority check is remembered as such, and later connects require that check. Any other
/// certificate is pinned by its fingerprint, so a changed one is refused by the handshake.
async fn trust_on_first_use(
    paths: &AppConfigPaths,
    host: &str,
    port: u16,
    proxy: Option<&ProxyConfig>,
    proxy_password: Option<&str>,
) -> Result<Option<String>, String> {
    let pins_path = tls_pins_path(paths);
    let key = ferric_core::tls_pin_key(host, port);
    let pins = ferric_core::load_tls_pins(&pins_path);
    let stored = pins.get(&key).map(String::as_str);
    let decided = stored.is_some_and(|entry| entry == TLS_PUBLIC_CA || entry.starts_with(TLS_SELF_PIN));
    let probed = if decided {
        None
    } else {
        let via = proxy.map(|cfg| (cfg, proxy_password));
        match ferric_core::connection::client::probe_tls_certificate(host, port, via).await {
            Ok(seen) => Some(seen),
            // With an older pin the connect can go on; the handshake checks it.
            Err(_) if stored.is_some() => None,
            Err(error) => return Err(error),
        }
    };
    let (pin, entry) = tls_trust(stored, probed.as_ref().map(|(fp, ca)| (fp.as_str(), *ca)));
    if let Some(entry) = entry {
        ferric_core::save_tls_pin(&pins_path, &key, &entry)?;
    }
    Ok(pin)
}

/// Pins the certificate of a TLS connection that has no fingerprint of its own, when self-signed
/// certificates are allowed. Other connections are left as they are.
async fn pin_certificate(
    paths: &AppConfigPaths,
    config: &mut ConnectConfig,
    proxy: Option<&ProxyConfig>,
    proxy_password: Option<&str>,
) -> Result<(), String> {
    if !config.use_tls || !config.allow_self_signed || config.tls_fingerprint.is_some() {
        return Ok(());
    }
    match trust_on_first_use(paths, &config.host, config.port, proxy, proxy_password).await? {
        Some(pin) => config.tls_fingerprint = Some(pin),
        // A public certificate: from here on a self-signed one is not enough.
        None => config.allow_self_signed = false,
    }
    Ok(())
}

/// The fingerprint of a server's certificate, for the user to compare with the one the
/// server admin published. The certificate itself is not trusted by this call.
#[tauri::command]
async fn tls_fingerprint(
    host: String,
    port: u16,
    proxy_kind: Option<String>,
    proxy_host: Option<String>,
    proxy_port: Option<u16>,
    proxy_username: Option<String>,
    proxy_password: Option<String>,
) -> Result<String, String> {
    // Through the same proxy as the connection, so the probe does not reveal the user's address.
    let proxy = build_proxy(proxy_kind, proxy_host, proxy_port, proxy_username)?;
    let password = proxy_password.filter(|p| !p.is_empty());
    let via = proxy.as_ref().map(|cfg| (cfg, password.as_deref()));
    ferric_core::connection::client::probe_tls_fingerprint(&host, port, via).await
}

#[tauri::command]
async fn get_fish_keys(state: State<'_, Arc<AppSharedState>>) -> Result<Vec<BlowEntry>, String> {
    with_store(&state, |s| {
        import_own_blow_ini(&state, s)?;
        s.fish_entries()
    })
}

/// Counts (`apply` false) or imports the keys of a blow.ini into ferric.db; `path` defaults to the
/// app's own blow.ini. `overwrite` replaces keys that differ; `remove` deletes the file when every
/// key of it is stored.
#[tauri::command]
async fn import_blow_ini(
    path: Option<String>,
    apply: bool,
    overwrite: bool,
    remove: bool,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<ferric_core::server_store::FishImport, String> {
    let path = path.filter(|p| !p.trim().is_empty()).map_or_else(|| state.paths.blow_ini.clone(), |p| PathBuf::from(p.trim()));
    let report = with_store(&state, |s| s.import_blow_ini(&path, apply, overwrite, remove))?;
    if apply {
        sync_fish_keys(state.inner().as_ref()).await;
    }
    Ok(report)
}

#[tauri::command]
async fn get_buffer_fish_mode(
    network: String, target: String, state: State<'_, Arc<AppSharedState>>,
) -> Result<Option<String>, String> {
    let key = get_buffer_fish_key(network, target, state).await?;
    Ok(key.map(|key| {
        if key.get(..4).is_some_and(|s| s.eq_ignore_ascii_case("cbc:")) {
            "cbc".to_owned()
        } else {
            "ecb".to_owned()
        }
    }))
}

#[tauri::command]
async fn get_buffer_fish_key(
    network: String,
    target: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<Option<String>, String> {
    let client = state.clients.lock().await.get(&network).cloned();
    if let Some(client) = client {
        Ok(client.get_fish_key(&target).await)
    } else {
        Ok(None)
    }
}

#[tauri::command]
async fn save_fish_key_entry(
    network: Option<String>,
    target: String,
    key: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    store_fish_key(state.inner().as_ref(), network.as_deref(), &target, &key).await
}

/// The blow.ini section for a key, and whether it is scoped to one network.
fn fish_section(network: Option<&str>, target: &str) -> (String, bool) {
    match network {
        Some(net) if !net.is_empty() && !target.contains(':') => (format!("{}:{}", net, target), true),
        _ => (target.to_string(), false),
    }
}

/// Gives every connection the keys ferric.db holds now, as a connect loads them. A key that was
/// deleted or changed then stops working in the running session too. A locked store changes nothing.
async fn sync_fish_keys(state: &AppSharedState) {
    static FISH_SYNC_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _sync_guard = FISH_SYNC_LOCK.lock().await;
    let Ok(keys) = with_store(state, |s| s.fish_key_map()) else {
        return;
    };
    let clients: Vec<Arc<IrcClient>> = state.clients.lock().await.values().cloned().collect();
    for client in &clients {
        client.replace_fish_keys(keys.clone()).await;
    }
}

/// Saves a key to ferric.db and sets it in memory. Shared by the key manager, the UI and
/// the DH1080 exchange.
async fn store_fish_key(
    state: &AppSharedState,
    network: Option<&str>,
    target: &str,
    key: &str,
) -> Result<(), String> {
    let (section, scoped) = fish_section(network, target);
    // Lookups try "network:target" before "target", so the in-memory key must use the
    // same section name that was written to blow.ini. A scoped key goes to its own
    // network's client only; other networks never see it.
    // The clients lock covers only the in-memory update, never the file write below.
    {
        let clients = state.clients.lock().await;
        if scoped {
            if let Some(client) = network.and_then(|net| clients.get(net)) {
                client.set_fish_key(&section, key).await;
            }
        } else {
            for client in clients.values() {
                client.set_fish_key(&section, key).await;
            }
        }
    }
    with_store(state, |s| s.set_fish_key(&section, key))?;
    sync_fish_keys(state).await;
    Ok(())
}

// ---- DH1080 key exchange (query level, as FiSH 10) ----

const DH_PENDING_MAX: usize = 16;
const DH_PENDING_TTL: Duration = Duration::from_secs(300);
/// How long a second answer to the same exchange still counts.
const DH_SECOND_ANSWER_TTL: Duration = Duration::from_secs(5);

/// An exchange we started.
struct DhExchange {
    pair: Dh1080Keypair,
    /// When it was started, or answered for the first time.
    since: Instant,
    /// A client with two FiSH scripts answers twice, and the last answer is the key it keeps.
    answered: bool,
}

impl DhExchange {
    fn is_fresh(&self, now: Instant) -> bool {
        let ttl = if self.answered { DH_SECOND_ANSWER_TTL } else { DH_PENDING_TTL };
        now.saturating_duration_since(self.since) < ttl
    }
}

/// Pending exchanges keyed by (network, nick lowercase). Memory only, never written to disk.
type DhPending = HashMap<(String, String), DhExchange>;

const DH_INIT_PER_NICK: usize = 3;
const DH_INIT_PER_NETWORK: usize = 20;
const DH_INIT_WINDOW: Duration = Duration::from_secs(60);

/// Accepted incoming DH1080_INIT times per (network, nick) and per network.
#[derive(Default)]
struct DhInitRate {
    nicks: HashMap<(String, String), VecDeque<Instant>>,
    networks: HashMap<String, VecDeque<Instant>>,
}

impl DhInitRate {
    /// True when this INIT is within the limits (3 per nick and 20 per network per minute).
    /// Dropped lines are not counted. `now` is a parameter so tests can use fixed times.
    fn allow(&mut self, network: &str, nick: &str, now: Instant) -> bool {
        let fresh = |t: &Instant| now.saturating_duration_since(*t) < DH_INIT_WINDOW;
        self.nicks.retain(|_, times| {
            times.retain(fresh);
            !times.is_empty()
        });
        self.networks.retain(|_, times| {
            times.retain(fresh);
            !times.is_empty()
        });
        let key = dh_key(network, nick);
        let nick_count = self.nicks.get(&key).map_or(0, VecDeque::len);
        let net_count = self.networks.get(network).map_or(0, VecDeque::len);
        if nick_count >= DH_INIT_PER_NICK || net_count >= DH_INIT_PER_NETWORK {
            return false;
        }
        self.nicks.entry(key).or_default().push_back(now);
        self.networks.entry(network.to_string()).or_default().push_back(now);
        true
    }
}

fn dh_key(network: &str, nick: &str) -> (String, String) {
    (network.to_string(), nick.to_lowercase())
}

/// 1 to 32 characters: letters, digits and the IRC nick symbols `[]\`_^{|}-`.
/// No space, colon, comma or control character can pass.
fn valid_dh_nick(nick: &str) -> bool {
    (1..=32).contains(&nick.chars().count())
        && nick
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "[]\\`_^{|}-".contains(c))
}

/// Adds a pending entry. Drops entries older than the TTL first, then the oldest ones
/// until there is room. `now` is a parameter so tests can use fixed times.
fn dh_pending_insert(map: &mut DhPending, key: (String, String), pair: Dh1080Keypair, now: Instant) {
    map.retain(|_, exchange| exchange.is_fresh(now));
    map.remove(&key);
    while map.len() >= DH_PENDING_MAX {
        let oldest = map.iter().min_by_key(|(_, exchange)| exchange.since).map(|(k, _)| k.clone());
        match oldest {
            Some(k) => {
                map.remove(&k);
            }
            None => break,
        }
    }
    map.insert(key, DhExchange { pair, since: now, answered: false });
}

/// Removes and returns the pending exchange unless it is too old.
fn dh_pending_take(map: &mut DhPending, key: &(String, String), now: Instant) -> Option<DhExchange> {
    map.remove(key).filter(|exchange| exchange.is_fresh(now))
}

/// Shows one status line in the nick's query buffer when it is open, else in the status buffer (not logged).
async fn dh1080_status<R: tauri::Runtime>(state: &AppSharedState, app: &tauri::AppHandle<R>, network: &str, nick: &str, text: String) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let event = {
        let mut app_st = state.app_state.lock().await;
        // Same key incoming private messages use (lowercased nick). Our own nick would route to key "*".
        let query_open = app_st
            .networks
            .get(network)
            .is_some_and(|n| !nick.eq_ignore_ascii_case(&n.nick) && n.buffers.contains_key(&nick.to_lowercase()));
        let event = IrcEvent::Message { sender_address: None,
            network: network.to_string(),
            target: if query_open { nick.to_string() } else { "status".to_string() },
            sender: "*".to_string(),
            spans: Vec::new(),
            text,
            is_notice: true,
            is_action: false,
            is_encrypted: false,
            timestamp: now,
            sender_host: None,
            msgid: None,
            reply_to: None,
            is_bot: false,
        };
        app_st.handle_event(&event);
        event
    };
    let _ = app.emit("irc-event", &event);
}

/// Handles a private DH1080 line. Returns true when the event is consumed: it then reaches
/// neither the chat nor the log. Channel lines and everything else return false.
async fn intercept_dh1080<R: tauri::Runtime>(
    state: &AppSharedState,
    app: &tauri::AppHandle<R>,
    client: &IrcClient,
    event: &IrcEvent,
) -> bool {
    let IrcEvent::Message { network, target, sender, text, is_action, is_encrypted, .. } = event else {
        return false;
    };
    if *is_action || *is_encrypted || is_channel_name(target) {
        return false;
    }
    let Some(msg) = dh1080::parse_message(text) else {
        return false;
    };
    let known_nick = state.app_state.lock().await.networks.get(network).map(|n| n.nick.clone());
    let own_now = client.current_nick();
    let to_us = target.eq_ignore_ascii_case(&own_now)
        || known_nick.is_some_and(|n| target.eq_ignore_ascii_case(&n));
    if !to_us {
        return false;
    }
    if !valid_dh_nick(sender) {
        return true;
    }
    // Invalid peers must not consume the INIT quota: validate first, then rate-limit.
    if dh1080::check_peer_public(&msg.public).is_err() {
        return fail_dh1080(state, app, network, sender).await;
    }
    if msg.kind == Dh1080Kind::Init {
        let allowed = match state.dh_init_rate.lock() {
            Ok(mut rate) => rate.allow(network, sender, Instant::now()),
            Err(_) => false,
        };
        if !allowed {
            return true; // over the limit: drop silently
        }
    }
    let old_key = client.get_fish_key(sender).await;
    let replaces_cbc = !msg.cbc
        && old_key.as_deref().is_some_and(|key| ferric_core::crypto::fish::FishCipher::new(key).is_cbc());
    // Anyone using this nick can send an offer. It replaces a key only while our own exchange with
    // the nick is waiting, which the user starts with /keyx.
    if msg.kind == Dh1080Kind::Init && old_key.is_some() {
        let asked = state.dh_pending.lock().is_ok_and(|mut map| {
            dh_pending_take(&mut map, &dh_key(network, sender), Instant::now()).is_some_and(|exchange| !exchange.answered)
        });
        if !asked {
            let offer = if replaces_cbc { "an ECB key; keeping the CBC key you have" } else { "a new key; keeping the one you have" };
            let line = format!("*** FiSH: {sender} offered {offer}. To change it, type /keyx {sender} (only if you are sure it is really them)");
            dh1080_status(state, app, network, sender, line).await;
            return true;
        }
    }
    if msg.kind == Dh1080Kind::Init {
        let mut app_st = state.app_state.lock().await;
        ensure_query_buffer(&mut app_st, network, sender);
    }
    let pending = match msg.kind {
        Dh1080Kind::Init => None,
        Dh1080Kind::Finish => {
            let taken = match state.dh_pending.lock() {
                Ok(mut map) => dh_pending_take(&mut map, &dh_key(network, sender), Instant::now()),
                Err(_) => None,
            };
            match taken {
                Some(exchange) => Some(exchange),
                None => return true, // nothing pending: ignore the line
            }
        }
    };
    let second_answer = pending.as_ref().is_some_and(|exchange| exchange.answered);
    let pending = pending.map(|exchange| exchange.pair);
    let peer = msg.public.clone();
    let computed = tokio::task::spawn_blocking(move || -> Result<(Dh1080Keypair, String), dh1080::Dh1080Error> {
        let pair = match pending {
            Some(pair) => pair,
            None => Dh1080Keypair::generate()?,
        };
        let key = pair.shared_key(&peer)?;
        Ok((pair, key))
    })
    .await;
    let (pair, key) = match computed {
        Ok(Ok(done)) => done,
        _ => return fail_dh1080(state, app, network, sender).await,
    };
    let stored = if msg.cbc { format!("cbc:{key}") } else { key };
    if store_fish_key(state, Some(network), sender, &stored).await.is_err() {
        return fail_dh1080(state, app, network, sender).await;
    }
    if msg.kind == Dh1080Kind::Init
        && client
            .send_raw(&format!("NOTICE {} :{}", sender, pair.finish_message(msg.cbc)))
            .is_err()
    {
        return fail_dh1080(state, app, network, sender).await;
    }
    let mode = if msg.cbc { "CBC" } else { "ECB" };
    if msg.kind == Dh1080Kind::Init {
        let line = format!("*** FiSH: Received DH1080 public key from {sender}, sending mine ...");
        dh1080_status(state, app, network, sender, line).await;
    } else if second_answer {
        let line = format!("*** FiSH: {sender} answered twice and probably runs two FiSH scripts; using the last answer");
        dh1080_status(state, app, network, sender, line).await;
    } else if let Ok(mut map) = state.dh_pending.lock() {
        // A newer exchange that the user started in the meantime stays.
        map.entry(dh_key(network, sender)).or_insert(DhExchange { pair, since: Instant::now(), answered: true });
    }
    let weaker = if replaces_cbc { "; it replaces your CBC key and is weaker" } else { "" };
    let line = format!("*** FiSH: Key for {sender} set to *censored* ({mode} Mode){weaker}");
    dh1080_status(state, app, network, sender, line).await;
    true
}

async fn fail_dh1080<R: tauri::Runtime>(state: &AppSharedState, app: &tauri::AppHandle<R>, network: &str, nick: &str) -> bool {
    dh1080_status(state, app, network, nick, format!("*** FiSH: DH1080 key exchange with {nick} failed")).await;
    true
}

fn is_irc_service(nick: &str) -> bool {
    matches!(
        nick.to_ascii_lowercase().as_str(),
        "nickserv" | "chanserv" | "memoserv" | "operserv" | "botserv" | "hostserv" | "helpserv" | "saslserv" | "global" | "auth"
    )
}

fn is_valid_auto_keyx_target(target: &str, own_nick: &str) -> bool {
    valid_dh_nick(target)
        && !is_channel_name(target)
        && !target.eq_ignore_ascii_case("status")
        && !target.eq_ignore_ascii_case(own_nick)
        && !is_irc_service(target)
}

async fn initiate_dh1080(
    state: &AppSharedState,
    app: &tauri::AppHandle,
    network: &str,
    nick: &str,
    cbc: bool,
) -> Result<(), String> {
    if !valid_dh_nick(nick) {
        return Err("Invalid nick: 1-32 letters, digits or []\\`_^{|}-".to_string());
    }
    let client = state
        .clients
        .lock()
        .await
        .get(network)
        .cloned()
        .ok_or_else(|| format!("Network '{}' not found", network))?;
    let pair = tokio::task::spawn_blocking(Dh1080Keypair::generate)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    let line = format!("NOTICE {} :{}", nick, pair.init_message(cbc));
    let key = dh_key(network, nick);
    {
        let mut map = state.dh_pending.lock().map_err(|_| "DH1080 state unavailable".to_string())?;
        dh_pending_insert(&mut map, key.clone(), pair, Instant::now());
    }
    if let Err(error) = client.send_raw(&line) {
        if let Ok(mut map) = state.dh_pending.lock() {
            map.remove(&key);
        }
        return Err(error);
    }
    dh1080_status(
        state,
        app,
        network,
        nick,
        format!("*** FiSH: Sent my DH1080 public key to {nick} ({} Mode), waiting for reply ...", if cbc { "CBC" } else { "ECB" }),
    )
    .await;
    Ok(())
}

pub(crate) async fn trigger_auto_dh1080(
    state: &AppSharedState,
    app_handle: &tauri::AppHandle,
    network: &str,
    target: &str,
) {
    if !state.query_auto_keyx.load(Ordering::Relaxed) {
        return;
    }
    let own_nick = {
        let app_st = state.app_state.lock().await;
        let Some(net) = app_st.networks.get(network) else {
            return;
        };
        net.nick.clone()
    };
    if !is_valid_auto_keyx_target(target, &own_nick) {
        return;
    }
    let client = {
        let clients = state.clients.lock().await;
        clients.get(network).cloned()
    };
    let Some(client) = client else {
        return;
    };
    // Keep existing keys: do not auto-overwrite a manually set or previously stored key
    if client.get_fish_key(target).await.is_some() {
        return;
    }
    let key = dh_key(network, target);
    {
        let mut map = match state.dh_pending.lock() {
            Ok(m) => m,
            Err(_) => return,
        };
        let now = Instant::now();
        map.retain(|_, exchange| exchange.is_fresh(now));
        if map.contains_key(&key) {
            return;
        }
    }
    {
        let mut cooldowns = match state.auto_dh_cooldown.lock() {
            Ok(c) => c,
            Err(_) => return,
        };
        let now = Instant::now();
        cooldowns.retain(|_, last_time| now.saturating_duration_since(*last_time) < Duration::from_secs(5));
        if cooldowns.contains_key(&key) {
            return;
        }
        cooldowns.insert(key, now);
    }
    let _ = initiate_dh1080(state, app_handle, network, target, true).await;
}

/// Starts a DH1080 exchange: remembers a keypair for (network, nick) and sends the INIT notice.
#[tauri::command]
async fn start_dh1080(
    network: String,
    nick: String,
    cbc: bool,
    state: State<'_, Arc<AppSharedState>>,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    initiate_dh1080(state.inner().as_ref(), &app_handle, &network, &nick, cbc).await
}

#[tauri::command]
async fn delete_fish_key_entry(
    section: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<bool, String> {
    // `section` is one exact blow.ini section ("network:target" or a legacy bare target).
    // The client lowercases it, so the same lowercase map entry goes from every client.
    let section = section.trim().to_string();
    if section.is_empty() {
        return Err("No key section given".to_string());
    }
    // The map lock covers the copy of the client handles only, never the store write.
    let clients: Vec<Arc<IrcClient>> = state.clients.lock().await.values().cloned().collect();
    for client in &clients {
        client.remove_fish_key(&section).await;
    }
    let removed = with_store(&state, |s| s.delete_fish_key(&section))?;
    sync_fish_keys(state.inner().as_ref()).await;
    Ok(removed)
}

#[tauri::command]
async fn open_query(
    network: String,
    target: String,
    auto_keyx: Option<bool>,
    state: State<'_, Arc<AppSharedState>>,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    let (was_new, sync_lines) = {
        let mut app_st = state.app_state.lock().await;
        let was_new = open_query_buffer(&mut app_st, &network, &target)
            .ok_or_else(|| format!("Network '{}' not found", network))?;
        let lines = ircv3_sync_lines_for_buffer(&mut app_st, &network, &target.to_lowercase(), true);
        (was_new, lines)
    };
    if !sync_lines.is_empty() {
        if let Some(client) = state.clients.lock().await.get(&network).cloned() {
            for line in &sync_lines {
                let _ = client.send_irc_line(line).await;
            }
        }
    }
    if was_new && auto_keyx.unwrap_or(true) {
        trigger_auto_dh1080(state.inner().as_ref(), &app_handle, &network, &target).await;
    }
    Ok(())
}

/// Ensures the query window of `target` on `network` exists without changing `active_buffer`.
/// Drops the oldest inactive query if the buffer cap is reached.
/// Returns Some(was_new) if network exists, None if network is unknown.
fn ensure_query_buffer(app_st: &mut AppState, network: &str, target: &str) -> Option<bool> {
    let net = app_st.networks.get_mut(network)?;
    let key = target.to_lowercase();
    let is_channel = is_channel_name(target);
    if !is_channel && key != "status" {
        net.make_room_for_query(&key);
    }
    let was_new = !net.buffers.contains_key(&key);
    net.buffers.entry(key.clone()).or_insert_with(|| BufferState {
        name: target.to_string(),
        is_channel,
        topic: if is_channel {
            None
        } else {
            Some(format!("Private conversation with {}", target))
        },
        ..Default::default()
    });
    if was_new {
        app_st.mark_dirty();
    }
    Some(was_new)
}

/// Opens the query window of `target` on `network` if it is not open yet, and makes it the
/// active buffer. Returns Some(was_new) when network exists, None when network is unknown.
fn open_query_buffer(app_st: &mut AppState, network: &str, target: &str) -> Option<bool> {
    let was_new = ensure_query_buffer(app_st, network, target)?;
    if let Some(net) = app_st.networks.get_mut(network) {
        let key = target.to_lowercase();
        if net.active_buffer != key {
            net.active_buffer = key;
            app_st.mark_dirty();
        }
    }
    Some(was_new)
}

/// Makes `buffer` the window the UI shows on `network`, and `network` the shown one. False when the
/// network is unknown; nothing changes then.
fn set_active_buffer_state(app_st: &mut AppState, network: &str, buffer: &str) -> bool {
    let key = buffer.to_lowercase();
    let Some(net) = app_st.networks.get_mut(network) else {
        return false;
    };
    net.active_buffer = key.clone();
    if let Some(buf) = net.buffers.get_mut(&key) {
        buf.unread_count = 0;
        buf.highlight_count = 0;
    }
    app_st.active_network = Some(network.to_string());
    app_st.mark_dirty();
    true
}

/// Builds automatic IRCv3 `CHATHISTORY` and `MARKREAD` commands for a buffer or event.
fn ircv3_sync_lines_for_buffer(app_st: &mut AppState, network: &str, buffer_key: &str, is_switch: bool) -> Vec<String> {
    let mut lines = Vec::new();
    let Some(net) = app_st.networks.get_mut(network) else { return lines; };
    if !net.connected || buffer_key == "status" {
        return lines;
    }
    let has_ch = net.caps.iter().any(|c| c == "chathistory" || c == "draft/chathistory");
    let has_rm = net.caps.iter().any(|c| c == "draft/read-marker");
    let ch_max = net.chathistory_max;
    let Some(buf) = net.buffers.get_mut(buffer_key) else { return lines; };

    if has_ch && !buf.history_loaded {
        buf.history_loaded = true;
        let limit = if ch_max > 0 { ch_max.min(50) } else { 50 };
        lines.push(format!("CHATHISTORY LATEST {} * {limit}", buf.name));
    }
    if has_rm {
        let newest_ts = buf.messages.iter().rev().find(|m| !m.from_log && m.timestamp > 0).map(|m| m.timestamp).unwrap_or(0);
        if newest_ts > buf.last_read_ts && (is_switch || newest_ts - buf.last_read_ts >= 5_000) {
            buf.last_read_ts = newest_ts;
            lines.push(format!("MARKREAD {} timestamp={}", buf.name, format_server_time_ms(newest_ts)));
        } else if is_switch && buf.last_read_ts == 0 && !buf.is_channel {
            lines.push(format!("MARKREAD {}", buf.name));
        }
    }
    lines
}

fn ircv3_event_lines(app_st: &mut AppState, network: &str, event: &IrcEvent) -> Vec<String> {
    let mut lines = Vec::new();
    match event {
        IrcEvent::Connected { .. } => {
            let Some(net) = app_st.networks.get(network) else { return lines; };
            if net.caps.iter().any(|c| c == "chathistory" || c == "draft/chathistory") {
                let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                let week_ago = now.saturating_sub(7 * 86_400 * 1000);
                lines.push(format!(
                    "CHATHISTORY TARGETS timestamp={} timestamp={} 20",
                    format_server_time_ms(week_ago),
                    format_server_time_ms(now + 60_000)
                ));
            }
            if net.caps.iter().any(|c| c == "soju.im/bouncer-networks") {
                lines.push("BOUNCER LISTNETWORKS".to_string());
            }
        }
        IrcEvent::Join { channel, nick, .. } => {
            let is_own = app_st.networks.get(network).is_some_and(|n| nick.eq_ignore_ascii_case(&n.nick));
            if is_own {
                lines.extend(ircv3_sync_lines_for_buffer(app_st, network, &channel.to_lowercase(), false));
            }
        }
        IrcEvent::HistoryTargets { targets, .. } => {
            let mut to_fetch = Vec::new();
            if let Some(net) = app_st.networks.get_mut(network) {
                let has_ch = net.caps.iter().any(|c| c == "chathistory" || c == "draft/chathistory");
                let has_rm = net.caps.iter().any(|c| c == "draft/read-marker");
                let limit = if net.chathistory_max > 0 { net.chathistory_max.min(30) } else { 30 };
                if has_ch {
                    for (t, _) in targets.iter().take(10) {
                        let key = t.to_lowercase();
                        if let Some(buf) = net.buffers.get_mut(&key) {
                            if !buf.is_channel && !buf.history_loaded {
                                buf.history_loaded = true;
                                to_fetch.push(format!("CHATHISTORY LATEST {} * {limit}", buf.name));
                                if has_rm && buf.last_read_ts == 0 {
                                    to_fetch.push(format!("MARKREAD {}", buf.name));
                                }
                            }
                        }
                    }
                }
            }
            lines.extend(to_fetch);
        }
        IrcEvent::Message { target, sender, timestamp, .. } => {
            let shown_key = app_st.networks.get(network).and_then(|n| {
                let is_shown_net = app_st.active_network.as_deref() == Some(network);
                let key = if n.buffers.contains_key(&target.to_lowercase()) {
                    target.to_lowercase()
                } else {
                    sender.to_lowercase()
                };
                (is_shown_net && n.active_buffer == key && !sender.eq_ignore_ascii_case(&n.nick) && *timestamp > 0).then_some(key)
            });
            if let Some(key) = shown_key {
                lines.extend(ircv3_sync_lines_for_buffer(app_st, network, &key, false));
            }
        }
        _ => {}
    }
    lines
}

#[tauri::command]
async fn set_active_buffer(
    network: String,
    buffer: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    let sync_lines = {
        let mut app_st = state.app_state.lock().await;
        if !set_active_buffer_state(&mut app_st, &network, &buffer) {
            return Err(format!("Network '{}' not found", network));
        }
        ircv3_sync_lines_for_buffer(&mut app_st, &network, &buffer.to_lowercase(), true)
    };
    if !sync_lines.is_empty() {
        if let Some(client) = state.clients.lock().await.get(&network).cloned() {
            for line in &sync_lines {
                let _ = client.send_irc_line(line).await;
            }
        }
    }
    Ok(())
}

#[tauri::command]
async fn close_buffer(
    network: String,
    buffer: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    let mut app_st = state.app_state.lock().await;
    app_st.mark_dirty();
    if let Some(net) = app_st.networks.get_mut(&network) {
        let key = buffer.to_lowercase();
        if key != "status" {
            net.buffers.remove(&key);
            if net.active_buffer == key {
                net.active_buffer = "status".to_string();
            }
        }
        Ok(())
    } else {
        Err(format!("Network '{}' not found", network))
    }
}

/// `full` asks for every message again (the UI's first sync, or after it lost its copy); otherwise
/// the snapshot carries only the messages the UI has not been sent yet.
#[tauri::command]
async fn get_state(
    full: Option<bool>,
    seen_revision: Option<u64>,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<tauri::ipc::Response, String> {
    let t0 = Instant::now();
    let mut st = state.app_state.lock().await;
    let lock_wait_us = t0.elapsed().as_micros() as u64;

    let t1 = Instant::now();
    let res = st.ui_snapshot_if_changed(full.unwrap_or(false), seen_revision);
    drop(st);

    match res {
        Some(snapshot) => {
            let json = serde_json::to_string(&snapshot).map_err(|e| e.to_string())?;
            let duration_us = t1.elapsed().as_micros() as u64;
            state.perf.record_get_state_snapshot(lock_wait_us, duration_us, json.len());
            Ok(tauri::ipc::Response::new(tauri::ipc::InvokeResponseBody::Json(json)))
        }
        None => {
            let duration_us = t1.elapsed().as_micros() as u64;
            state.perf.record_get_state_noop(lock_wait_us, duration_us);
            Ok(tauri::ipc::Response::new(tauri::ipc::InvokeResponseBody::Json("null".to_string())))
        }
    }
}

#[tauri::command]
async fn get_backend_perf(
    state: State<'_, Arc<AppSharedState>>,
) -> Result<BackendPerfReport, String> {
    Ok(state.perf.report())
}

/// The newest messages of one buffer, for opening it. `limit` is the UI's scrollback setting. Before
/// that, a window may take the newest lines of its log from before this run (see `reload_log_for_window`).
#[tauri::command]
async fn get_buffer_history(
    network: String,
    buffer: String,
    limit: Option<usize>,
    reload_channel: Option<bool>,
    reload_query: Option<bool>,
    reload_lines: Option<usize>,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<Vec<ferric_core::state::manager::ChatMessage>, String> {
    let t0 = Instant::now();
    let (read_us, reload_lock_us) = reload_log_for_window(
        state.inner().as_ref(),
        &network,
        &buffer,
        reload_lines.unwrap_or(0),
        reload_channel.unwrap_or(false),
        reload_query.unwrap_or(false),
    )
    .await;
    let t_lock = Instant::now();
    let st = state.app_state.lock().await;
    let lock_us = reload_lock_us + t_lock.elapsed().as_micros() as u64;
    let t_build = Instant::now();
    let history = st.buffer_history(&network, &buffer, limit.unwrap_or(2000));
    drop(st);
    let build_us = t_build.elapsed().as_micros() as u64;
    state.perf.record_history(read_us, lock_us, build_us, t0.elapsed().as_micros() as u64);
    Ok(history)
}

/// Puts the newest `lines` lines of a window's log from before this run in front of its messages, once
/// per window. Only for the kinds the Options allow: channels or queries. The file is read without the
/// state lock held. Returns the microseconds spent on the file read and on waiting for the state lock.
async fn reload_log_for_window(
    state: &AppSharedState,
    network: &str,
    buffer: &str,
    lines: usize,
    channel_on: bool,
    query_on: bool,
) -> (u64, u64) {
    let lines = lines.min(ferric_core::state::manager::MAX_BUFFER_MESSAGES);
    if lines == 0 {
        return (0, 0);
    }
    let t_lock = Instant::now();
    let target = state.app_state.lock().await.log_reload_target(network, buffer);
    let mut lock_us = t_lock.elapsed().as_micros() as u64;
    let Some((is_channel, before_secs)) = target else {
        return (0, lock_us);
    };
    if !(if is_channel { channel_on } else { query_on }) {
        return (0, lock_us);
    }
    let t_read = Instant::now();
    let log_dir = state.logging.lock().map(|settings| settings.dir.clone()).ok();
    let (net, key) = (network.to_string(), buffer.to_lowercase());
    let read = tokio::task::spawn_blocking(move || match log_dir {
        Some(dir) => ChatLog::new(dir)
            .read_tail(&net, &key, lines, before_secs)
            .unwrap_or_default(),
        None => Vec::new(),
    });
    let logged = read.await.unwrap_or_default();
    let read_us = t_read.elapsed().as_micros() as u64;
    let messages: Vec<_> = logged.iter().map(message_from_log_line).collect();
    let t_lock = Instant::now();
    state.app_state.lock().await.insert_log_reload(network, buffer, messages);
    lock_us += t_lock.elapsed().as_micros() as u64;
    (read_us, lock_us)
}

/// `/clear`: empties one buffer's scrollback in the backend too, so opening it again does not
/// bring the lines back.
#[tauri::command]
async fn clear_buffer_history(
    network: String,
    buffer: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    let mut st = state.app_state.lock().await;
    st.clear_buffer_messages(&network, &buffer);
    Ok(())
}

/// Sends an event to the UI. Raw lines stay in the backend: the UI ignores them, and each
/// emitted event costs the UI a full state sync.
fn emit_to_ui<R: tauri::Runtime>(app: &tauri::AppHandle<R>, event: &IrcEvent) {
    if !matches!(event, IrcEvent::Raw { .. }) {
        let _ = app.emit("irc-event", event);
    }
}

/// One incoming event, in order: state update, scripts, then the log. The caller emits
/// the event to the UI afterwards, so script output is already in state when the UI sees it.
/// `app` is None in tests; then the script's own messages are recorded without an emit.
async fn process_event(state: &AppSharedState, app: Option<&tauri::AppHandle>, network: &str, event: &IrcEvent) {
    if let IrcEvent::Disconnected { network: gone, .. } = event {
        state.script_runtime.lock().await.remove_network_timers(gone);
    }
    if let IrcEvent::Connected { .. } = event {
        // Registered again: a later lost connection starts its count of reconnect tries from zero.
        if let Ok(mut specs) = state.reconnect.lock() {
            if let Some(spec) = specs.get_mut(network) {
                spec.attempts = 0;
                spec.keys_reported = false;
            }
        }
    }
    // Lines to send after the state update: rejoins, invite joins, and IRCv3 chathistory/read-marker/bouncer sync.
    let (join_lines, own_nick) = {
        let mut app_st = state.app_state.lock().await;
        app_st.handle_event(event);
        let mut lines = rejoin_lines(&app_st, network, event);
        lines.extend(ircv3_event_lines(&mut app_st, network, event));
        (lines, app_st.networks.get(network).map(|net| net.nick.clone()).unwrap_or_default())
    };
    if !join_lines.is_empty() {
        let client = state.clients.lock().await.get(network).cloned();
        if let Some(client) = client {
            for line in &join_lines {
                let _ = client.send_irc_line(line).await;
            }
        }
    }
    // logon: the connection is registered. It runs just before connect, which is the closest
    // point the event loop sees to the end of the login.
    if let IrcEvent::Connected { .. } = event {
        run_lifecycle_event(state, app, Some(network), "logon", String::new()).await;
    }
    if let IrcEvent::Error { message, .. } = event {
        if message.starts_with("Connection failed") {
            run_lifecycle_event(state, app, Some(network), "connectfail", message.clone()).await;
        }
    }
    if let IrcEvent::NickChange { old_nick, new_nick, .. } = event {
        let track = state.fish_prefs.lock().map(|prefs| prefs.nick_track).unwrap_or(false);
        if track && !new_nick.eq_ignore_ascii_case(&own_nick) && !old_nick.eq_ignore_ascii_case(new_nick) {
            let client = state.clients.lock().await.get(network).cloned();
            if let Some(client) = client {
                if let Some(key) = client.get_fish_key(old_nick).await {
                    match client.get_fish_key(new_nick).await {
                        None => {
                            let _ = store_fish_key(state, Some(network), new_nick, &key).await;
                        }
                        // Someone taking a nick must not replace the key kept for it.
                        Some(current) if current != key => {
                            if let Some(app) = app {
                                let line = format!("*** FiSH: {old_nick} is now {new_nick}; keeping the key you already have for {new_nick}");
                                dh1080_status(state, app, network, new_nick, line).await;
                            }
                        }
                        Some(_) => {}
                    }
                }
            }
        }
    }
    run_script_event(state, app, network, &own_nick, event).await;
    log_incoming(state, &own_nick, event);
}

/// Runs the loaded scripts for one event: sends their IRC lines and writes their echo into chat.
/// The runtime and app state locks are never held at the same time.
async fn run_script_event(
    state: &AppSharedState,
    app: Option<&tauri::AppHandle>,
    network: &str,
    own_nick: &str,
    event: &IrcEvent,
) {
    let mapped = script_events(event, own_nick);
    if mapped.is_empty() {
        return;
    }
    let default_buf = event_buffer(event);
    dispatch_script_events(state, app, network, &default_buf, &mapped).await;
}

/// Runs the script events of one or more mapped events for a network, in both runtimes.
async fn dispatch_script_events(
    state: &AppSharedState,
    app: Option<&tauri::AppHandle>,
    network: &str,
    default_buf: &str,
    mapped: &[ScriptEvent],
) {
    // One IRC event can fire several script events (a MODE line with OP and BAN changes). They
    // run in order under one lock, and their output is handled as one result.
    let result = {
        let mut runtime = state.script_runtime.lock().await;
        let mut all = RunResult::default();
        for ev in mapped {
            let one = runtime.dispatch_event(ev, None);
            all.effects.extend(one.effects);
            all.notices.extend(one.notices);
        }
        all
    };
    deliver_script_result(state, app, network, default_buf, &result).await;

    // Python event dispatch
    let (py_result, py_ops) = {
        let mut py = state.python_runtime.lock().await;
        if py.is_enabled() {
            let mut all = RunResult::default();
            for ev in mapped {
                let ctx = ev.context();
                let py_res = py.dispatch_event(ev, &ctx).await;
                all.effects.extend(py_res.effects);
                all.notices.extend(py_res.notices);
            }
            let ops = py.take_dialog_ops();
            (all, ops)
        } else {
            (RunResult::default(), Vec::new())
        }
    };
    emit_dialog_ops(app, py_ops);
    if !py_result.effects.is_empty() || !py_result.notices.is_empty() {
        deliver_script_result(state, app, network, default_buf, &py_result).await;
    }
}

/// Runs the scripts for a lifecycle event that is not an IRC line: start, exit, logon,
/// connectfail, appactive. Output goes to the network's status window; without a network
/// there is no window, so only the scripts run.
async fn run_lifecycle_event(
    state: &AppSharedState,
    app: Option<&tauri::AppHandle>,
    network: Option<&str>,
    event: &'static str,
    text: String,
) {
    let me = match network {
        Some(net) => state.app_state.lock().await.networks.get(net).map(|n| n.nick.clone()),
        None => None,
    };
    let mapped = [ScriptEvent::Lifecycle {
        event,
        network: network.map(String::from),
        me,
        text,
    }];
    dispatch_script_events(state, app, network.unwrap_or(""), "status", &mapped).await;
}

/// Sends the IRC lines of a result and writes its echo and notices into chat. Notices go to
/// `default`; echo lines go to their own window (`-a`, `-s`) or to `default`.
async fn deliver_script_result(
    state: &AppSharedState,
    app: Option<&tauri::AppHandle>,
    network: &str,
    default: &str,
    result: &RunResult,
) {
    send_effects(state, app, network, &result.effects).await;
    if result.effects.iter().any(|e| matches!(e, Effect::Window(_))) {
        apply_window_effects(&mut *state.app_state.lock().await, network, &result.effects);
    }
    if !result.effects.iter().any(Effect::is_echo) && result.notices.is_empty() {
        return;
    }
    let mut app_st = state.app_state.lock().await;
    let active = app_st.active_network.as_deref().and_then(|net| {
        app_st.networks.get(net).map(|n| (net, n.active_buffer.as_str()))
    });
    let lines = place_script_output(result, network, default, active);
    for line in lines {
        if !app_st.push_local_message(&line.network, &line.buffer, line.text.clone()) {
            app_st.push_local_message(&line.network, "status", line.text);
        }
    }
}

/// The lines of a chat window for script `/filter`. Scripts run while the app state lock is
/// free, so it is taken within moments; after half a second the read gives up.
fn chat_lines(state: &AppSharedState, network: &str, window: &str) -> Option<Vec<String>> {
    let app_st = wait_app_state(state)?;
    if !app_st.networks.get(network)?.buffers.contains_key(&window.to_lowercase()) {
        return None;
    }
    Some(app_st.buffer_history(network, window, usize::MAX).iter().map(chat_line).collect())
}

/// The app state for a script's chat reader. On a multi-thread runtime the worker hands its other
/// tasks away while it waits, so nothing stalls behind the wait. On a current-thread runtime the wait
/// is polled for at most half a second.
fn wait_app_state(state: &AppSharedState) -> Option<tokio::sync::MutexGuard<'_, AppState>> {
    match tokio::runtime::Handle::try_current() {
        Ok(handle) if handle.runtime_flavor() == tokio::runtime::RuntimeFlavor::MultiThread => {
            Some(tokio::task::block_in_place(|| state.app_state.blocking_lock()))
        }
        Ok(_) => {
            for _ in 0..500 {
                if let Ok(guard) = state.app_state.try_lock() {
                    return Some(guard);
                }
                std::thread::sleep(Duration::from_millis(1));
            }
            None
        }
        Err(_) => Some(state.app_state.blocking_lock()),
    }
}

/// One chat message as a line of text: `<nick> text`, `* nick text` for an action,
/// `-nick- text` for a notice, and the bare text for a local line.
fn chat_line(m: &ferric_core::state::ChatMessage) -> String {
    match (m.sender.as_str(), m.is_action, m.is_notice) {
        ("*", ..) => m.text.clone(),
        (nick, true, _) => format!("* {nick} {}", m.text),
        (nick, _, true) => format!("-{nick}- {}", m.text),
        (nick, ..) => format!("<{nick}> {}", m.text),
    }
}

/// Shows the custom `@window` changes of a result as buffers of `network`. A line to a window
/// that has no buffer on this network opens one there.
fn apply_window_effects(app_st: &mut AppState, network: &str, effects: &[Effect]) {
    for effect in effects {
        let Effect::Window(change) = effect else { continue };
        let name = match change {
            WindowEffect::Open(name) | WindowEffect::Close(name) | WindowEffect::Clear(name) => name,
            WindowEffect::Line { window, .. } => window,
        };
        let key = name.to_lowercase();
        let Some(net) = app_st.networks.get_mut(network) else { return };
        if let WindowEffect::Close(_) = change {
            net.buffers.remove(&key);
            if net.active_buffer == key {
                net.active_buffer = "status".to_string();
            }
            app_st.mark_dirty();
            continue;
        }
        if !net.buffers.contains_key(&key) {
            let buffer = BufferState { name: name.clone(), topic: Some("Script window".into()), ..Default::default() };
            net.buffers.insert(key, buffer);
            app_st.mark_dirty();
        }
        match change {
            WindowEffect::Clear(_) => {
                app_st.clear_buffer_messages(network, name);
            }
            WindowEffect::Line { text, .. } => {
                app_st.push_local_message(network, name, text.clone());
            }
            _ => {}
        }
    }
}

/// Runs the `load` or `unload` handlers of one script on the active network. Without an
/// active network there is no window to write to, so nothing runs.
async fn run_lifecycle(state: &AppSharedState, app: Option<&tauri::AppHandle>, script: &str, event: &str) {
    let (network, me) = {
        let app_st = state.app_state.lock().await;
        let Some(network) = app_st.active_network.clone() else {
            return;
        };
        let me = app_st.networks.get(&network).map(|n| n.nick.clone()).unwrap_or_default();
        (network, me)
    };
    let context = ScriptContext::new().with_network(network.clone()).with_me(me);
    let result = state.script_runtime.lock().await.dispatch_lifecycle(script, event, &context);
    deliver_script_result(state, app, &network, "status", &result).await;
}

/// Starts the timer driver: every 100 ms, which is the timer floor, it runs the due timers.
fn spawn_timer_driver(state: Arc<AppSharedState>, app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_millis(100));
        loop {
            tick.tick().await;
            run_due_timers(&state, Some(&app)).await;
        }
    });
}

/// Runs the timers that are due and writes what they produced to their network's status window.
/// The app state lock is released before the runtime lock is taken.
async fn run_due_timers(state: &AppSharedState, app: Option<&tauri::AppHandle>) {
    // This runs every 100 ms: without a timer there is nothing to build.
    if !state.script_runtime.lock().await.has_timers() {
        return;
    }
    let nicks: HashMap<String, String> = {
        let app_st = state.app_state.lock().await;
        app_st.networks.iter().map(|(id, net)| (id.clone(), net.nick.clone())).collect()
    };
    let runs = state
        .script_runtime
        .lock()
        .await
        .fire_timers(&|network: &str| nicks.get(network).cloned());
    // An offline timer has no network: its output goes to the active one.
    let active = state.app_state.lock().await.active_network.clone();
    for run in runs {
        if let Some(network) = run.network.clone().or_else(|| active.clone()) {
            deliver_script_result(state, app, &network, "status", &run.result).await;
        }
    }
}

/// The chat buffer an event's script output belongs to: the channel, or the sender's
/// query window. Quit has no channel, so its output goes to status.
fn event_buffer(event: &IrcEvent) -> String {
    match event {
        IrcEvent::Message { target, .. } if is_channel_name(target) => target.to_lowercase(),
        IrcEvent::Message { sender, .. } => sender.to_lowercase(),
        IrcEvent::Join { channel, .. } | IrcEvent::Part { channel, .. } => channel.to_lowercase(),
        _ => "status".to_string(),
    }
}

/// One line of script output with the buffer it goes to.
#[derive(Debug, PartialEq, Eq)]
struct ScriptLine {
    network: String,
    buffer: String,
    text: String,
}

/// Places one trigger's output. `-s` lines go to status and `-a` lines to `active`
/// (network, buffer), or to status of `network` when there is no active buffer.
/// Other echo lines and notices go to `default`.
fn place_script_output(
    result: &RunResult,
    network: &str,
    default: &str,
    active: Option<(&str, &str)>,
) -> Vec<ScriptLine> {
    let line = |net: &str, buffer: &str, text: &str| ScriptLine {
        network: net.to_string(),
        buffer: buffer.to_string(),
        text: text.to_string(),
    };
    let mut lines: Vec<ScriptLine> = result
        .effects
        .iter()
        .filter(|effect| effect.is_echo())
        .map(|effect| match effect.target() {
            EchoTarget::Default => line(network, default, effect.text()),
            EchoTarget::Status => line(network, "status", effect.text()),
            EchoTarget::Active => match active {
                Some((net, buffer)) => line(net, buffer, effect.text()),
                // No active window: the caller's window, (not the status window).
                None => line(network, default, effect.text()),
            },
        })
        .collect();
    lines.extend(result.notices.iter().map(|notice| line(network, default, notice)));
    lines
}

// Script editor commands. All rules live in ferric_core::script_files; these
// wrappers only hand the shared store to it.

#[tauri::command]
async fn list_script_files(
    state: State<'_, Arc<AppSharedState>>,
) -> Result<Vec<ScriptFileInfo>, ScriptError> {
    state.scripts.list()
}

#[tauri::command]
async fn read_script_file(
    name: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<ScriptContent, ScriptError> {
    state.scripts.read(&name)
}

// Scripts are loaded only by explicit user action; the editor folder is not an
// inventory of enabled scripts.
#[tauri::command]
async fn load_script_aliases(
    name: String,
    state: State<'_, Arc<AppSharedState>>,
    app_handle: tauri::AppHandle,
) -> Result<Vec<String>, String> {
    if is_python_script(&name) {
        let script = state.scripts.read(&name).map_err(|e| e.message)?;
        let mut py = state.python_runtime.lock().await;
        let (mut notices, run_result) = py.load(&name, &script.content).await?;
        let ops = py.take_dialog_ops();
        drop(py);
        emit_dialog_ops(Some(&app_handle), ops);
        if let Err(e) = remember_loaded(&state.paths.script_dir(), &name) {
            notices.push(format!("{name} is loaded, but it will not load at the next start: {e}"));
        }
        let net = state.app_state.lock().await.active_network.clone();
        if let Some(net) = net {
            deliver_script_result(state.inner().as_ref(), Some(&app_handle), &net, "status", &run_result).await;
        }
        return Ok(notices);
    }
    let (loaded, mut notices) = {
        let mut runtime = state.script_runtime.lock().await;
        load_aliases(&state.scripts, &mut runtime, &name)?
    };
    if let Err(e) = remember_loaded(&state.paths.script_dir(), &loaded) {
        notices.push(format!("{loaded} is loaded, but it will not load at the next start: {e}"));
    }
    // Only LOAD runs here. The rules for /load and /unload say START
    // may follow under gates that are not established, so START is not sent unconditionally.
    run_lifecycle(state.inner().as_ref(), Some(&app_handle), &loaded, "load").await;
    Ok(notices)
}

/// The file, next to connectd.mrc, that lists the scripts to load at start: one name per line.
/// It is `.txt`, so the Scripts Editor does not list it as a script.
const LOADED_SCRIPTS_FILE: &str = "loaded-scripts.txt";

fn read_loaded_list(dir: &Path) -> Vec<String> {
    let file = dir.join(LOADED_SCRIPTS_FILE);
    if !file.is_file() {
        let defaults = ["services.mrc", "channelcentral.py"];
        return defaults
            .iter()
            .filter(|name| dir.join(name).is_file())
            .map(|s| s.to_string())
            .collect();
    }
    fs::read_to_string(file)
        .map(|text| {
            text.lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn write_loaded_list(dir: &Path, names: &[String]) -> Result<(), String> {
    let mut text = names.join("\n");
    if !text.is_empty() {
        text.push('\n');
    }
    fs::write(dir.join(LOADED_SCRIPTS_FILE), text).map_err(|e| format!("{LOADED_SCRIPTS_FILE}: {e}"))
}

/// Adds `name` to the scripts loaded at start, unless it is listed already (names are not case-sensitive).
fn remember_loaded(dir: &Path, name: &str) -> Result<(), String> {
    let mut names = read_loaded_list(dir);
    if !names.iter().any(|n| n.eq_ignore_ascii_case(name)) {
        names.push(name.to_string());
        write_loaded_list(dir, &names)?;
    }
    Ok(())
}

fn forget_loaded(dir: &Path, name: &str) -> Result<(), String> {
    let mut names = read_loaded_list(dir);
    let before = names.len();
    names.retain(|n| !n.eq_ignore_ascii_case(name));
    if names.len() != before {
        write_loaded_list(dir, &names)?;
    }
    Ok(())
}

/// The name the runtime keeps the script under, and the notices of loading it.
fn load_aliases(store: &ScriptStore, runtime: &mut Runtime, name: &str) -> Result<(String, Vec<String>), String> {
    let script = store.read(name).map_err(|e| e.message)?;
    let (accepted, notices) = runtime.load_accepted(&script.name, &script.content);
    // A script that was not taken is an error: it is not remembered and runs no load handler.
    if !accepted {
        return Err(notices.join("; "));
    }
    Ok((script.name, notices))
}

#[tauri::command]
async fn unload_script_aliases(
    name: String,
    state: State<'_, Arc<AppSharedState>>,
    app_handle: tauri::AppHandle,
) -> Result<bool, String> {
    if is_python_script(&name) {
        let mut py = state.python_runtime.lock().await;
        let (unloaded, run_result) = py.unload(&name).await?;
        let ops = py.take_dialog_ops();
        drop(py);
        emit_dialog_ops(Some(&app_handle), ops);
        if unloaded {
            forget_loaded(&state.paths.script_dir(), &name)
                .map_err(|e| format!("unloaded, but it may load at the next start: {e}"))?;
            let net = state.app_state.lock().await.active_network.clone();
            if let Some(net) = net {
                deliver_script_result(state.inner().as_ref(), Some(&app_handle), &net, "status", &run_result).await;
            }
        }
        return Ok(unloaded);
    }
    // The unload handlers run while the script is still loaded.
    run_lifecycle(state.inner().as_ref(), Some(&app_handle), &name, "unload").await;
    let unloaded = state.script_runtime.lock().await.unload(&name);
    if unloaded {
        forget_loaded(&state.paths.script_dir(), &name)
            .map_err(|e| format!("unloaded, but it may load at the next start: {e}"))?;
    }
    Ok(unloaded)
}

fn snapshot_channel_state(app_state: &AppState, network: &str, channel: &str) -> Option<serde_json::Value> {
    let net = app_state.networks.get(network)?;
    let chan = net.buffers.get(&channel.to_lowercase())?;
    if !chan.is_channel {
        return None;
    }
    let my_user = chan.users.get(&net.nick.to_lowercase());
    serde_json::to_value(serde_json::json!({
        "network": network,
        "server": &net.server,
        "connected": net.connected,
        "channel": chan.name,
        "my_nick": net.nick,
        "my_prefix": my_user.and_then(|u| u.prefix).map(|c| c.to_string()),
        "my_prefix_modes": my_user.map(|u| &u.prefix_modes),
        "topic": chan.topic,
        "topic_set_by": chan.topic_set_by,
        "topic_history": chan.topic_history,
        "channel_flags": chan.channel_flags,
        "channel_key": chan.channel_key,
        "channel_limit": chan.channel_limit,
        "users": chan.users,
        "bans": chan.bans,
        "excepts": chan.excepts,
        "invites": chan.invites,
    })).ok()
}

fn emit_dialog_ops(app: Option<&tauri::AppHandle>, ops: Vec<DialogOp>) {
    if ops.is_empty() {
        return;
    }
    if let Some(app) = app {
        for op in ops {
            let _ = app.emit("script-dialog", op);
        }
    }
}

/// The built-in alias a typed /play runs through, and the name of the script that holds it.
const PLAY_SHIM_ALIAS: &str = "ferric.play";
const PLAY_SHIM_SCRIPT: &str = "ferric-builtin.mrc";

/// The /play queue as Play Central shows it.
#[derive(serde::Serialize)]
struct PlayQueueView {
    paused: bool,
    items: Vec<PlayInfo>,
}

/// The requests of the /play queue.
#[tauri::command]
async fn play_queue(state: State<'_, Arc<AppSharedState>>) -> Result<PlayQueueView, String> {
    let runtime = state.script_runtime.lock().await;
    Ok(PlayQueueView { paused: runtime.play_paused(), items: runtime.play_queue() })
}

/// A Play Central action: `pause`, `resume`, `clear`, and `stop`, `up`, `down` or `delay` (by
/// `value` milliseconds) for the request `id`. True when something changed.
#[tauri::command]
async fn play_control(
    action: String,
    id: Option<u64>,
    value: Option<i64>,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<bool, String> {
    let mut runtime = state.script_runtime.lock().await;
    let need_id = || id.ok_or_else(|| format!("play action {action} needs a request"));
    Ok(match action.as_str() {
        "pause" => {
            runtime.play_set_paused(true);
            true
        }
        "resume" => {
            runtime.play_set_paused(false);
            true
        }
        "clear" => {
            runtime.play_clear();
            true
        }
        "stop" => runtime.play_stop(need_id()?),
        "up" => runtime.play_move(need_id()?, true),
        "down" => runtime.play_move(need_id()?, false),
        "delay" => runtime.play_delay(need_id()?, value.unwrap_or(0)),
        other => return Err(format!("unknown play action {other}")),
    })
}

/// Hands the clipboard text to the interpreter for the next `/play -b`.
#[tauri::command]
async fn play_set_clipboard(text: Option<String>, state: State<'_, Arc<AppSharedState>>) -> Result<(), String> {
    state.script_runtime.lock().await.play_set_clipboard(text);
    Ok(())
}

/// Writes plain text to the system clipboard on Linux, where WebKitGTK blocks
/// `navigator.clipboard.writeText()` on `mouseup` and custom URI schemes.
/// Returns `true` when the native clipboard was updated.
#[tauri::command]
async fn write_clipboard(text: String, app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "linux")]
    {
        let (tx, rx) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
            clipboard.set_text(&text);
            clipboard.store();
            let _ = tx.send(true);
        })
        .map_err(|e| format!("Failed to access clipboard: {e}"))?;
        tokio::time::timeout(Duration::from_secs(2), rx)
            .await
            .map_err(|_| "Timed out writing to clipboard".to_string())?
            .map_err(|_| "Clipboard worker exited before replying".to_string())
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (text, app);
        Ok(false)
    }
}

#[derive(serde::Serialize)]
struct ScriptAliasResult {
    effects: Vec<String>,
    notices: Vec<String>,
}

#[tauri::command]
async fn run_script_alias(
    name: String,
    args: Vec<String>,
    network: String,
    buffer: String,
    state: State<'_, Arc<AppSharedState>>,
    app_handle: tauri::AppHandle,
) -> Result<Option<ScriptAliasResult>, String> {
    let me = state.app_state.lock().await.networks.get(&network).map(|n| n.nick.clone()).unwrap_or_default();
    let mut ctx = ScriptContext::new().with_network(network.clone()).with_me(me);
    // The window the alias was run from is its target, as the active window is in the client.
    if buffer != "status" {
        ctx.target = Some(buffer.clone());
    }
    // In a channel window the channel is $chan.
    if is_channel_name(&buffer) {
        ctx = ctx.with_chan(buffer.clone());
    }
    let mut runtime = state.script_runtime.lock().await;
    // /play is a command of the interpreter, and only scripts reach those. A typed /play runs
    // through a one-line alias, unless a script of the user defines its own `play`.
    let name = if name.eq_ignore_ascii_case("play") && !runtime.has_alias("play") {
        if !runtime.has_alias(PLAY_SHIM_ALIAS) {
            runtime.load(PLAY_SHIM_SCRIPT, "alias ferric.play { play $1- }");
        }
        PLAY_SHIM_ALIAS.to_string()
    } else {
        name
    };
    if runtime.has_alias(&name) {
        let result = runtime.run_alias_with_context(&name, &args, &ctx);
        drop(runtime);
        // The output goes where its echo targets say (-a, -s, the window), as for the other script runs.
        deliver_script_result(state.inner().as_ref(), Some(&app_handle), &network, &buffer, &result).await;
        return Ok(Some(ScriptAliasResult { effects: Vec::new(), notices: Vec::new() }));
    }
    drop(runtime);

    let target_chan = if is_channel_name(&buffer) {
        Some(buffer.clone())
    } else if let Some(first) = args.first() {
        if is_channel_name(first) {
            Some(first.clone())
        } else {
            None
        }
    } else {
        None
    };

    let channel_state = if let Some(ref chan) = target_chan {
        let app_state = state.app_state.lock().await;
        snapshot_channel_state(&app_state, &network, chan)
    } else {
        None
    };

    let mut py = state.python_runtime.lock().await;
    if py.has_alias(&name) {
        let result = py.run_alias_with_state(&name, &args, &ctx, channel_state.as_ref()).await;
        let ops = py.take_dialog_ops();
        drop(py);
        emit_dialog_ops(Some(&app_handle), ops);
        deliver_script_result(state.inner().as_ref(), Some(&app_handle), &network, &buffer, &result).await;
        return Ok(Some(ScriptAliasResult { effects: Vec::new(), notices: Vec::new() }));
    }
    drop(py);

    Ok(None)
}

#[tauri::command]
async fn script_dialog_event(
    dialog_id: String,
    event: serde_json::Value,
    network: Option<String>,
    channel: Option<String>,
    state: State<'_, Arc<AppSharedState>>,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    let channel_state = if let (Some(ref net), Some(ref chan)) = (&network, &channel) {
        let app_state = state.app_state.lock().await;
        snapshot_channel_state(&app_state, net, chan)
    } else {
        None
    };

    let me = if let Some(ref net) = network {
        state.app_state.lock().await.networks.get(net).map(|n| n.nick.clone()).unwrap_or_default()
    } else {
        String::new()
    };

    let mut ctx = ScriptContext::new();
    if let Some(ref net) = network {
        ctx = ctx.with_network(net.clone());
    }
    if !me.is_empty() {
        ctx = ctx.with_me(me);
    }
    if let Some(ref chan) = channel {
        ctx = ctx.with_chan(chan.clone());
        ctx.target = Some(chan.clone());
    }

    let mut py = state.python_runtime.lock().await;
    let result = py.dispatch_dialog_event(&dialog_id, &event, &ctx, channel_state.as_ref()).await;
    let ops = py.take_dialog_ops();
    drop(py);

    emit_dialog_ops(Some(&app_handle), ops);

    let net_str = network.as_deref().unwrap_or("");
    let chan_str = channel.as_deref().unwrap_or("");
    deliver_script_result(state.inner().as_ref(), Some(&app_handle), net_str, chan_str, &result).await;

    Ok(())
}

/// The context and the `$1`, `$2`, ... of a popup. The values come from the popup and stay data:
/// they are never parsed as commands.
async fn popup_context(
    state: &AppSharedState,
    network: &str,
    nick: &str,
    nicks: &[String],
    channel: &str,
) -> Result<(ScriptContext, Vec<String>), String> {
    for value in std::iter::once(nick).chain(nicks.iter().map(String::as_str)).chain(std::iter::once(channel)) {
        if value.len() > 512 || value.contains(['\r', '\n', '\0']) {
            return Err("a popup value is not a name".to_string());
        }
    }
    let me = state
        .app_state
        .lock()
        .await
        .networks
        .get(network)
        .map(|n| n.nick.clone())
        .ok_or_else(|| format!("Network '{}' not found", network))?;
    let mut ctx = ScriptContext::new().with_network(network).with_me(me);
    if !channel.is_empty() {
        ctx = ctx.with_chan(channel);
    }
    if !nicks.is_empty() {
        // $snicks: the selected nicks, joined with commas.
        ctx.snicks = Some(nicks.join(","));
    }
    if !nick.is_empty() {
        ctx.nick = Some(nick.to_string());
    }
    let args = if nicks.is_empty() {
        if nick.is_empty() {
            Vec::new()
        } else {
            vec![nick.to_string()]
        }
    } else {
        nicks.to_vec()
    };
    Ok((ctx, args))
}

/// The entries of a popup window kind (`status`, `channel`, `query`, `nicklist`, `menubar`)
/// from the loaded scripts, with their labels evaluated now.
#[tauri::command]
async fn script_menu_nodes(
    network: String,
    window: String,
    nick: String,
    nicks: Vec<String>,
    channel: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<Vec<MenuNode>, String> {
    if !WINDOW_KINDS.contains(&window.as_str()) {
        return Err("no popup menu for this window".to_string());
    }
    let (ctx, args) = popup_context(state.inner().as_ref(), &network, &nick, &nicks, &channel).await?;
    let mut nodes = state.script_runtime.lock().await.menu_nodes(&window, &ctx, &args);
    let mut py = state.python_runtime.lock().await;
    let py_nodes = py.menu_nodes(&window, &ctx, &args).await;
    nodes.extend(py_nodes);
    Ok(nodes)
}

/// Runs a command entry of a popup. Its output goes to the window the popup was opened in.
#[tauri::command]
async fn run_script_menu_item(
    network: String,
    buffer: String,
    address: MenuAddress,
    nick: String,
    nicks: Vec<String>,
    channel: String,
    answers: Vec<String>,
    state: State<'_, Arc<AppSharedState>>,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    if answers.iter().any(|a| a.len() > 512 || a.contains(['\r', '\n', '\0'])) {
        return Err("a prompt answer is not a single line of at most 512 bytes".to_string());
    }
    let (mut ctx, args) = popup_context(state.inner().as_ref(), &network, &nick, &nicks, &channel).await?;
    // The window the entry was opened in is the target, so /say and /me work in a query window.
    if buffer != "status" {
        ctx.target = Some(buffer.clone());
    }

    let channel_state = if !channel.is_empty() {
        let app_state = state.app_state.lock().await;
        snapshot_channel_state(&app_state, &network, &channel)
    } else {
        None
    };

    if let Some(ref py_id) = address.python_id {
        let mut py = state.python_runtime.lock().await;
        let result = py.run_menu_item_with_state(py_id, &ctx, &args, answers, channel_state.as_ref()).await?;
        let ops = py.take_dialog_ops();
        drop(py);
        emit_dialog_ops(Some(&app_handle), ops);
        deliver_script_result(state.inner().as_ref(), Some(&app_handle), &network, &buffer, &result).await;
        return Ok(());
    }
    let result = state
        .script_runtime
        .lock()
        .await
        .run_menu_item(&address, &ctx, &args, answers)?;
    deliver_script_result(state.inner().as_ref(), Some(&app_handle), &network, &buffer, &result).await;
    Ok(())
}

#[tauri::command]
async fn write_script_file(
    name: String,
    content: String,
    expected_mtime: Option<u64>,
    backup: Option<bool>,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<u64, ScriptError> {
    state
        .scripts
        .write_with_backup(&name, &content, expected_mtime, backup.unwrap_or(true))
}

#[tauri::command]
async fn create_script_file(
    name: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<ScriptFileInfo, ScriptError> {
    state.scripts.create(&name)
}

/// One problem of a script text, for the editor. All values are 1-based; `col` and `end_col`
/// count characters. `col` 0 means the whole line.
#[derive(serde::Serialize)]
pub struct ScriptDiagnostic {
    pub line: u32,
    pub col: u32,
    pub end_line: u32,
    pub end_col: u32,
    pub severity: String,
    pub message: String,
}

/// The command and identifier names the editor offers for completion.
#[derive(serde::Serialize)]
pub struct ScriptWords {
    pub commands: Vec<&'static str>,
    pub identifiers: Vec<&'static str>,
}

/// Checks the text of a script as the editor holds it. Nothing is saved or loaded: a `.py`
/// script is compiled by the interpreter that runs the scripts, anything else goes through
/// the .mrc parser, so the editor reports what loading the script would report.
#[tauri::command]
async fn check_script_text(
    name: String,
    content: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<Vec<ScriptDiagnostic>, String> {
    ferric_core::validate_script_name(&name).map_err(|e| e.message)?;
    if content.len() as u64 > ferric_core::script_files::MAX_SCRIPT_BYTES {
        return Err("The text is larger than the 5 MB limit and was not checked.".to_string());
    }
    if is_python_script(&name) {
        let diagnostics = state
            .python_runtime
            .lock()
            .await
            .check_syntax(&name, &content)
            .await?;
        return Ok(diagnostics
            .into_iter()
            .map(|d| ScriptDiagnostic {
                line: d.line as u32,
                col: d.col as u32,
                end_line: d.end_line as u32,
                end_col: d.end_col as u32,
                severity: "error".to_string(),
                message: d.message,
            })
            .collect());
    }
    Ok(ferric_core::mrc::check_script(&content)
        .into_iter()
        .map(|p| ScriptDiagnostic {
            line: p.line as u32,
            col: 0,
            end_line: p.line as u32,
            end_col: 0,
            severity: match p.severity {
                ferric_core::mrc::ProblemSeverity::Error => "error",
                ferric_core::mrc::ProblemSeverity::Warning => "warning",
            }
            .to_string(),
            message: p.message,
        })
        .collect())
}

#[tauri::command]
fn script_words() -> ScriptWords {
    ScriptWords {
        commands: ferric_core::mrc::builtin_commands().to_vec(),
        identifiers: ferric_core::mrc::builtin_identifiers().to_vec(),
    }
}

/// The editor reports unsaved changes so closing the main window can ask first.
#[tauri::command]
fn set_scripts_dirty(dirty: bool, state: State<'_, Arc<AppSharedState>>) {
    state.scripts_dirty.store(dirty, Ordering::SeqCst);
}

/// Runs `exit` scripts once (bounded so a stuck runtime cannot block exit), then quits the app.
async fn finish_exit(state: Arc<AppSharedState>, app_handle: tauri::AppHandle) {
    if state.exiting.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = tokio::time::timeout(
        Duration::from_secs(2),
        run_lifecycle_event(&state, Some(&app_handle), None, "exit", String::new()),
    )
    .await;
    let _ = with_store(&state, |s| {
        keep_side_files(&state.paths, s);
        Ok(())
    });
    app_handle.exit(0);
}

/// Called by the editor after the user chose to leave with unsaved changes.
#[tauri::command]
async fn exit_after_script_prompt(app_handle: tauri::AppHandle, state: State<'_, Arc<AppSharedState>>) -> Result<(), String> {
    finish_exit(state.inner().clone(), app_handle).await;
    Ok(())
}

/// Chat logging switches. Files go to logs\<network>\<target>.log in the project folder.
#[tauri::command]
fn set_logging(
    enabled: bool,
    channel: bool,
    query: bool,
    status: bool,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    let mut settings = state
        .logging
        .lock()
        .map_err(|_| "Logging state unavailable".to_string())?;
    settings.enabled = enabled;
    settings.channel = channel;
    settings.query = query;
    settings.status = status;
    Ok(())
}

/// Connect debug log on or off. File: logs\connect-debug.log in the project folder.
#[tauri::command]
fn set_connect_debug(enabled: bool, state: State<'_, Arc<AppSharedState>>) {
    state.debug_log.set_enabled(enabled);
}

/// Start or stop the identd responder. Binds all interfaces so IRC servers can reach it.
#[tauri::command]
async fn set_identd(
    enabled: bool,
    port: u16,
    username: String,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    let mut slot = state.identd.lock().await;
    if !enabled {
        if let Some(handle) = slot.take() {
            handle.abort();
            let _ = handle.await;
        }
        return Ok(());
    }
    if port == 0 {
        return Err("Identd port must be 1-65535".to_string());
    }
    if !valid_identd_username(&username) {
        return Err(
            "Identd username: at most 32 characters, letters, digits, '-', '_' or '.'".to_string(),
        );
    }
    // Free the old listener first so the same port can be bound again.
    if let Some(handle) = slot.take() {
        handle.abort();
        let _ = handle.await;
    }
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port))
        .await
        .map_err(|error| format!("Identd could not listen on port {}: {}", port, error))?;
    *slot = Some(tokio::spawn(async move {
        let _ = identd::serve(listener, username).await;
    }));
    Ok(())
}

// ---- Language files: JSON files in the `languages` folder next to the app ----

/// Largest language file read or written.
const MAX_LANGUAGE_BYTES: u64 = 1_000_000;

fn languages_dir(state: &AppSharedState) -> PathBuf {
    state.paths.project_dir.join("languages")
}

/// A language code as a file name: `fr`, `pt-br`. Anything else could leave the folder.
fn language_file(state: &AppSharedState, code: &str) -> Result<PathBuf, String> {
    let ok = (2..=11).contains(&code.len())
        && code.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && code.as_bytes()[0].is_ascii_lowercase();
    if !ok {
        return Err(format!("\"{code}\" is not a language code."));
    }
    Ok(languages_dir(state).join(format!("{code}.json")))
}

fn read_limited(path: &Path) -> Result<String, String> {
    let size = fs::metadata(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))?.len();
    if size > MAX_LANGUAGE_BYTES {
        return Err(format!("{} is larger than 1 MB.", path.display()));
    }
    fs::read_to_string(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))
}

/// The text of every `*.json` file in the languages folder. The interface checks each one.
#[tauri::command]
fn list_language_files(state: State<'_, Arc<AppSharedState>>) -> Vec<String> {
    let Ok(dir) = fs::read_dir(languages_dir(&state)) else { return Vec::new() };
    let mut files: Vec<PathBuf> = dir
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json") && !p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("template")))
        .collect();
    files.sort();
    files.into_iter().take(64).filter_map(|p| read_limited(&p).ok()).collect()
}

/// Reads a language file the user picked, for the interface to check before it is saved.
#[tauri::command]
fn read_language_file(path: String) -> Result<String, String> {
    read_limited(Path::new(path.trim().trim_matches('"')))
}

/// Saves a checked language file as `languages/<code>.json`. Returns the path.
#[tauri::command]
fn save_language_file(code: String, text: String, state: State<'_, Arc<AppSharedState>>) -> Result<String, String> {
    if text.len() as u64 > MAX_LANGUAGE_BYTES {
        return Err("The language file is larger than 1 MB.".into());
    }
    let path = language_file(&state, &code)?;
    fs::create_dir_all(languages_dir(&state)).map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| format!("Cannot write {}: {e}", path.display()))?;
    restrict_file(&path);
    Ok(path.display().to_string())
}

/// Removes `languages/<code>.json`.
#[tauri::command]
fn remove_language_file(code: String, state: State<'_, Arc<AppSharedState>>) -> Result<(), String> {
    let path = language_file(&state, &code)?;
    match fs::remove_file(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Cannot remove {}: {e}", path.display())),
        _ => Ok(()),
    }
}

/// Writes the English template for translators as `languages/template.json`. Returns the path.
#[tauri::command]
fn export_language_template(text: String, state: State<'_, Arc<AppSharedState>>) -> Result<String, String> {
    if text.len() as u64 > MAX_LANGUAGE_BYTES {
        return Err("The template is larger than 1 MB.".into());
    }
    let path = languages_dir(&state).join("template.json");
    fs::create_dir_all(languages_dir(&state)).map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| format!("Cannot write {}: {e}", path.display()))?;
    restrict_file(&path);
    Ok(path.display().to_string())
}

/// notes.txt in the project folder; empty text when the file does not exist.
#[tauri::command]
fn read_notes(state: State<'_, Arc<AppSharedState>>) -> Result<String, String> {
    match fs::read_to_string(state.paths.project_dir.join("notes.txt")) {
        Ok(text) => Ok(text),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(error) => Err(format!("Failed to read notes: {}", error)),
    }
}

/// Writes notes.txt through a temp file and a rename, so a crash keeps the old notes.
#[tauri::command]
fn write_notes(text: String, state: State<'_, Arc<AppSharedState>>) -> Result<(), String> {
    if text.len() > MAX_NOTES_BYTES {
        return Err("Notes are too large (64 KiB maximum)".to_string());
    }
    let dir = &state.paths.project_dir;
    fs::create_dir_all(dir).map_err(|e| format!("Failed to create the notes folder: {}", e))?;
    let target = dir.join("notes.txt");
    // A temp file per write, so two writes in one process never share a file.
    static NOTES_WRITES: AtomicU64 = AtomicU64::new(0);
    let seq = NOTES_WRITES.fetch_add(1, Ordering::Relaxed);
    let temp = dir.join(format!("notes.txt.{}.{seq}.tmp", std::process::id()));
    let result = fs::File::create(&temp)
        .and_then(|mut file| {
            restrict_file(&temp);
            file.write_all(text.as_bytes())?;
            file.sync_all()
        })
        .and_then(|_| fs::rename(&temp, &target));
    if let Err(error) = result {
        let _ = fs::remove_file(&temp);
        return Err(format!("Failed to save notes: {}", error));
    }
    Ok(())
}

/// Fetches an RSS or Atom feed text over HTTP/HTTPS, through the configured proxy when there is one.
async fn fetch_public_text(
    url: &str,
    max_bytes: usize,
    proxy_kind: Option<String>,
    proxy_host: Option<String>,
    proxy_port: Option<u16>,
    proxy_username: Option<String>,
    proxy_password: Option<String>,
) -> Result<String, String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("Invalid URL protocol, expected http or https".to_string());
    }
    let parsed = reqwest::Url::parse(url).map_err(|e| format!("Invalid URL: {e}"))?;
    let host = parsed.host_str().ok_or_else(|| "URL has no host".to_string())?;
    if is_local_host(host) {
        return Err("Feed host is a local or private address".to_string());
    }
    let proxy = build_proxy(proxy_kind, proxy_host, proxy_port, proxy_username)?;
    let password = proxy_password.filter(|p| !p.is_empty());
    let client = feed_client(proxy.as_ref(), password.as_deref())?;
    let mut res = client.get(url).send().await.map_err(|e| {
        let refused = std::iter::successors(Some(&e as &dyn std::error::Error), |e| e.source())
            .any(|e| e.to_string() == RESOLVES_LOCAL);
        if refused { RESOLVES_LOCAL.to_string() } else { e.to_string() }
    })?;
    if !res.status().is_success() {
        return Err(format!("HTTP error {}", res.status()));
    }
    if res.content_length().is_some_and(|n| n > max_bytes as u64) {
        return Err(format!("Response is larger than {} KiB", max_bytes / 1024));
    }
    // Read the body in chunks and stop at the limit, so a huge file cannot fill memory.
    let mut body: Vec<u8> = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        if body.len() + chunk.len() > max_bytes {
            return Err(format!("Response is larger than {} KiB", max_bytes / 1024));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&body).into_owned())
}

#[tauri::command]
async fn fetch_rss_feed(
    url: String,
    proxy_kind: Option<String>,
    proxy_host: Option<String>,
    proxy_port: Option<u16>,
    proxy_username: Option<String>,
    proxy_password: Option<String>,
) -> Result<String, String> {
    fetch_public_text(&url, RSS_MAX_BYTES, proxy_kind, proxy_host, proxy_port, proxy_username, proxy_password).await
}

#[tauri::command]
async fn lookup_local_ip(
    host: String,
    proxy_kind: Option<String>,
    proxy_host: Option<String>,
    proxy_port: Option<u16>,
    proxy_username: Option<String>,
    proxy_password: Option<String>,
) -> Result<String, String> {
    let trimmed = host.trim();
    if trimmed.is_empty() || !trimmed.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') {
        return Err("Invalid lookup host".to_string());
    }
    let url = format!("https://{trimmed}");
    fetch_public_text(&url, 4096, proxy_kind, proxy_host, proxy_port, proxy_username, proxy_password).await
}

/// How the certificate of an UnrealIRCd RPC server is checked.
#[derive(Debug, PartialEq, Eq)]
enum RpcTls {
    /// Plain http:// to this computer, or https:// with the normal public authority check.
    Normal,
    /// Any certificate: only for this computer.
    AcceptAny,
    /// Self-signed allowed for another host: its certificate is remembered on first use.
    TrustOnFirstUse,
}

fn is_loopback_host(host: &str) -> bool {
    let host = host.trim_start_matches('[').trim_end_matches(']');
    host.eq_ignore_ascii_case("localhost") || host.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// The check for an RPC URL. The RPC password would go out in clear over http:// or to anyone
/// presenting a certificate, so both are only allowed for this computer.
fn rpc_tls(scheme: &str, host: &str, allow_self_signed: bool) -> Result<RpcTls, String> {
    let loopback = is_loopback_host(host);
    match scheme {
        "http" if loopback => Ok(RpcTls::Normal),
        "http" => Err("RPC over http:// is only allowed to this computer. Use https://.".to_string()),
        "https" if !allow_self_signed => Ok(RpcTls::Normal),
        "https" if loopback => Ok(RpcTls::AcceptAny),
        "https" => Ok(RpcTls::TrustOnFirstUse),
        _ => Err("RPC URL must start with https:// or http://".to_string()),
    }
}

/// An error with its causes, so a refused certificate shows why.
fn error_chain(error: &dyn std::error::Error) -> String {
    let mut text = error.to_string();
    let mut source = error.source();
    while let Some(cause) = source {
        let cause_text = cause.to_string();
        if !text.contains(&cause_text) {
            text = format!("{text}: {cause_text}");
        }
        source = cause.source();
    }
    text
}

#[tauri::command]
async fn unreal_jsonrpc(
    url: String,
    username: String,
    password: String,
    method: String,
    params: Option<serde_json::Value>,
    insecure_tls: Option<bool>,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<serde_json::Value, String> {
    unreal_rpc_call(&state.paths, &url, username, password, method, params, insecure_tls.unwrap_or(false)).await
}

async fn unreal_rpc_call(
    paths: &AppConfigPaths,
    url: &str,
    username: String,
    password: String,
    method: String,
    params: Option<serde_json::Value>,
    insecure_tls: bool,
) -> Result<serde_json::Value, String> {
    let trimmed = url.trim();
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "RPC URL must start with https:// or http://".to_string())?;
    let host = parsed.host_str().unwrap_or_default().trim_start_matches('[').trim_end_matches(']').to_string();
    let body = serde_json::json!({
        "jsonrpc": "2.0",
        "method": method,
        "params": params.unwrap_or_else(|| serde_json::json!({})),
        "id": 1
    });
    let mut builder = reqwest::Client::builder().timeout(std::time::Duration::from_secs(10));
    match rpc_tls(parsed.scheme(), &host, insecure_tls)? {
        RpcTls::Normal => {}
        RpcTls::AcceptAny => builder = builder.danger_accept_invalid_certs(true),
        RpcTls::TrustOnFirstUse => {
            let port = parsed.port_or_known_default().unwrap_or(443);
            let pin = trust_on_first_use(paths, &host, port, None, None).await?;
            let tls = ferric_core::connection::client::https_tls_config(pin.as_deref())?;
            builder = builder.use_preconfigured_tls(tls);
        }
    }
    let client = builder.build().map_err(|e| format!("HTTP client error: {e}"))?;
    let mut req = client.post(trimmed).header("Content-Type", "application/json");
    if !username.trim().is_empty() || !password.is_empty() {
        req = req.basic_auth(username, Some(password));
    }
    let resp = req
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| format!("RPC request failed: {}", error_chain(&e)))?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("RPC read failed: {e}"))?;
    if !status.is_success() {
        return Err(format!("HTTP {status}: {text}"));
    }
    let json: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| format!("Invalid JSON response: {e}"))?;
    if let Some(err) = json.get("error").filter(|v| !v.is_null()) {
        return Err(err.to_string());
    }
    Ok(json.get("result").cloned().unwrap_or(json))
}

/// Largest RSS feed that is read, in bytes.
const RSS_MAX_BYTES: usize = 2 * 1024 * 1024;

/// The HTTP client for a feed read. Without a proxy, resolved public addresses are pinned per
/// request to prevent DNS-rebinding TOCTOU. With an HTTP proxy, traffic goes through that proxy.
/// SOCKS is not available to the feed client, so feeds are refused rather than sent around the proxy.
const RESOLVES_LOCAL: &str = "Feed host resolves to a local or private address";

/// Name lookup for feeds without a proxy: refuses a name with any local or private address. Every
/// connection, redirects included, resolves through it, so a name cannot lead to the local network.
struct PublicOnly;

impl reqwest::dns::Resolve for PublicOnly {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        Box::pin(async move {
            let addrs: Vec<std::net::SocketAddr> = tokio::net::lookup_host((name.as_str(), 0)).await?.collect();
            if addrs.iter().any(|a| is_local_host(&a.ip().to_string())) {
                return Err(RESOLVES_LOCAL.into());
            }
            Ok(Box::new(addrs.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

fn feed_client(proxy: Option<&ProxyConfig>, password: Option<&str>) -> Result<reqwest::Client, String> {
    let mut builder = feed_client_builder();
    // Through a proxy the proxy resolves the feed's name, and the proxy itself may be local.
    if proxy.is_none() {
        builder = builder.dns_resolver(std::sync::Arc::new(PublicOnly));
    }
    if let Some(cfg) = proxy {
        if cfg.kind != ProxyKind::HttpConnect {
            return Err("Feeds cannot use a SOCKS proxy. Use an HTTP proxy, or turn the proxy off.".to_string());
        }
        let host = if cfg.host.contains(':') { format!("[{}]", cfg.host) } else { cfg.host.clone() };
        let mut route = reqwest::Proxy::all(format!("http://{host}:{}", cfg.port)).map_err(|e| e.to_string())?;
        if let (Some(user), Some(pass)) = (cfg.username.as_deref(), password) {
            route = route.basic_auth(user, pass);
        }
        builder = builder.proxy(route);
    }
    builder.build().map_err(|e| e.to_string())
}

/// Settings shared by every feed client. Redirects are followed at most five times, and never to
/// a local or private address: a public feed must not be able to make the app read internal hosts.
/// This check sees address literals; names are checked by `PublicOnly`.
fn feed_client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .user_agent(concat!("Ferric/", env!("CARGO_PKG_VERSION"), " (RSS Reader)"))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                attempt.error("too many redirects")
            } else if attempt.url().host_str().is_some_and(is_local_host) {
                attempt.error("a redirect to a local or private address was refused")
            } else {
                attempt.follow()
            }
        }))
}

/// Loopback, private, CGNAT, multicast, link-local and unspecified addresses, and `localhost` names.
fn is_local_host(host: &str) -> bool {
    let host = host.trim_start_matches('[').trim_end_matches(']');
    let lower = host.to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") {
        return true;
    }
    match host.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(ip)) => local_v4(ip),
        Ok(std::net::IpAddr::V6(ip)) => {
            // ::ffff:127.0.0.1 and the other IPv4-in-IPv6 forms name an IPv4 address.
            if ip.to_ipv4().is_some_and(local_v4) {
                return true;
            }
            let first = ip.segments()[0];
            ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
        }
        Err(_) => false,
    }
}

fn local_v4(ip: std::net::Ipv4Addr) -> bool {
    let o = ip.octets();
    let is_cgnat = o[0] == 100 && (o[1] & 0xc0) == 64;
    ip.is_loopback() || ip.is_private() || ip.is_link_local() || ip.is_unspecified() || ip.is_broadcast() || ip.is_multicast() || is_cgnat
}

#[cfg(test)]
mod local_host_tests {
    use super::is_local_host;

    #[test]
    fn the_rpc_password_goes_unchecked_only_to_this_computer() {
        use super::{rpc_tls, RpcTls};
        assert_eq!(rpc_tls("http", "127.0.0.1", false), Ok(RpcTls::Normal));
        assert!(rpc_tls("http", "irc.example.org", true).is_err());
        assert!(rpc_tls("ftp", "127.0.0.1", true).is_err());
        assert_eq!(rpc_tls("https", "irc.example.org", false), Ok(RpcTls::Normal));
        assert_eq!(rpc_tls("https", "localhost", true), Ok(RpcTls::AcceptAny));
        assert_eq!(rpc_tls("https", "::1", true), Ok(RpcTls::AcceptAny));
        assert_eq!(rpc_tls("https", "10.0.0.5", true), Ok(RpcTls::TrustOnFirstUse));
        assert_eq!(rpc_tls("https", "irc.example.org", true), Ok(RpcTls::TrustOnFirstUse));
        // reqwest takes the pinned setup: a different rustls version would fail here.
        let pinned = ferric_core::connection::client::https_tls_config(Some(&"ab".repeat(32))).unwrap();
        assert!(reqwest::Client::builder().use_preconfigured_tls(pinned).build().is_ok());
        assert!(ferric_core::connection::client::https_tls_config(Some("junk")).is_err());
    }

    #[test]
    fn local_addresses_are_refused_in_every_form() {
        for host in [
            "localhost",
            "127.0.0.1",
            "10.1.2.3",
            "169.254.169.254",
            "[::1]",
            "[::ffff:127.0.0.1]",
            "[::ffff:169.254.169.254]",
            "[fd00::1]",
            "[fe80::1]",
        ] {
            assert!(is_local_host(host), "{host}");
        }
        for host in ["example.com", "8.8.8.8", "[2606:4700::1111]"] {
            assert!(!is_local_host(host), "{host}");
        }
    }

    #[tokio::test]
    async fn a_feed_name_that_resolves_to_a_local_address_is_refused() {
        use reqwest::dns::Resolve;
        let err = super::PublicOnly.resolve("localhost".parse().unwrap()).await.err().unwrap();
        assert_eq!(err.to_string(), super::RESOLVES_LOCAL);
        // "localhost." passes the name check, so only the lookup can refuse it, on the first request
        // as on every redirect.
        assert!(!is_local_host("localhost."));
        if tokio::net::lookup_host(("localhost.", 80)).await.is_err() {
            return; // this system does not resolve the dotted form
        }
        let result = super::fetch_public_text("http://localhost./feed", 1024, None, None, None, None, None).await;
        assert_eq!(result.unwrap_err(), super::RESOLVES_LOCAL);
    }
}

/// Whether a URL may be handed to the system opener: http or https, at most 2048
/// bytes, and no whitespace, control characters or quotes.
fn external_url_allowed(url: &str) -> bool {
    (url.starts_with("http://") || url.starts_with("https://"))
        && url.len() <= 2048
        && url
            .chars()
            .all(|c| !c.is_control() && !c.is_whitespace() && !matches!(c, '"' | '\'' | '<' | '>' | '`'))
}

/// Whether a link is `mailto:` with exactly one plain address. Only these characters pass, so no
/// parameters, escapes or further addresses reach the mail program.
fn mailto_allowed(url: &str) -> bool {
    let Some((name, domain)) = url.strip_prefix("mailto:").and_then(|address| address.split_once('@')) else {
        return false;
    };
    let plain = |part: &str, extra: &str| {
        !part.is_empty() && part.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
    };
    url.len() <= 261 && plain(name, "._+-") && plain(domain, ".-")
}

/// `latest` is newer than `current`. Both are `major.minor.patch`, with or without a leading `v`.
fn version_is_newer(latest: &str, current: &str) -> bool {
    fn parts(raw: &str) -> [u64; 3] {
        let mut out = [0u64; 3];
        for (i, piece) in raw.trim().trim_start_matches('v').split('.').take(3).enumerate() {
            let digits: String = piece.chars().take_while(|c| c.is_ascii_digit()).collect();
            out[i] = digits.parse().unwrap_or(0);
        }
        out
    }
    parts(latest) > parts(current)
}

/// The download for this operating system, from a GitHub release `assets` array.
fn update_asset_url(assets: &serde_json::Value) -> Option<String> {
    let needle = if cfg!(windows) { "windows-x64.zip" } else { "linux-x64.tar.gz" };
    assets.as_array()?.iter().find_map(|asset| {
        let name = asset.get("name")?.as_str()?;
        if name.contains(needle) {
            asset.get("browser_download_url")?.as_str().map(str::to_string)
        } else {
            None
        }
    })
}

#[derive(serde::Serialize)]
struct UpdateOffer {
    version: String,
    url: String,
}

/// Compares this build with the public GitHub latest release. `Ok(None)` means nothing newer.
/// The linked file is the zip or tar.gz. It does not install itself.
#[tauri::command]
async fn check_update() -> Result<Option<UpdateOffer>, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .user_agent("Ferric")
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .get("https://api.github.com/repos/DEADC1DE/Ferric/releases/latest")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status()));
    }
    let body = res.text().await.map_err(|e| e.to_string())?;
    if body.len() > 1_000_000 {
        return Err("update response is too large".to_string());
    }
    let json: serde_json::Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    let tag = json.get("tag_name").and_then(|v| v.as_str()).unwrap_or("");
    if !version_is_newer(tag, env!("CARGO_PKG_VERSION")) {
        return Ok(None);
    }
    let url = json.get("assets").and_then(update_asset_url).or_else(|| {
        json.get("html_url").and_then(|v| v.as_str()).map(str::to_string)
    });
    let Some(url) = url.filter(|u| external_url_allowed(u)) else {
        return Ok(None);
    };
    Ok(Some(UpdateOffer {
        version: tag.trim().trim_start_matches('v').to_string(),
        url,
    }))
}

#[cfg(test)]
mod update_check_tests {
    use super::{update_asset_url, version_is_newer};

    #[test]
    fn a_higher_version_is_newer_and_the_same_version_is_not() {
        assert!(version_is_newer("v0.1.10", "0.1.9"));
        assert!(version_is_newer("0.2.0", "0.1.9"));
        assert!(!version_is_newer("v0.1.9", "0.1.9"));
        assert!(!version_is_newer("v0.1.8", "0.1.9"));
    }

    #[test]
    fn the_asset_url_matches_this_operating_system() {
        let assets = serde_json::json!([
            { "name": "Ferric-v0.1.9-linux-x64.tar.gz", "browser_download_url": "https://example.invalid/linux.tar.gz" },
            { "name": "Ferric-v0.1.9-windows-x64.zip", "browser_download_url": "https://example.invalid/windows.zip" }
        ]);
        let url = update_asset_url(&assets).unwrap();
        let needle = if cfg!(windows) { "windows.zip" } else { "linux.tar.gz" };
        assert!(url.ends_with(needle), "{url}");
    }
}

/// Opens a URL in the user's default browser, or a mail address in the mail program, safely.
#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    if !external_url_allowed(&url) && !mailto_allowed(&url) {
        return Err("Only http and https URLs without spaces or control characters can be opened".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        // rundll32 receives the URL as one argument. cmd.exe would read & | ^ % in it as syntax.
        std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        let mut child = std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
        // Without the wait the ended process stays as a zombie until Ferric closes.
        std::thread::spawn(move || child.wait());
    }
    Ok(())
}

/// View > Full Screen.
#[tauri::command]
fn set_fullscreen(enabled: bool, window: tauri::WebviewWindow) -> Result<(), String> {
    window.set_fullscreen(enabled).map_err(|e| e.to_string())
}

/// View > On Top.
#[tauri::command]
fn set_always_on_top(enabled: bool, window: tauri::WebviewWindow) -> Result<(), String> {
    window.set_always_on_top(enabled).map_err(|e| e.to_string())
}

/// The display number when DISPLAY names this machine. `None` for another host or a form not known
/// here: GTK connects to those and reports a real failure itself.
#[cfg(any(target_os = "linux", test))]
fn local_x11_display(display: &str) -> Option<u16> {
    let (host, rest) = display.rsplit_once(':')?;
    if !matches!(host, "" | "unix" | "localhost" | "127.0.0.1") {
        return None;
    }
    rest.split('.').next()?.parse().ok()
}

#[cfg(test)]
mod display_tests {
    use super::{local_x11_display, vendor_has_hw_3d};

    #[test]
    fn only_displays_of_this_machine_are_checked() {
        assert_eq!(local_x11_display(":0"), Some(0));
        assert_eq!(local_x11_display(":1.0"), Some(1));
        assert_eq!(local_x11_display("unix:0"), Some(0));
        assert_eq!(local_x11_display("localhost:10.0"), Some(10));
        assert_eq!(local_x11_display(":65535"), Some(65535));
        for other in ["mybox:10.0", "192.0.2.1:0", "[::1]:0", "/tmp/launch/x:0", ":", ":70000", "0"] {
            assert_eq!(local_x11_display(other), None, "{other}");
        }
    }

    #[test]
    fn software_and_non_virgl_virtual_gpus_are_detected() {
        assert!(!vendor_has_hw_3d("0x1234", None));
        assert!(!vendor_has_hw_3d("0x1b36", None));
        assert!(!vendor_has_hw_3d("0x1af4", Some("01000000")));
        assert!(!vendor_has_hw_3d("0x1af4", None));
        assert!(vendor_has_hw_3d("0x1af4", Some("11000000")));
        assert!(vendor_has_hw_3d("0x8086", None));
        assert!(vendor_has_hw_3d("0x1002", None));
        assert!(vendor_has_hw_3d("0x10de", None));
    }
}

#[cfg(any(target_os = "linux", test))]
fn vendor_has_hw_3d(vendor: &str, virtio_features: Option<&str>) -> bool {
    // 0x1234 = QEMU/Bochs stdvga, 0x1b36 = Red Hat QXL (no hardware 3D).
    if matches!(vendor, "0x1234" | "0x1b36") {
        return false;
    }
    // 0x1af4 = Virtio GPU: hardware 3D is active only when VIRTIO_GPU_F_VIRGL (bit 0) is set.
    if vendor == "0x1af4" {
        return virtio_features.is_some_and(|f| f.trim().starts_with('1'));
    }
    true
}

#[cfg(target_os = "linux")]
static SOFTWARE_DISPLAY: std::sync::OnceLock<bool> = std::sync::OnceLock::new();

#[cfg(target_os = "linux")]
fn is_software_or_remote_gpu() -> bool {
    if std::env::var_os("XRDP_SESSION").is_some_and(|v| !v.is_empty()) {
        return true;
    }
    if std::env::var_os("LIBGL_ALWAYS_SOFTWARE")
        .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"))
    {
        return true;
    }
    let Ok(entries) = std::fs::read_dir("/sys/class/drm") else {
        return false;
    };
    let mut found_gpu = false;
    let mut any_hw_3d = false;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !name.starts_with("card") || name.contains('-') {
            continue;
        }
        let dev = entry.path().join("device");
        let Ok(vendor) = std::fs::read_to_string(dev.join("vendor")) else {
            continue;
        };
        let vendor = vendor.trim();
        let virtio_features = if vendor == "0x1af4" {
            std::fs::read_dir(&dev).ok().and_then(|dir| {
                dir.flatten().find_map(|sub| {
                    if sub.file_name().to_string_lossy().starts_with("virtio") {
                        std::fs::read_to_string(sub.path().join("features")).ok()
                    } else {
                        None
                    }
                })
            })
        } else {
            None
        };
        found_gpu = true;
        if vendor_has_hw_3d(vendor, virtio_features.as_deref()) {
            any_hw_3d = true;
        }
    }
    found_gpu && !any_hw_3d
}

/// Whether WebKitGTK is running with software rendering or over an xrdp session.
/// Always false on Windows/macOS so desktop behavior there stays unchanged.
#[tauri::command]
fn is_software_display() -> bool {
    #[cfg(target_os = "linux")]
    {
        return *SOFTWARE_DISPLAY.get().unwrap_or(&false)
            || std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_some_and(|v| v == "1");
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

#[cfg(target_os = "linux")]
fn is_display_accessible() -> bool {
    // 1. Wayland detection (KDE Plasma / GNOME Wayland)
    if let Ok(wayland_display) = std::env::var("WAYLAND_DISPLAY") {
        if !wayland_display.is_empty() {
            if let Ok(runtime_dir) = std::env::var("XDG_RUNTIME_DIR") {
                if std::path::Path::new(&runtime_dir).join(&wayland_display).exists() {
                    return true;
                }
            } else if std::path::Path::new("/run/user").exists() {
                if let Ok(entries) = std::fs::read_dir("/run/user") {
                    for entry in entries.flatten() {
                        if entry.path().join(&wayland_display).exists() {
                            return true;
                        }
                    }
                }
            } else {
                return true;
            }
        }
    }

    // 2. X11 detection (Xorg / XWayland)
    if let Ok(display) = std::env::var("DISPLAY") {
        if display.is_empty() {
            return false;
        }
        let Some(num) = local_x11_display(&display) else {
            return true;
        };
        let socket_path = format!("/tmp/.X11-unix/X{num}");
        if std::path::Path::new(&socket_path).exists() {
            return true;
        }
        // An X server in another container or namespace may only offer the abstract socket.
        use std::os::linux::net::SocketAddrExt;
        if std::os::unix::net::SocketAddr::from_abstract_name(&socket_path)
            .is_ok_and(|addr| std::os::unix::net::UnixStream::connect_addr(&addr).is_ok())
        {
            return true;
        }
        if let Some(port) = 6000u16.checked_add(num) {
            for ip in [std::net::IpAddr::from([127, 0, 0, 1]), std::net::Ipv6Addr::LOCALHOST.into()] {
                let timeout = std::time::Duration::from_millis(200);
                if std::net::TcpStream::connect_timeout(&(ip, port).into(), timeout).is_ok() {
                    return true;
                }
            }
        }
    }
    false
}

fn main() {
    // NVIDIA's driver ends WebKitGTK on Wayland with a protocol error when explicit sync is on.
    // Set here, because changing the environment is only safe before the runtime starts threads.
    #[cfg(target_os = "linux")]
    if std::path::Path::new("/sys/module/nvidia").exists()
        && (std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v| !v.is_empty())
            || std::env::var_os("XDG_SESSION_TYPE").is_some_and(|v| v == "wayland"))
        && std::env::var_os("__NV_DISABLE_EXPLICIT_SYNC").is_none()
    {
        std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1");
    }
    // On xrdp or VMs without hardware 3D (Mesa llvmpipe), WebKitGTK's accelerated compositor
    // spins multiple CPU cores. Disable it before spawning threads.
    #[cfg(target_os = "linux")]
    {
        let sw = is_software_or_remote_gpu();
        let _ = SOFTWARE_DISPLAY.set(sw);
        if sw && std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none() {
            std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
        }
    }
    run();
}

#[tokio::main]
async fn run() {
    #[cfg(target_os = "linux")]
    {
        if !is_display_accessible() {
            eprintln!("\n[Ferric] No reachable display server found (DISPLAY or WAYLAND_DISPLAY not available).");
            eprintln!("Ferric needs a graphical environment (X11/Wayland).\n");
            eprintln!("Ways to start it:");
            eprintln!("  1. Headless test (no window):       xvfb-run ferric-app");
            eprintln!("  2. Remote over SSH:                 ssh -X user@host (with a local X server)");
            eprintln!("  3. Secure remote (pixels only):     Xpra or a VNC tunnel over SSH");
            eprintln!("  4. Local desktop (monitor):         DISPLAY=:0 ferric-app\n");
            eprintln!("Security note for remote use:");
            eprintln!("  - Plain X11 forwarding (ssh -X / -Y) gives the app access to the local keyboard and clipboard.");
            eprintln!("  - For sensitive environments, Xpra or a VNC tunnel over SSH is recommended.\n");
            std::process::exit(1);
        }

        if let Ok(display) = std::env::var("DISPLAY") {
            let is_remote_ssh = std::env::var_os("SSH_CONNECTION").is_some()
                || std::env::var_os("SSH_CLIENT").is_some()
                || display.starts_with("localhost:")
                || display.starts_with("127.0.0.1:");
            if is_remote_ssh {
                eprintln!("[Ferric security note] SSH X11 forwarding is active (DISPLAY={display}).");
                eprintln!("  X11 forwarding gives the app access to the local keyboard and clipboard.");
                eprintln!("  For the best isolation, Xpra or a VNC tunnel over SSH is recommended.");
            }
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let paths = resolve_config_paths(app.handle())?;
            let log_dir = paths.project_dir.join("logs");
            // The scripts loaded in the last session load again, without a manual load.
            let script_dir = paths.script_dir();
            let scripts = ScriptStore::new(script_dir.clone());
            let mut runtime = Runtime::new();
            let store = open_server_store(&paths)?;
            keep_side_files(&paths, &store);
            private_dir(&log_dir);
            restrict_file(&paths.project_dir.join("notes.txt"));
            for name in read_loaded_list(&script_dir) {
                if !is_python_script(&name) {
                    let _ = load_aliases(&scripts, &mut runtime, &name);
                }
            }
            let perf = Arc::new(PerfTelemetry::default());
            let python_runtime = Mutex::new(PythonRuntime::new(
                paths.project_dir.clone(),
                paths.app_config_dir.clone(),
            ).with_perf(Arc::clone(&perf)));
            let state = Arc::new(AppSharedState {
                app_state: Mutex::new(AppState::new()),
                clients: Mutex::new(HashMap::new()),
                connecting: Mutex::new(HashMap::new()),
                next_conn_id: AtomicU64::new(1),
                scripts,
                script_runtime: Mutex::new(runtime),
                python_runtime,
                script_budgets: std::sync::Mutex::new(HashMap::new()),
                reconnect: std::sync::Mutex::new(HashMap::new()),
                server_store: std::sync::Mutex::new(store),
                paths,
                scripts_dirty: AtomicBool::new(false),
                exiting: AtomicBool::new(false),
                allow_self_signed: AtomicBool::new(true),
                reconnect_prefs: std::sync::Mutex::new(ReconnectPrefs::default()),
                skip_motd: AtomicBool::new(false),
                query_auto_keyx: AtomicBool::new(true),
                fish_prefs: Arc::new(std::sync::Mutex::new(FishPrefs::default())),
                minimize_to_tray: AtomicBool::new(false),
                python_autoloaded: AtomicBool::new(false),
                debug_log: Arc::new(DebugLog::new(log_dir.clone())),
                logging: std::sync::Mutex::new(LogSettings {
                    enabled: false,
                    writer: LogWriter::start(ChatLog::new(log_dir.clone())),
                    channel: false,
                    query: false,
                    status: false,
                    dir: log_dir.clone(),
                }),
                identd: Mutex::new(None),
                dh_pending: std::sync::Mutex::new(HashMap::new()),
                dh_init_rate: std::sync::Mutex::new(DhInitRate::default()),
                auto_dh_cooldown: std::sync::Mutex::new(HashMap::new()),
                perf: Arc::clone(&perf),
            });
            spawn_perf_logger(Arc::clone(&perf), log_dir);
            let weak = Arc::downgrade(&state);
            if let Ok(mut runtime) = state.script_runtime.try_lock() {
                runtime.set_chat_reader(Box::new(move |net, window| weak.upgrade().and_then(|st| chat_lines(&st, net, window))));
            }
            spawn_timer_driver(Arc::clone(&state), app.handle().clone());
            // start: once per launch, after the saved scripts are loaded.
            let start_state = Arc::clone(&state);
            let start_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                run_lifecycle_event(&start_state, Some(&start_handle), None, "start", String::new()).await;
            });
            app.manage(state);
            if let Some(window) = app.get_webview_window("main") {
                disable_browser_find(&window);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let dirty = window
                        .try_state::<Arc<AppSharedState>>()
                        .map(|state| state.scripts_dirty.load(Ordering::SeqCst))
                        .unwrap_or(false);
                    if dirty {
                        api.prevent_close();
                        let _ = window.emit("script-close-requested", ());
                    } else if let Some(state) = window.try_state::<Arc<AppSharedState>>() {
                        // exit: run off the UI thread so scripts cannot deadlock window close.
                        let state = state.inner().clone();
                        if !state.exiting.load(Ordering::SeqCst) {
                            api.prevent_close();
                            let handle = window.app_handle().clone();
                            tauri::async_runtime::spawn(finish_exit(state, handle));
                        }
                    }
                }
                WindowEvent::Focused(true) => {
                    if let Some(win) = window.app_handle().get_webview_window(window.label()) {
                        set_webview_low_memory(&win, false);
                    }
                    // appactive: the application window got focus; the active network's scripts run.
                    if let Some(state) = window.try_state::<Arc<AppSharedState>>() {
                        let state = state.inner().clone();
                        let handle = window.app_handle().clone();
                        tauri::async_runtime::spawn(async move {
                            let network = {
                                let mut app = state.app_state.lock().await;
                                app.set_window_focused(true);
                                app.active_network.clone()
                            };
                            run_lifecycle_event(&state, Some(&handle), network.as_deref(), "appactive", String::new()).await;
                        });
                    }
                }
                WindowEvent::Focused(false) => {
                    if let Some(state) = window.try_state::<Arc<AppSharedState>>() {
                        let state = state.inner().clone();
                        tauri::async_runtime::spawn(async move {
                            state.app_state.lock().await.set_window_focused(false);
                        });
                    }
                }
                WindowEvent::Resized(_) => {
                    let minimized = window.is_minimized().unwrap_or(false);
                    if let Some(win) = window.app_handle().get_webview_window(window.label()) {
                        set_webview_low_memory(&win, minimized);
                    }
                    if minimized {
                        if let Some(state) = window.try_state::<Arc<AppSharedState>>() {
                            let shared = state.inner().clone();
                            tauri::async_runtime::spawn(async move {
                                shared.app_state.lock().await.set_window_focused(false);
                            });
                            if state.minimize_to_tray.load(Ordering::Relaxed) {
                                #[cfg(not(target_os = "linux"))]
                                hide_to_tray(window);
                                // The tray can be missing or gone. Asked off the main thread, so
                                // the window may be back by the time the answer is there.
                                #[cfg(target_os = "linux")]
                                {
                                    let window = window.clone();
                                    std::thread::spawn(move || {
                                        if tray_host_present() && window.is_minimized().unwrap_or(false) {
                                            hide_to_tray(&window);
                                        }
                                    });
                                }
                            }
                        }
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            connect_network,
            connect_remembered,
            close_network,
            load_connectd,
            send_message,
            send_chat_lines,
            send_reaction,
            redact_message,
            load_older_chathistory,
            search_all_history,
            send_raw,
            avatar::fetch_avatar,
            avatar::fetch_link_preview,
            tls_fingerprint,
            set_allow_self_signed,
            set_reconnect_prefs,
            set_skip_motd,
            set_query_auto_keyx,
            set_query_focus_on_open,
            set_irc_prefs,
            set_ignore_rules,
            set_fish_prefs,
            set_minimize_to_tray,
            is_software_display,
            set_python_settings,
            get_fish_keys,
            get_buffer_fish_key,
            get_buffer_fish_mode,
            save_fish_key_entry,
            delete_fish_key_entry,
            get_server_list,
            save_server_list,
            server_store_status,
            unlock_server_store,
            load_ui_state,
            save_ui_state,
            forget_login_unlock,
            set_server_master_password,
            forget_server_master,
            import_blow_ini,
            get_server_order,
            save_server_order,
            start_dh1080,
            open_query,
            close_buffer,
            set_active_buffer,
            get_state,
            get_backend_perf,
            get_buffer_history,
            clear_buffer_history,
            list_script_files,
            read_script_file,
            load_script_aliases,
            unload_script_aliases,
            run_script_alias,
            play_queue,
            play_control,
            play_set_clipboard,
            write_clipboard,
            script_dialog_event,
            script_menu_nodes,
            run_script_menu_item,
            write_script_file,
            create_script_file,
            check_script_text,
            script_words,
            set_scripts_dirty,
            exit_after_script_prompt,
            set_fullscreen,
            set_always_on_top,
            set_logging,
            set_connect_debug,
            set_identd,
            read_notes,
            list_language_files,
            read_language_file,
            save_language_file,
            remove_language_file,
            export_language_template,
            write_notes,
            fetch_rss_feed,
            lookup_local_ip,
            check_update,
            open_external_url,
            unreal_jsonrpc
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ferric application");
}

// ---- Server manager: the server list in ferric.db ----

/// What the Server manager shows: the server rows and the revision to pass back on save.
#[derive(serde::Serialize)]
struct ServerListView {
    file: String,
    rows: Vec<ServerRow>,
    mtime: Option<u64>,
}

/// The database next to where connectd.mrc was; a connectd.mrc found there is imported once.
fn open_server_store(paths: &AppConfigPaths) -> Result<ServerStore, String> {
    ServerStore::open(&paths.connectd_mrc.with_file_name("ferric.db")).map_err(|e| e.to_string())
}

/// The settings and address book of the interface, as kept in `ferric.db`.
#[tauri::command]
async fn load_ui_state(state: State<'_, Arc<AppSharedState>>) -> Result<BTreeMap<String, String>, String> {
    with_store(&state, |s| s.ui_state())
}

#[tauri::command]
async fn save_ui_state(set: BTreeMap<String, String>, remove: Vec<String>, state: State<'_, Arc<AppSharedState>>) -> Result<(), String> {
    with_store(&state, |s| s.save_ui_state(&set, &remove))
}

/// Keeps the pinned certificates and the autoload list in `ferric.db` too, and writes them back
/// where a copied database has them and the folder does not. Run at start, before they are read,
/// and at exit. The files stay the ones in use, so a database error only costs the copy.
fn keep_side_files(paths: &AppConfigPaths, store: &ServerStore) {
    for file in [tls_pins_path(paths), paths.script_dir().join(LOADED_SCRIPTS_FILE)] {
        let _ = store.keep_file(&file);
        restrict_file(&file);
    }
}

/// Runs `f` on the store. A locked store answers with an error that starts with `LOCKED`.
fn with_store<T>(
    state: &AppSharedState,
    f: impl FnOnce(&mut ServerStore) -> Result<T, ferric_core::server_store::StoreError>,
) -> Result<T, String> {
    let mut store = state.server_store.lock().unwrap_or_else(|e| e.into_inner());
    f(&mut store).map_err(|e| e.to_string())
}

fn server_list_view(store: &mut ServerStore) -> Result<ServerListView, ferric_core::server_store::StoreError> {
    Ok(ServerListView { file: "ferric.db".into(), rows: store.rows()?, mtime: Some(store.revision()?) })
}

/// Whether a master password is set, and whether it still has to be given.
#[derive(serde::Serialize)]
struct ServerStoreStatus {
    has_master: bool,
    locked: bool,
    login_unlock: Option<&'static str>,
    remembered: bool,
}

#[tauri::command]
async fn server_store_status(state: State<'_, Arc<AppSharedState>>) -> Result<ServerStoreStatus, String> {
    with_store(&state, |s| Ok(ServerStoreStatus {
        has_master: s.has_master()?,
        locked: s.is_locked()?,
        login_unlock: match std::env::consts::OS {
            "windows" => Some("windows"),
            "linux" => Some("linux"),
            _ => None,
        },
        remembered: s.remembered()?,
    }))
}

#[tauri::command]
async fn forget_login_unlock(state: State<'_, Arc<AppSharedState>>) -> Result<(), String> {
    with_store(&state, |s| s.forget_unlock())
}

// The key derivation (Argon2) takes a moment: it runs on a blocking thread, not an async worker.
#[tauri::command]
async fn unlock_server_store(master: String, remember: Option<bool>, state: State<'_, Arc<AppSharedState>>) -> Result<(), String> {
    let app = state.inner().clone();
    tokio::task::spawn_blocking(move || with_store(&app, |s| s.unlock_for_login(&master, remember.unwrap_or(false))))
        .await
        .map_err(|e| e.to_string())?
}

/// Sets, changes or removes (`new` empty) the master password.
#[tauri::command]
async fn set_server_master_password(
    current: Option<String>,
    new: Option<String>,
    state: State<'_, Arc<AppSharedState>>,
) -> Result<(), String> {
    let app = state.inner().clone();
    tokio::task::spawn_blocking(move || with_store(&app, |s| s.set_master(current.as_deref(), new.as_deref())))
        .await
        .map_err(|e| e.to_string())?
}

/// For a forgotten master password: removes it and every stored server password.
#[tauri::command]
async fn forget_server_master(state: State<'_, Arc<AppSharedState>>) -> Result<(), String> {
    with_store(&state, |s| s.forget_master())
}

#[tauri::command]
async fn get_server_order(state: State<'_, Arc<AppSharedState>>) -> Result<Vec<ferric_core::ServerMeta>, String> {
    with_store(&state, |s| s.order())
}

#[tauri::command]
async fn save_server_order(
    state: State<'_, Arc<AppSharedState>>,
    entries: Vec<ferric_core::ServerMeta>,
) -> Result<u64, String> {
    let (rev, servers) = with_store(&state, |s| {
        let rev = s.save_order(&entries)?;
        Ok((rev, s.entries()?))
    })?;
    // The sidebar follows the enabled flag at once.
    let mut app_st = state.app_state.lock().await;
    for server in servers {
        if let Some(net) = app_st.networks.get_mut(&server.network_id) {
            net.enabled = server.enabled;
            net.label = server.label;
        }
    }
    app_st.mark_dirty();
    Ok(rev)
}

#[tauri::command]
async fn get_server_list(state: State<'_, Arc<AppSharedState>>) -> Result<ServerListView, String> {
    with_store(&state, |s| {
        s.import_connectd(&state.paths.connectd_mrc)?;
        server_list_view(s)
    })
}

#[tauri::command]
async fn save_server_list(
    state: State<'_, Arc<AppSharedState>>,
    rows: Vec<ServerRow>,
    expected_mtime: Option<u64>,
) -> Result<ServerListView, String> {
    with_store(&state, |s| {
        s.save_rows(&rows, expected_mtime)?;
        server_list_view(s)
    })
}

#[cfg(test)]
mod loaded_scripts_tests {
    use super::*;

    #[test]
    fn loaded_scripts_are_remembered_once_forgotten_and_load_again() {
        let dir = std::env::temp_dir().join(format!("ferric_loaded_scripts_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("hello.mrc"), "alias hi { echo hi }\n").unwrap();

        remember_loaded(&dir, "hello.mrc").unwrap();
        remember_loaded(&dir, "HELLO.mrc").unwrap();
        assert_eq!(read_loaded_list(&dir), ["hello.mrc"]);

        // The next start loads the listed script without a manual load.
        let mut runtime = Runtime::new();
        let store = ScriptStore::new(dir.clone());
        for name in read_loaded_list(&dir) {
            load_aliases(&store, &mut runtime, &name).unwrap();
        }
        assert!(runtime.has_alias("hi"));

        forget_loaded(&dir, "Hello.MRC").unwrap();
        assert!(read_loaded_list(&dir).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn default_scripts_are_returned_when_list_file_is_missing() {
        let dir = std::env::temp_dir().join(format!("ferric_default_scripts_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("services.mrc"), "alias srv { echo srv }\n").unwrap();
        fs::write(dir.join("channelcentral.py"), "# py\n").unwrap();
        assert_eq!(read_loaded_list(&dir), ["services.mrc", "channelcentral.py"]);
        let _ = fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod fish_scope_tests {
    use super::fish_section;

    #[test]
    fn a_network_key_is_scoped_to_that_network() {
        assert_eq!(fish_section(Some("libera"), "#chat"), ("libera:#chat".to_string(), true));
        assert_eq!(fish_section(None, "#chat"), ("#chat".to_string(), false));
        assert_eq!(fish_section(Some(""), "#chat"), ("#chat".to_string(), false));
        assert_eq!(fish_section(Some("libera"), "efnet:#chat"), ("efnet:#chat".to_string(), false));
    }
}

#[cfg(test)]
mod external_url_tests {
    use super::{external_url_allowed, mailto_allowed};

    #[test]
    fn only_plain_http_urls_are_allowed() {
        assert!(external_url_allowed("https://example.com/?x=1&y=2"));
        assert!(external_url_allowed("http://example.com/a%20b"));
        assert!(!external_url_allowed("file:///C:/Windows/system.ini"));
        assert!(!external_url_allowed("https://example.com/ & calc.exe"));
        assert!(!external_url_allowed("https://example.com/\"x\""));
        assert!(!external_url_allowed("https://example.com/\n"));
        assert!(!external_url_allowed(&format!("https://e.com/{}", "a".repeat(2100))));
        assert!(!external_url_allowed("mailto:name@example.net"));
    }

    #[test]
    fn only_one_plain_mail_address_is_allowed() {
        assert!(mailto_allowed("mailto:name@example.net"));
        assert!(mailto_allowed("mailto:first.last+irc_x-1@mail.example.net"));
        for bad in [
            "name@example.net",
            "https://name@example.net",
            "mailto:",
            "mailto:name",
            "mailto:@example.net",
            "mailto:name@",
            "mailto:a@example.net,b@example.net",
            "mailto:a@b@example.net",
            "mailto:name@example.net?attach=x",
            "mailto:na%20me@example.net",
            "mailto:na me@example.net",
            "mailto:\"name\"@example.net",
            "mailto:name@example.net\n",
            "mailto:name@example.net&calc",
        ] {
            assert!(!mailto_allowed(bad), "{bad}");
        }
        assert!(!mailto_allowed(&format!("mailto:{}@example.net", "a".repeat(300))));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_script_load_and_alias_invocation() {
        let dir = std::env::temp_dir().join(format!("ferric-script-test-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("test.mrc"), "alias greet { echo hello $1 }\n").unwrap();
        let store = ScriptStore::new(dir.clone());
        let mut runtime = Runtime::new();
        assert!(!runtime.has_alias("greet"));
        assert!(load_aliases(&store, &mut runtime, "../test.mrc").is_err());
        assert!(load_aliases(&store, &mut runtime, "test.mrc").unwrap().1.is_empty());
        let result = runtime.run_alias_with_context("GREET", &["Alice".into()], &ScriptContext::default());
        assert_eq!(result.effects.iter().map(|e| e.text()).collect::<Vec<_>>(), ["hello Alice"]);
        assert!(result.notices.is_empty());
        assert!(runtime.unload("test.mrc"));
        assert!(!runtime.has_alias("greet"));
        fs::remove_file(dir.join("test.mrc")).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    fn reconnect_spec() -> ReconnectSpec {
        ReconnectSpec {
            config: ConnectConfig {
                network: "net".into(), host: "127.0.0.1".into(), port: 6667, use_tls: false,
                nick: "ferric".into(), username: "ferric".into(), realname: "Ferric Test".into(),
                password: None, altnick: None, sasl: None, tls_fingerprint: None, allow_self_signed: false, skip_motd: false,
            },
            proxy: None,
            proxy_password: None,
            attempts: 0,
            keys_reported: false,
            generation: 0,
        }
    }

    #[test]
    fn reconnect_tries_the_set_number_of_times_then_gives_up_until_a_registration() {
        let mut specs = HashMap::from([("net".to_string(), reconnect_spec())]);
        for attempt in 1..=99 {
            match next_reconnect_step(&mut specs, "net", 0, 99) {
                ReconnectStep::Try { attempt: n, .. } => assert_eq!(n, attempt),
                _ => panic!("expected try {attempt}"),
            }
        }
        assert!(matches!(next_reconnect_step(&mut specs, "net", 0, 99), ReconnectStep::GiveUp));
        // A registration resets the count, as process_event does on Connected.
        specs.get_mut("net").unwrap().attempts = 0;
        assert!(matches!(next_reconnect_step(&mut specs, "net", 0, 99), ReconnectStep::Try { attempt: 1, .. }));
    }

    #[test]
    fn the_options_retry_count_ends_the_chain_and_values_stay_in_range() {
        let prefs = ReconnectPrefs::new(true, 3, 0);
        assert_eq!((prefs.attempts, prefs.delay_secs), (3, 1));
        assert_eq!(ReconnectPrefs::new(true, 0, 99_999), ReconnectPrefs { enabled: true, attempts: 1, delay_secs: 3600 });
        let mut specs = HashMap::from([("net".to_string(), reconnect_spec())]);
        for _ in 0..3 {
            assert!(matches!(next_reconnect_step(&mut specs, "net", 0, prefs.attempts), ReconnectStep::Try { .. }));
        }
        assert!(matches!(next_reconnect_step(&mut specs, "net", 0, prefs.attempts), ReconnectStep::GiveUp));
    }

    #[test]
    fn a_plug_connect_reuses_the_last_settings_and_restarts_the_count() {
        let mut specs = HashMap::from([("net".to_string(), ReconnectSpec { attempts: 40, ..reconnect_spec() })]);
        let (config, _, _, generation) = remembered_settings(&mut specs, "net").expect("settings");
        assert_eq!(config.host, "127.0.0.1");
        assert_eq!(specs["net"].attempts, 0);
        assert_eq!(generation, 1);
        assert!(remembered_settings(&mut specs, "other").is_none());
    }

    /// A chain waiting from an earlier connect must not run next to the connect the user started.
    #[test]
    fn a_connect_by_hand_ends_a_waiting_chain() {
        let mut specs = HashMap::from([("net".to_string(), reconnect_spec())]);
        // The chain of generation 0 is waiting. The user connects by hand: generation 1.
        assert!(remembered_settings(&mut specs, "net").is_some());
        assert!(matches!(next_reconnect_step(&mut specs, "net", 0, 99), ReconnectStep::Stop));
        assert!(matches!(next_reconnect_step(&mut specs, "net", 1, 99), ReconnectStep::Try { attempt: 1, .. }));
    }

    /// A state whose server list is protected by a master password that has not been given.
    fn locked_state(name: &str) -> AppSharedState {
        let dir = std::env::temp_dir().join(format!("ferric-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let db = dir.join("ferric.db");
        ServerStore::open(&db).unwrap().set_master(None, Some("test master")).unwrap();
        AppSharedState { server_store: std::sync::Mutex::new(ServerStore::open(&db).unwrap()), ..test_shared_state() }
    }

    #[tokio::test]
    async fn a_reconnect_without_the_fish_keys_does_not_connect() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let config = ConnectConfig { port: listener.local_addr().unwrap().port(), ..reconnect_spec().config };
        let state = locked_state("locked-keys");
        let token = reserve_connection(&state, "net").await.unwrap();
        let error = start_client(&state, "net", token, config.clone(), None, None, true).await.err().expect("no connection");
        assert!(error.starts_with(FISH_KEYS_NOTICE) && error.contains("LOCKED"), "{error}");
        assert!(tokio::time::timeout(Duration::from_millis(200), listener.accept()).await.is_err());
        assert!(state.clients.lock().await.is_empty());

        // The reservation is free again, so the next try can connect once the keys are there.
        let token = reserve_connection(&state, "net").await.expect("released");
        state.server_store.lock().unwrap().unlock("test master").unwrap();
        let (client, _events, _) = start_client(&state, "net", token, config, None, None, true).await.unwrap().expect("connected");
        tokio::time::timeout(Duration::from_secs(5), listener.accept()).await.expect("a connection").unwrap();
        client.shutdown();
    }

    /// First contact with a TLS server that is down: nothing is pinned or connected, the settings are kept
    /// without a pin, and the retry chain of this connect goes on.
    #[tokio::test]
    async fn a_server_never_reached_is_retried_and_not_pinned() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let state = test_shared_state();
        let config = ConnectConfig { port, use_tls: true, ..reconnect_spec().config };
        let (token, generation) = begin_connect(&state, &config, None, None).await.expect("reserved");
        assert!(begin_connect(&state, &config, None, None).await.is_none(), "one connect at a time");
        let error = start_client(&state, "net", token, config, None, None, false).await.err().expect("no connection");
        assert!(!certificate_refused(&format!("Connection failed: {error}")), "{error}");
        assert!(state.clients.lock().await.is_empty());
        assert!(!ferric_core::load_tls_pins(tls_pins_path(&state.paths)).contains_key(&ferric_core::tls_pin_key("127.0.0.1", port)));

        match next_reconnect_step(&mut state.reconnect.lock().unwrap(), "net", generation, 10) {
            ReconnectStep::Try { attempt: 1, config, .. } => assert!(config.use_tls && config.tls_fingerprint.is_none()),
            _ => panic!("expected the first retry"),
        }
        assert!(reserve_connection(&state, "net").await.is_some(), "released for the retry");
    }

    #[tokio::test]
    async fn a_network_closed_during_the_first_contact_is_no_failure() {
        let state = test_shared_state();
        let config = ConnectConfig { port: 1, use_tls: true, ..reconnect_spec().config };
        let (token, _) = begin_connect(&state, &config, None, None).await.expect("reserved");
        state.connecting.lock().await.remove("net");
        assert!(matches!(start_client(&state, "net", token, config, None, None, false).await, Ok(None)));
    }

    #[test]
    fn only_a_refused_certificate_ends_the_tries() {
        let at = "Connection failed to irc.example.net:6697 at";
        for reason in [
            "tls handshake: unexpected error: the server certificate is not the pinned one: it changed since the first connect",
            "tls handshake: invalid peer certificate: UnknownIssuer",
        ] {
            assert!(certificate_refused(&format!("{at} {reason}")), "{reason}");
        }
        for reason in ["tcp connect: connection refused", "tls handshake: timed out after 20s", "dns: no addresses found"] {
            assert!(!certificate_refused(&format!("{at} {reason}")), "{reason}");
        }
        assert!(!certificate_refused("Closing link: invalid peer certificate"));
    }

    #[test]
    fn missing_keys_are_reported_once_per_outage_and_other_failures_each_time() {
        let mut specs = HashMap::from([("net".to_string(), reconnect_spec())]);
        let keys = format!("{FISH_KEYS_NOTICE}: LOCKED");
        assert!(failure_is_news(&mut specs, "net", &keys));
        assert!(!failure_is_news(&mut specs, "net", &keys));
        assert!(failure_is_news(&mut specs, "net", "connection refused"));
        assert!(failure_is_news(&mut specs, "net", "connection refused"));
        assert!(!failure_is_news(&mut specs, "net", &keys));
        // A connect by hand starts over.
        assert!(remembered_settings(&mut specs, "net").is_some());
        assert!(failure_is_news(&mut specs, "net", &keys));
    }

    #[tokio::test]
    async fn only_a_connection_that_ended_by_itself_counts_as_lost() {
        let client = || {
            let (tx, _rx) = mpsc::channel(8);
            Arc::new(IrcClient::new(reconnect_spec().config, tx))
        };
        assert!(connection_lost(&client()).await);
        let closed = client();
        closed.retire();
        assert!(!connection_lost(&closed).await);
        let stopped = client();
        stopped.shutdown();
        assert!(!connection_lost(&stopped).await);
    }

    #[test]
    fn a_closed_network_is_not_reconnected() {
        let mut specs = HashMap::from([("net".to_string(), reconnect_spec())]);
        specs.remove("net");
        assert!(matches!(next_reconnect_step(&mut specs, "net", 0, 99), ReconnectStep::Stop));
    }

    #[tokio::test]
    async fn a_strangers_key_offer_or_nick_change_does_not_replace_a_key() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let state = Arc::new(test_shared_state());
        let (event_tx, _event_rx) = mpsc::channel(256);
        let mut client = IrcClient::new(ConnectConfig {
            network: "local".into(), host: "127.0.0.1".into(), port: listener.local_addr().unwrap().port(),
            use_tls: false, nick: "ferric".into(), username: "ferric".into(), realname: "Ferric Test".into(),
            password: None, altnick: None, sasl: None, tls_fingerprint: None, allow_self_signed: false, skip_motd: false,
        }, event_tx);
        client.connect().await.unwrap();
        let client = Arc::new(client);
        state.clients.lock().await.insert("local".into(), Arc::clone(&client));
        store_fish_key(&state, Some("local"), "alice", "cbc:oldkey").await.unwrap();
        let (app, _webview) = ipc_app(Arc::clone(&state));
        let offer = IrcEvent::Message {
            network: "local".into(), target: "ferric".into(), sender: "alice".into(),
            text: Dh1080Keypair::generate().unwrap().init_message(true), spans: Vec::new(),
            is_notice: true, is_action: false, is_encrypted: false, timestamp: 0,
            sender_host: None, sender_address: None, is_bot: false, msgid: None, reply_to: None,
        };

        assert!(intercept_dh1080(&state, app.handle(), &client, &offer).await);
        assert_eq!(client.get_fish_key("alice").await.as_deref(), Some("cbc:oldkey"));
        assert!(!state.app_state.lock().await.networks["local"].buffers.contains_key("alice"));

        // Someone with a key of their own takes the nick.
        store_fish_key(&state, Some("local"), "mallory", "cbc:other").await.unwrap();
        state.fish_prefs.lock().unwrap().nick_track = true;
        let rename = IrcEvent::NickChange {
            network: "local".into(), old_nick: "mallory".into(), new_nick: "alice".into(), host: None, address: None,
        };
        process_event(&state, None, "local", &rename).await;
        assert_eq!(client.get_fish_key("alice").await.as_deref(), Some("cbc:oldkey"));

        // With our own /keyx waiting, the offer is the answer we asked for.
        dh_pending_insert(&mut state.dh_pending.lock().unwrap(), dh_key("local", "alice"), Dh1080Keypair::generate().unwrap(), Instant::now());
        assert!(intercept_dh1080(&state, app.handle(), &client, &offer).await);
        let key = client.get_fish_key("alice").await.unwrap();
        assert!(key.starts_with("cbc:") && key != "cbc:oldkey");
        client.shutdown();
    }

    #[tokio::test]
    async fn an_answer_to_our_own_exchange_is_used_in_its_own_mode() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let state = Arc::new(test_shared_state());
        let (event_tx, _event_rx) = mpsc::channel(256);
        let mut client = IrcClient::new(ConnectConfig {
            network: "local".into(), host: "127.0.0.1".into(), port: listener.local_addr().unwrap().port(),
            use_tls: false, nick: "ferric".into(), username: "ferric".into(), realname: "Ferric Test".into(),
            password: None, altnick: None, sasl: None, tls_fingerprint: None, allow_self_signed: false, skip_motd: false,
        }, event_tx);
        client.connect().await.unwrap();
        let client = Arc::new(client);
        state.clients.lock().await.insert("local".into(), Arc::clone(&client));
        let (app, _webview) = ipc_app(Arc::clone(&state));
        let line = |text: String| IrcEvent::Message {
            network: "local".into(), target: "ferric".into(), sender: "alice".into(),
            text, spans: Vec::new(),
            is_notice: true, is_action: false, is_encrypted: false, timestamp: 0,
            sender_host: None, sender_address: None, is_bot: false, msgid: None, reply_to: None,
        };
        let ask = || {
            let ours = Dh1080Keypair::generate().unwrap();
            let public = ours.public_encoded();
            dh_pending_insert(&mut state.dh_pending.lock().unwrap(), dh_key("local", "alice"), ours, Instant::now());
            public
        };
        let answer = |cbc: bool| {
            let theirs = Dh1080Keypair::generate().unwrap();
            (line(theirs.finish_message(cbc)), theirs)
        };
        store_fish_key(&state, Some("local"), "alice", "cbc:oldkey").await.unwrap();

        // Nobody asked: an ECB line never replaces the key.
        let (stray, _) = answer(false);
        assert!(intercept_dh1080(&state, app.handle(), &client, &stray).await);
        let offer = line(Dh1080Keypair::generate().unwrap().init_message(false));
        assert!(intercept_dh1080(&state, app.handle(), &client, &offer).await);
        assert_eq!(client.get_fish_key("alice").await.as_deref(), Some("cbc:oldkey"));

        // We asked and the other side only knows ECB: it has the new key now, so we need it too.
        let ours = ask();
        let (finish, theirs) = answer(false);
        assert!(intercept_dh1080(&state, app.handle(), &client, &finish).await);
        assert_eq!(client.get_fish_key("alice").await, Some(theirs.shared_key(&ours).unwrap()));

        // Two scripts on the other side both answer. The last answer is the key that stays there.
        let ours = ask();
        let (first, one) = answer(true);
        assert!(intercept_dh1080(&state, app.handle(), &client, &first).await);
        assert_eq!(client.get_fish_key("alice").await, Some(format!("cbc:{}", one.shared_key(&ours).unwrap())));
        let (second, two) = answer(false);
        assert!(intercept_dh1080(&state, app.handle(), &client, &second).await);
        let last = Some(two.shared_key(&ours).unwrap());
        assert_eq!(client.get_fish_key("alice").await, last);

        // After that the exchange is over, also for an offer that comes right behind it.
        let (third, _) = answer(true);
        assert!(intercept_dh1080(&state, app.handle(), &client, &third).await);
        assert!(intercept_dh1080(&state, app.handle(), &client, &offer).await);
        assert_eq!(client.get_fish_key("alice").await, last);
        client.shutdown();
    }

    fn test_shared_state() -> AppSharedState {
        let dir = std::env::temp_dir().join("ferric-event-test");
        AppSharedState {
            app_state: Mutex::new(AppState::new()),
            clients: Mutex::new(HashMap::new()),
            connecting: Mutex::new(HashMap::new()),
            next_conn_id: AtomicU64::new(1),
            paths: AppConfigPaths {
                blow_ini: dir.join("blow.ini"),
                connectd_mrc: dir.join("connectd.mrc"),
                project_dir: dir.clone(),
                app_config_dir: dir.clone(),
            },
            scripts: ScriptStore::new(dir.clone()),
            script_runtime: Mutex::new(Runtime::new()),
            python_runtime: Mutex::new(PythonRuntime::new(dir.clone(), dir.clone())),
            script_budgets: std::sync::Mutex::new(HashMap::new()),
            reconnect: std::sync::Mutex::new(HashMap::new()),
            server_store: std::sync::Mutex::new(ServerStore::open(std::path::Path::new(":memory:")).unwrap()),
            scripts_dirty: AtomicBool::new(false),
            exiting: AtomicBool::new(false),
            allow_self_signed: AtomicBool::new(true),
            reconnect_prefs: std::sync::Mutex::new(ReconnectPrefs::default()),
            skip_motd: AtomicBool::new(false),
            query_auto_keyx: AtomicBool::new(true),
            fish_prefs: Arc::new(std::sync::Mutex::new(FishPrefs::default())),
            minimize_to_tray: AtomicBool::new(false),
            python_autoloaded: AtomicBool::new(false),
            logging: std::sync::Mutex::new(LogSettings {
                enabled: false,
                writer: LogWriter::start(ChatLog::new(dir.clone())),
                channel: false,
                query: false,
                status: false,
                dir: dir.clone(),
            }),
            debug_log: Arc::new(DebugLog::new(dir)),
            identd: Mutex::new(None),
            dh_pending: std::sync::Mutex::new(HashMap::new()),
            dh_init_rate: std::sync::Mutex::new(DhInitRate::default()),
            auto_dh_cooldown: std::sync::Mutex::new(HashMap::new()),
            perf: Arc::new(PerfTelemetry::default()),
        }
    }

    fn incoming_message(sender: &str, target: &str, text: &str) -> IrcEvent {
        IrcEvent::Message { sender_address: None,
            network: "net".into(),
            target: target.into(),
            sender: sender.into(),
            text: text.into(),
            spans: Vec::new(),
            is_notice: false,
            is_action: false,
            is_encrypted: false,
            timestamp: 1,
            sender_host: None,
            msgid: None,
            reply_to: None,
            is_bot: false,
        }
    }

    #[tauri::command(rename = "send_message")]
    async fn send_message_for_test(
        network: String,
        target: String,
        text: String,
        state: State<'_, Arc<AppSharedState>>,
        app_handle: tauri::AppHandle<tauri::test::MockRuntime>,
    ) -> Result<(), String> {
        send_message_impl(network, target, text, state.inner().as_ref(), &app_handle).await
    }

    fn ipc_app(state: Arc<AppSharedState>) -> (
        tauri::App<tauri::test::MockRuntime>,
        tauri::WebviewWindow<tauri::test::MockRuntime>,
    ) {
        let app = tauri::test::mock_builder()
            .manage(state)
            .invoke_handler(tauri::generate_handler![
                close_network,
                send_message_for_test,
                send_raw,
                search_all_history,
                get_state
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        (app, webview)
    }

    fn invoke_ipc<T: serde::de::DeserializeOwned>(
        webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
        cmd: &str,
        body: serde_json::Value,
    ) -> Result<T, serde_json::Value> {
        let request = tauri::webview::InvokeRequest {
            cmd: cmd.to_string(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: if cfg!(any(windows, target_os = "android")) { "http://tauri.localhost" } else { "tauri://localhost" }
                .parse()
                .unwrap(),
            body: body.into(),
            headers: Default::default(),
            invoke_key: tauri::test::INVOKE_KEY.to_string(),
        };
        tauri::test::get_ipc_response(webview, request).and_then(|body| {
            body.deserialize::<T>().map_err(|error| serde_json::Value::String(error.to_string()))
        })
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn tauri_ipc_drives_a_real_loopback_irc_session() {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let state = Arc::new(test_shared_state());
        let (event_tx, mut event_rx) = mpsc::channel(256);
        let mut client = IrcClient::new(ConnectConfig {
            network: "local".into(), host: "127.0.0.1".into(), port, use_tls: false,
            nick: "ferric".into(), username: "ferric".into(), realname: "Ferric Test".into(),
            password: None, altnick: None, sasl: None, tls_fingerprint: None, allow_self_signed: false, skip_motd: false,
        }, event_tx);
        client.connect().await.unwrap();
        let client = Arc::new(client);
        state.clients.lock().await.insert("local".into(), Arc::clone(&client));

        let (app, webview) = ipc_app(Arc::clone(&state));
        let events = Arc::new(std::sync::Mutex::new(Vec::<serde_json::Value>::new()));
        let captured_events = Arc::clone(&events);
        let _listener = tauri::Listener::listen(app.handle(), "irc-event", move |event| {
            if let Ok(payload) = serde_json::from_str::<serde_json::Value>(event.payload()) {
                captured_events.lock().unwrap().push(payload);
            }
        });

        let (socket, _) = tokio::time::timeout(Duration::from_secs(5), listener.accept()).await.expect("IRC connection timed out").unwrap();
        let (read, mut write) = socket.into_split();
        let mut reader = BufReader::new(read);
        for expected in ["CAP LS 302", "NICK ferric", "USER ferric 0 * :Ferric Test"] {
            let mut line = String::new();
            tokio::time::timeout(Duration::from_secs(5), reader.read_line(&mut line)).await.expect("registration timed out").unwrap();
            assert_eq!(line.trim_end(), expected);
        }
        write.write_all(b":srv 001 ferric :Welcome\r\n:ferric!user@localhost JOIN #room\r\n").await.unwrap();

        let mut connected = false;
        let mut joined = false;
        while !connected || !joined {
            let event = tokio::time::timeout(Duration::from_secs(5), event_rx.recv()).await.expect("registration events timed out").unwrap();
            connected |= matches!(event, IrcEvent::Connected { .. });
            joined |= matches!(&event, IrcEvent::Join { channel, .. } if channel == "#room");
            process_event(&state, None, "local", &event).await;
            emit_to_ui(app.handle(), &event);
        }

        invoke_ipc::<()>(
            &webview, "send_message",
            serde_json::json!({ "network": "local", "target": "#room", "text": "outbound from UI" }),
        ).expect("send_message IPC command");
        let mut line = String::new();
        tokio::time::timeout(Duration::from_secs(5), reader.read_line(&mut line)).await.expect("PRIVMSG timed out").unwrap();
        assert_eq!(line.trim_end(), "PRIVMSG #room :outbound from UI");

        invoke_ipc::<()>(
            &webview, "send_raw", serde_json::json!({ "network": "local", "raw": "WHOIS Alice" }),
        ).expect("send_raw IPC command");
        line.clear();
        tokio::time::timeout(Duration::from_secs(5), reader.read_line(&mut line)).await.expect("WHOIS timed out").unwrap();
        assert_eq!(line.trim_end(), "WHOIS Alice");

        write.write_all(b":Alice!alice@chat.test PRIVMSG #room :inbound from server\r\n").await.unwrap();
        loop {
            let event = tokio::time::timeout(Duration::from_secs(5), event_rx.recv()).await.expect("incoming IRC message timed out").unwrap();
            let received = matches!(&event, IrcEvent::Message { text, .. } if text == "inbound from server");
            process_event(&state, None, "local", &event).await;
            emit_to_ui(app.handle(), &event);
            if received { break; }
        }

        let snapshot: serde_json::Value = invoke_ipc(
            &webview, "get_state", serde_json::json!({ "full": true, "seenRevision": null }),
        ).expect("get_state IPC command");
        let messages = snapshot["networks"]["local"]["buffers"]["#room"]["messages"].as_array().unwrap();
        assert!(messages.iter().any(|message| message["text"] == "outbound from UI"));
        assert!(messages.iter().any(|message| message["text"] == "inbound from server"));
        let emitted = events.lock().unwrap();
        assert!(emitted.iter().any(|event| event["type"] == "Connected" && event["payload"]["network"] == "local"));
        assert!(emitted.iter().any(|event| event["type"] == "Message" && event["payload"]["text"] == "inbound from server"));
        drop(emitted);

        invoke_ipc::<()>(
            &webview, "close_network", serde_json::json!({ "network": "local" }),
        ).expect("close_network IPC command");
        let closed_state: serde_json::Value = invoke_ipc(
            &webview, "get_state", serde_json::json!({ "full": true, "seenRevision": null }),
        ).expect("get_state after close");
        assert!(closed_state["networks"]["local"].is_null());
        client.shutdown();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn tauri_ipc_returns_backend_command_errors() {
        let (_app, webview) = ipc_app(Arc::new(test_shared_state()));
        let error = invoke_ipc::<()>(
            &webview, "send_message", serde_json::json!({ "network": "missing", "target": "status", "text": "hello" }),
        ).unwrap_err();
        assert_eq!(error, "Not on a channel or query. Use /msg <nick> <text>.");

        let error = invoke_ipc::<()>(
            &webview, "send_raw", serde_json::json!({ "network": "missing", "raw": "WHOIS Alice" }),
        ).unwrap_err();
        assert_eq!(error, "Network 'missing' not found");
    }

    #[test]
    fn script_output_goes_to_its_echo_target() {
        use ferric_core::mrc::interp::Effect;
        let result = RunResult {
            effects: vec![
                Effect::Echo("plain".into()),
                Effect::EchoTarget { target: EchoTarget::Status, text: "to status".into() },
                Effect::EchoTarget { target: EchoTarget::Active, text: "to active".into() },
            ],
            notices: vec!["notice".into()],
            ..Default::default()
        };
        let got: Vec<(String, String, String)> = place_script_output(&result, "net", "#chan", Some(("other", "query")))
            .into_iter()
            .map(|l| (l.network, l.buffer, l.text))
            .collect();
        let want = [
            ("net", "#chan", "plain"),
            ("net", "status", "to status"),
            ("other", "query", "to active"),
            ("net", "#chan", "notice"),
        ];
        assert_eq!(got, want.map(|(a, b, c)| (a.to_string(), b.to_string(), c.to_string())));

        let no_active = place_script_output(&result, "net", "#chan", None);
        assert_eq!(no_active[2].network, "net");
        assert_eq!(no_active[2].buffer, "#chan");
    }

    #[test]
    fn event_buffer_is_channel_query_or_status() {
        assert_eq!(event_buffer(&incoming_message("Alice", "#Chan", "x")), "#chan");
        assert_eq!(event_buffer(&incoming_message("Alice", "Me", "x")), "alice");
        let quit = IrcEvent::Quit { address: None, network: "net".into(), nick: "bob".into(), message: None };
        assert_eq!(event_buffer(&quit), "status");
    }

    /// Scripts see the message first and their echo lands after it, in the channel buffer.
    #[tokio::test]
    async fn script_output_lands_after_the_message_that_caused_it() {
        let state = test_shared_state();
        state.script_runtime.lock().await.load("seen.mrc", "on *:TEXT:*:#:{ echo seen $nick }");
        process_event(&state, None, "net", &IrcEvent::Connected { network: "net".into(), server: "irc.test".into() }).await;
        process_event(&state, None, "net", &incoming_message("alice", "#a", "hello")).await;

        let app = state.app_state.lock().await;
        let buffer = app.networks["net"].buffers.get("#a").expect("channel buffer");
        let texts: Vec<&str> = buffer.messages.iter().map(|m| m.text.as_str()).collect();
        assert_eq!(texts, ["hello", "seen alice"]);
    }

    #[test]
    fn logged_lines_become_the_messages_they_were() {
        let line = |text: &str| ferric_core::logging::LoggedLine { secs: 1_700_000_000, text: text.into() };
        let chat = message_from_log_line(&line("<bob> hi there"));
        assert_eq!((chat.sender.as_str(), chat.text.as_str(), chat.is_action, chat.is_notice), ("bob", "hi there", false, false));
        assert_eq!(chat.timestamp, 1_700_000_000_000);
        assert!(chat.from_log);
        let action = message_from_log_line(&line("* bob waves"));
        assert_eq!((action.sender.as_str(), action.text.as_str(), action.is_action), ("bob", "waves", true));
        let other = message_from_log_line(&line("plain text"));
        assert_eq!((other.sender.as_str(), other.text.as_str(), other.is_notice), ("*", "plain text", true));
    }

    #[test]
    fn the_search_filters_apply_to_sender_text_links_and_mentions() {
        let filter = |query: &str, sender: &str, links, mentions| SearchFilter { query: query.into(), sender: sender.into(), links, mentions };
        assert!(filter("hello", "", false, false).accepts("Bob", "Hello there", false, "me"));
        assert!(filter("bob", "", false, false).accepts("Bob", "hi", false, "me"));
        assert!(!filter("", "bob", false, false).accepts("Ann", "bob said hi", false, "me"));
        assert!(!filter("", "", true, false).accepts("Bob", "http is a protocol", false, "me"));
        assert!(filter("", "", false, true).accepts("Bob", "ping Me", false, "me"));
        assert!(!filter("", "", false, true).accepts("Bob", "ping all", false, ""));
    }

    /// Umlauts and other letters outside ASCII match in either case: in open windows, in log files and in
    /// each filter field. A line in both places is one hit.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_search_ignores_case_outside_ascii() {
        let state = test_shared_state();
        let dir = std::env::temp_dir().join(format!("ferric-search-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("net")).unwrap();
        fs::write(
            dir.join("net").join("#küche.log"),
            "2001-01-01 10:00:00 <Örjan> Über den Wolken\n2001-01-01 10:00:01 <bob> \u{130}\u{130} ÄRGER\n",
        ).unwrap();
        state.logging.lock().unwrap().dir = dir.clone();
        let secs = ChatLog::new(dir.clone()).read_tail("net", "#küche", 10, u64::MAX).unwrap()[0].secs;
        process_event(&state, None, "net", &IrcEvent::Connected { network: "net".into(), server: "irc.example.net".into() }).await;
        let mut live = incoming_message("Örjan", "#Küche", "Über den Wolken");
        if let IrcEvent::Message { timestamp, .. } = &mut live {
            *timestamp = secs * 1000;
        }
        process_event(&state, None, "net", &live).await;

        let (_app, webview) = ipc_app(Arc::new(state));
        let search = |body: serde_json::Value| invoke_ipc::<Vec<serde_json::Value>>(&webview, "search_all_history", body).unwrap();
        for query in ["über", "ÜBER", "Über", "örjan"] {
            assert_eq!(search(serde_json::json!({ "query": query })).len(), 1, "{query}");
        }
        assert_eq!(search(serde_json::json!({ "query": "ärger", "buffer": "#KÜCHE" })).len(), 1);
        assert_eq!(search(serde_json::json!({ "query": "", "sender": "ÖRJAN" })).len(), 1);
        assert!(search(serde_json::json!({ "query": "uber" })).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    /// The newest log lines from before this run go in front of a window once, and only for the kinds
    /// the Options allow: here a channel, so the query switch alone reads nothing.
    #[tokio::test]
    async fn reload_puts_logged_lines_in_front_once() {
        let state = test_shared_state();
        let dir = std::env::temp_dir().join("ferric-event-test").join("net");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("#reload-test.log");
        std::fs::write(&file, "2001-01-01 10:00:00 <bob> from before\n2001-01-01 10:00:01 * bob waves\n").unwrap();
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64;
        process_event(&state, None, "net", &IrcEvent::Connected { network: "net".into(), server: "irc.test".into() }).await;
        process_event(
            &state,
            None,
            "net",
            &IrcEvent::Message {
                sender_address: None,
                network: "net".into(),
                target: "#reload-test".into(),
                sender: "alice".into(),
                text: "live".into(),
                spans: Vec::new(),
                is_notice: false,
                is_action: false,
                is_encrypted: false,
                timestamp: now_ms,
                sender_host: None,
                msgid: None,
                reply_to: None,
                is_bot: false,
            },
        )
        .await;
        let texts = |state: &AppSharedState| -> Vec<String> {
            let app = state.app_state.try_lock().expect("state lock");
            app.networks["net"].buffers["#reload-test"].messages.iter().map(|m| m.text.clone()).collect()
        };

        reload_log_for_window(&state, "net", "#reload-test", 100, false, true).await;
        assert_eq!(texts(&state), ["live"], "query switch does not reload a channel");

        reload_log_for_window(&state, "net", "#reload-test", 100, true, false).await;
        assert_eq!(texts(&state), ["from before", "waves", "live"]);
        {
            let app = state.app_state.lock().await;
            let msgs = &app.networks["net"].buffers["#reload-test"].messages;
            assert!(!msgs[0].is_action && msgs[1].is_action);
        }

        reload_log_for_window(&state, "net", "#reload-test", 100, true, true).await;
        assert_eq!(texts(&state).len(), 3, "a window reads its log once");
        let _ = std::fs::remove_file(&file);
    }

    /// The Options > IRC rejoin and invite switches send the JOIN lines they promise, and only
    /// for the events they cover.
    #[tokio::test]
    async fn rejoin_and_invite_switches_send_the_joins_they_promise() {
        let state = test_shared_state();
        process_event(&state, None, "net", &IrcEvent::Connected { network: "net".into(), server: "irc.test".into() }).await;
        let mut app = state.app_state.lock().await;
        app.networks.get_mut("net").unwrap().nick = "me".into();
        let channel = |name: &str, key: Option<&str>, parted: bool| BufferState {
            name: name.into(),
            is_channel: true,
            channel_key: key.map(str::to_string),
            parted,
            ..Default::default()
        };
        app.networks.get_mut("net").unwrap().buffers.insert("#a".into(), channel("#a", Some("k"), false));
        app.networks.get_mut("net").unwrap().buffers.insert("#gone".into(), channel("#gone", None, true));
        let invite = IrcEvent::Invite { network: "net".into(), channel: "#room".into(), by: "alice".into() };
        let connected = IrcEvent::Connected { network: "net".into(), server: "irc.test".into() };
        let kick_me = IrcEvent::Kick { network: "net".into(), channel: "#a".into(), nick: "ME".into(), by: "op".into(), reason: None };
        let kick_bob = IrcEvent::Kick { network: "net".into(), channel: "#a".into(), nick: "bob".into(), by: "op".into(), reason: None };

        // Default choices: nothing is joined by itself.
        app.irc_prefs = IrcPrefs::default();
        assert!(rejoin_lines(&app, "net", &invite).is_empty());
        assert!(rejoin_lines(&app, "net", &connected).is_empty());
        assert!(rejoin_lines(&app, "net", &kick_me).is_empty());

        app.irc_prefs = IrcPrefs { auto_join_on_invite: true, rejoin_when_kicked: true, rejoin_on_connect: true, ..IrcPrefs::default() };
        assert_eq!(rejoin_lines(&app, "net", &invite), vec!["JOIN #room".to_string()]);
        // Our own kick rejoins with the channel key; someone else's kick does nothing.
        assert_eq!(rejoin_lines(&app, "net", &kick_me), vec!["JOIN #a k".to_string()]);
        assert!(rejoin_lines(&app, "net", &kick_bob).is_empty());
        // On connect: open channels, except the ones we parted from.
        assert_eq!(rejoin_lines(&app, "net", &connected), vec!["JOIN #a k".to_string()]);
    }

    /// A kick reaches the scripts through process_event, with the kicked nick as $knick.
    #[tokio::test]
    async fn kick_reaches_the_scripts_with_the_kicked_nick() {
        let state = test_shared_state();
        state.script_runtime.lock().await.load("k.mrc", "on *:KICK:#:{ echo $knick was kicked by $nick }");
        process_event(&state, None, "net", &IrcEvent::Connected { network: "net".into(), server: "irc.test".into() }).await;
        let kick = IrcEvent::Kick {
            network: "net".into(),
            channel: "#a".into(),
            nick: "bob".into(),
            by: "op".into(),
            reason: None,
        };
        process_event(&state, None, "net", &kick).await;

        let app = state.app_state.lock().await;
        let status = &app.networks["net"].buffers["status"];
        assert!(status.messages.iter().any(|m| m.text == "bob was kicked by op"));
    }

    /// $snicks of a popup is the selected nicks, joined with commas.
    #[tokio::test]
    async fn popup_snicks_are_the_selected_nicks_joined_by_commas() {
        let state = test_shared_state();
        process_event(&state, None, "net", &IrcEvent::Connected { network: "net".into(), server: "irc.test".into() }).await;
        let nicks = vec!["alice".to_string(), "bob".to_string()];
        let (ctx, args) = popup_context(&state, "net", "alice", &nicks, "#a").await.unwrap();
        assert_eq!(ctx.snicks.as_deref(), Some("alice,bob"));
        assert_eq!(args, nicks);
    }

    /// A popup value with a line break is refused before any script sees it.
    #[tokio::test]
    async fn popup_values_with_line_breaks_are_refused() {
        let state = test_shared_state();
        let nicks = vec!["a
quit".to_string()];
        assert!(popup_context(&state, "net", "a
quit", &nicks, "").await.is_err());
    }

    /// A timer made by an event runs once it is due, and writes to the network's status window.
    #[tokio::test]
    async fn a_due_timer_writes_its_output_to_the_status_window() {
        let state = test_shared_state();
        state.script_runtime.lock().await.load("tm.mrc", "on *:TEXT:*:#:{ timer -m tt 1 100 echo hi }");
        process_event(&state, None, "net", &IrcEvent::Connected { network: "net".into(), server: "irc.test".into() }).await;
        process_event(&state, None, "net", &incoming_message("alice", "#a", "hello")).await;
        // The interval is 100 ms, so the run is due after a short wait.
        tokio::time::sleep(std::time::Duration::from_millis(120)).await;
        run_due_timers(&state, None).await;

        let app = state.app_state.lock().await;
        let status = &app.networks["net"].buffers["status"];
        assert_eq!(status.messages.iter().filter(|m| m.text == "hi").count(), 1);
    }

    /// A disconnect stops the online timers of that network before they run.
    #[tokio::test]
    async fn a_disconnect_stops_the_online_timers_of_its_network() {
        let state = test_shared_state();
        state.script_runtime.lock().await.load("tm.mrc", "on *:TEXT:*:#:{ timer -m tt 1 100 echo hi }");
        process_event(&state, None, "net", &IrcEvent::Connected { network: "net".into(), server: "irc.test".into() }).await;
        process_event(&state, None, "net", &incoming_message("alice", "#a", "hello")).await;
        process_event(&state, None, "net", &IrcEvent::Disconnected { network: "net".into(), reason: "bye".into() }).await;
        run_due_timers(&state, None).await;

        let app = state.app_state.lock().await;
        let status = &app.networks["net"].buffers["status"];
        assert!(!status.messages.iter().any(|m| m.text == "hi"));
    }

    /// The window the UI reports as shown is the one the backend sends lists for. An unknown
    /// network changes nothing, so the shown network stays the one it was.
    #[tokio::test]
    async fn reported_window_becomes_the_shown_one_for_a_known_network_only() {
        let state = test_shared_state();
        process_event(&state, None, "net", &IrcEvent::Connected { network: "net".into(), server: "irc.test".into() }).await;

        let mut app = state.app_state.lock().await;
        assert!(set_active_buffer_state(&mut app, "net", "#Chan"));
        assert_eq!(app.active_network.as_deref(), Some("net"));
        assert_eq!(app.networks["net"].active_buffer, "#chan");

        assert!(!set_active_buffer_state(&mut app, "gone", "status"));
        assert_eq!(app.active_network.as_deref(), Some("net"));
    }

    /// `/query` from a script opens and activates the query window, even without a connection.
    #[tokio::test]
    async fn script_query_opens_the_window_and_activates_it() {
        let state = test_shared_state();
        state.script_runtime.lock().await.load("q.mrc", "on *:TEXT:*:#:{ query $nick hi }");
        process_event(&state, None, "net", &IrcEvent::Connected { network: "net".into(), server: "irc.test".into() }).await;
        process_event(&state, None, "net", &incoming_message("alice", "#a", "hello")).await;

        let app = state.app_state.lock().await;
        let net = &app.networks["net"];
        assert!(net.buffers.contains_key("alice"));
        assert_eq!(net.active_buffer, "alice");
    }

    /// A script line on a network with no connection is dropped, with one status notice.
    #[tokio::test]
    async fn script_send_without_a_connection_is_one_notice() {
        let state = test_shared_state();
        state.script_runtime.lock().await.load("send.mrc", "on *:TEXT:*:#:{ msg $chan got it }");
        process_event(&state, None, "net", &IrcEvent::Connected { network: "net".into(), server: "irc.test".into() }).await;
        process_event(&state, None, "net", &incoming_message("alice", "#a", "hello")).await;

        let app = state.app_state.lock().await;
        let status = &app.networks["net"].buffers["status"];
        let notices: Vec<&str> = status
            .messages
            .iter()
            .map(|m| m.text.as_str())
            .filter(|t| t.contains("not connected"))
            .collect();
        assert_eq!(notices.len(), 1, "{notices:?}");
    }

    /// Regression: the app build enables rustls' `ring` and `aws_lc_rs` features together.
    /// Without an explicit provider the connect task panicked and sent no event.
    #[tokio::test]
    async fn tls_connect_reports_a_stalled_handshake() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let _stall = tokio::spawn(async move {
            let (_socket, _) = listener.accept().await.unwrap();
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
        });
        let (tx, mut rx) = tokio::sync::mpsc::channel(256);
        let config = ferric_core::ConnectConfig {
            network: "test".into(),
            host: "127.0.0.1".into(),
            port,
            use_tls: true,
            nick: "tester".into(),
            username: "tester".into(),
            realname: "tester".into(),
            password: None,
            altnick: None,
            sasl: None,
            tls_fingerprint: None,
            allow_self_signed: false,
            skip_motd: false,
        };
        let mut client = ferric_core::IrcClient::new(config, tx);
        client.set_connect_timeout(std::time::Duration::from_millis(300));
        client.connect().await.unwrap();
        match tokio::time::timeout(std::time::Duration::from_secs(5), rx.recv()).await {
            Ok(Some(ferric_core::IrcEvent::Error { message, .. })) => {
                assert!(message.contains("at tls handshake"), "{message}");
            }
            other => panic!("expected an error event, got {other:?}"),
        }
    }

    #[test]
    fn ordinary_sentences_are_logged_and_mistyped_credential_commands_are_not() {
        for target in ["#chan", "alice", "@#chan"] {
            for text in [
                "hello there", "das passt", "der Kompass ist kaputt", "gestern in der Oper", "I will register tomorrow",
                "please identify yourself", "pass auf dich auf", "Oper war gestern sehr laut", "password", "NickServ is down",
                "the ghost of christmas", "",
            ] {
                assert!(own_line_loggable(target, text), "{target}: {text}");
            }
            for text in [
                "/msg nickserv hi", "  /me waves", "identify hunter2", "IdEnTiFy alice hunter2", ".identify hunter2",
                " identify hunter2", "password: hunter2", "pass hunter2", "PASS alice:hunter2", "oper alice hunter2",
                "register hunter2 alice@example.net", "ghost alice hunter2", "recover alice hunter2",
                "login alice hunter2", "msg nickserv identify hunter2", "nickserv: identify hunter2",
                "msg NickServ set password hunter2", "quote pass hunter2", "hello\nidentify hunter2",
            ] {
                assert!(!own_line_loggable(target, text), "{target}: {text}");
            }
        }
    }

    /// Lines of several windows that wait together reach their own file, each once and in order.
    #[test]
    fn waiting_log_lines_are_written_in_order_to_their_files() {
        let dir = std::env::temp_dir().join(format!("ferric-log-burst-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let writer = LogWriter::start(ChatLog::new(dir.clone()));
        for i in 0..LOG_QUEUE_LINES {
            writer.submit("net", ["#a", "#b", "#c"][i % 3], &i.to_string());
        }
        assert_eq!(writer.dropped.load(Ordering::Relaxed), 0);
        drop(writer);
        let numbers = |name: &str| -> Vec<usize> {
            let text = fs::read_to_string(dir.join("net").join(name)).unwrap_or_default();
            text.lines().map(|line| line.rsplit(' ').next().unwrap().parse().unwrap()).collect()
        };
        let expected = |rest: usize| (0..LOG_QUEUE_LINES).filter(|i| i % 3 == rest).collect::<Vec<_>>();
        for (rest, name) in ["#a.log", "#b.log", "#c.log"].into_iter().enumerate() {
            for _ in 0..100 {
                if numbers(name).len() == expected(rest).len() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            assert_eq!(numbers(name), expected(rest), "{name}");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn nothing_typed_to_services_bouncer_modules_or_status_is_logged() {
        for target in [
            "NickServ", "chanserv", "AuthServ", "BouncerServ", "Q@services.example.net", "NickServ@services.example.net",
            "*status", "*controlpanel", "*sasl", "status",
        ] {
            assert!(!own_line_loggable(target, "hunter2"), "{target}");
            assert!(!own_line_loggable(target, "set alice hunter2"), "{target}");
        }
        assert!(own_line_loggable("#nickserv", "hello there"));
    }

    /// The send path and our own line echoed back by a bouncer use the same rule.
    #[tokio::test]
    async fn sent_and_echoed_lines_are_logged_by_the_same_rule() {
        let mut state = test_shared_state();
        let dir = std::env::temp_dir().join(format!("ferric-own-lines-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        state.logging = std::sync::Mutex::new(LogSettings {
            enabled: true, writer: LogWriter::start(ChatLog::new(dir.clone())), channel: true, query: true, status: true, dir: dir.clone(),
        });
        for (target, text) in [("NickServ", "hunter2"), ("alice", "identify hunter2"), ("alice", "das passt")] {
            let sent = SentLine {
                reply_to: None, network: "net", target, nick: "me", text: text.into(), is_action: false, is_encrypted: false,
            };
            record_own_message::<tauri::Wry>(&state, None, sent).await;
            log_incoming(&state, "me", &incoming_message("me", target, text));
        }
        // Dropping the settings ends the writer thread once its queue is empty; the last line is awaited.
        drop(state);
        let read = || fs::read_to_string(dir.join("net").join("alice.log")).unwrap_or_default();
        for _ in 0..100 {
            if read().lines().count() == 2 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(read().matches("<me> das passt").count(), 2);
        assert!(!read().contains("hunter2"));
        assert!(!dir.join("net").join("nickserv.log").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn dh1080_nick_validation() {
        assert!(valid_dh_nick("Alice"));
        assert!(valid_dh_nick("[a]\\`_^{|}-9"));
        assert!(valid_dh_nick(&"a".repeat(32)));
        assert!(!valid_dh_nick(""));
        assert!(!valid_dh_nick("bad name"));
        assert!(!valid_dh_nick("bad:name"));
        assert!(!valid_dh_nick("a,b"));
        assert!(!valid_dh_nick("a\r\nb"));
        assert!(!valid_dh_nick("#chan"));
        assert!(!valid_dh_nick(&"a".repeat(33)));
    }

    fn pending_key(i: usize) -> (String, String) {
        dh_key("net", &format!("nick{i}"))
    }

    #[test]
    fn dh1080_pending_keeps_at_most_16() {
        let t0 = Instant::now();
        let mut map = DhPending::new();
        for i in 0..20 {
            let pair = Dh1080Keypair::generate().unwrap();
            dh_pending_insert(&mut map, pending_key(i), pair, t0 + Duration::from_secs(i as u64));
        }
        assert_eq!(map.len(), DH_PENDING_MAX);
        assert!(!map.contains_key(&pending_key(0)));
        assert!(map.contains_key(&pending_key(19)));
    }

    #[test]
    fn dh1080_pending_drops_old_entries() {
        let t0 = Instant::now();
        let mut map = DhPending::new();
        dh_pending_insert(&mut map, pending_key(1), Dh1080Keypair::generate().unwrap(), t0);
        dh_pending_insert(&mut map, pending_key(2), Dh1080Keypair::generate().unwrap(), t0 + Duration::from_secs(10));
        // A new entry 301 s after the first drops it; the one 291 s old stays.
        dh_pending_insert(&mut map, pending_key(3), Dh1080Keypair::generate().unwrap(), t0 + Duration::from_secs(301));
        assert!(!map.contains_key(&pending_key(1)));
        assert!(map.contains_key(&pending_key(2)));
        assert!(map.contains_key(&pending_key(3)));
        // take: fresh entry works once, stale entry is refused.
        let now = t0 + Duration::from_secs(302);
        assert!(dh_pending_take(&mut map, &pending_key(3), now).is_some());
        assert!(dh_pending_take(&mut map, &pending_key(3), now).is_none());
        assert!(dh_pending_take(&mut map, &pending_key(2), t0 + Duration::from_secs(311)).is_none());
        assert!(map.is_empty());
    }

    #[test]
    fn dh1080_init_rate_limits() {
        let t0 = Instant::now();
        let mut rate = DhInitRate::default();
        // 3 per nick per minute, case-insensitive; dropped lines are not counted.
        assert!(rate.allow("net", "Alice", t0));
        assert!(rate.allow("net", "alice", t0 + Duration::from_secs(1)));
        assert!(rate.allow("net", "ALICE", t0 + Duration::from_secs(2)));
        assert!(!rate.allow("net", "alice", t0 + Duration::from_secs(3)));
        assert!(rate.allow("other", "alice", t0 + Duration::from_secs(3)));
        assert!(rate.allow("net", "alice", t0 + Duration::from_secs(61)));
        // 20 per network per minute.
        let mut rate = DhInitRate::default();
        for i in 0..20 {
            assert!(rate.allow("net", &format!("nick{i}"), t0), "{i}");
        }
        assert!(!rate.allow("net", "nick20", t0 + Duration::from_secs(30)));
        assert!(rate.allow("other", "nick20", t0 + Duration::from_secs(30)));
        assert!(rate.allow("net", "nick20", t0 + Duration::from_secs(60)));
    }

    #[test]
    fn identd_username_check() {
        assert!(valid_identd_username("ferric"));
        assert!(valid_identd_username("A-b_c.9"));
        assert!(valid_identd_username(&"a".repeat(32)));
        assert!(!valid_identd_username(&"a".repeat(33)));
        assert!(!valid_identd_username("bad name"));
        assert!(!valid_identd_username("bad:name"));
        assert!(!valid_identd_username("nick\r\n"));
        assert!(!valid_identd_username("\u{e9}"));
    }

    #[test]
    fn tls_trust_pins_only_certificates_without_a_public_authority() {
        let own = |s: &str| Some(s.to_string());
        // New server: a public certificate is not pinned, any other one is.
        assert_eq!(tls_trust(None, Some(("aa", true))), (None, own("ca")));
        assert_eq!(tls_trust(None, Some(("aa", false))), (own("aa"), own("self:aa")));
        // Decided servers stay as they are, whatever they show now.
        assert_eq!(tls_trust(Some("ca"), Some(("bb", false))), (None, None));
        assert_eq!(tls_trust(Some("self:aa"), Some(("bb", true))), (own("aa"), None));
        // A bare pin from an older version: freed for a public certificate, kept otherwise.
        assert_eq!(tls_trust(Some("aa"), Some(("bb", true))), (None, own("ca")));
        assert_eq!(tls_trust(Some("aa"), Some(("bb", false))), (own("aa"), own("self:aa")));
        assert_eq!(tls_trust(Some("aa"), None), (own("aa"), None));
    }

    #[test]
    fn auto_keyx_target_validation() {
        assert!(is_valid_auto_keyx_target("Alice", "Bob"));
        assert!(is_valid_auto_keyx_target("cool_user", "Bob"));
        // Own nick
        assert!(!is_valid_auto_keyx_target("Bob", "Bob"));
        assert!(!is_valid_auto_keyx_target("bob", "BOB"));
        // Channel
        assert!(!is_valid_auto_keyx_target("#channel", "Bob"));
        assert!(!is_valid_auto_keyx_target("&channel", "Bob"));
        // Status
        assert!(!is_valid_auto_keyx_target("status", "Bob"));
        assert!(!is_valid_auto_keyx_target("STATUS", "Bob"));
        // Services
        assert!(!is_valid_auto_keyx_target("NickServ", "Bob"));
        assert!(!is_valid_auto_keyx_target("chanserv", "Bob"));
        assert!(!is_valid_auto_keyx_target("MemoServ", "Bob"));
        assert!(!is_valid_auto_keyx_target("OperServ", "Bob"));
        assert!(!is_valid_auto_keyx_target("Auth", "Bob"));
        // Invalid syntax
        assert!(!is_valid_auto_keyx_target("", "Bob"));
        assert!(!is_valid_auto_keyx_target("invalid name", "Bob"));
    }

    #[test]
    fn query_buffer_ensure_and_open_lifecycle() {
        let mut st = AppState::new();
        assert_eq!(ensure_query_buffer(&mut st, "net", "alice"), None);
        assert_eq!(open_query_buffer(&mut st, "net", "alice"), None);

        // Add network
        st.networks.insert("net".to_string(), NetworkState {
            id: "net".to_string(),
            server: "irc.test".to_string(),
            nick: "Bob".to_string(),
            connected: true,
            active_buffer: "status".to_string(),
            buffers: BTreeMap::new(),
            label: String::new(),
            server_network: String::new(),
            order: None,
            enabled: true,
            caps: Vec::new(),
            monitor_online: Vec::new(),
            metadata: BTreeMap::new(),
            bouncer_networks: BTreeMap::new(),
            server_icon: None,
            chathistory_max: 0,
            msgreftypes: Vec::new(),
        });

        // ensure_query_buffer does NOT switch active_buffer
        assert_eq!(st.networks["net"].active_buffer, "status");
        assert_eq!(ensure_query_buffer(&mut st, "net", "alice"), Some(true));
        assert!(st.networks["net"].buffers.contains_key("alice"));
        assert_eq!(st.networks["net"].active_buffer, "status");

        // Calling again indicates it was NOT new
        assert_eq!(ensure_query_buffer(&mut st, "net", "alice"), Some(false));

        // open_query_buffer DOES switch active_buffer
        assert_eq!(open_query_buffer(&mut st, "net", "alice"), Some(false));
        assert_eq!(st.networks["net"].active_buffer, "alice");

        // New buffer via open_query_buffer
        assert_eq!(open_query_buffer(&mut st, "net", "charlie"), Some(true));
        assert!(st.networks["net"].buffers.contains_key("charlie"));
        assert_eq!(st.networks["net"].active_buffer, "charlie");
    }

    #[tokio::test]
    async fn connectfail_runs_for_connection_failure_errors_only() {
        let state = test_shared_state();
        state
            .script_runtime
            .lock()
            .await
            .load("cf.mrc", "on *:CONNECTFAIL:{ echo cf $1- }\n");

        let cert_notice = IrcEvent::Error {
            network: "net".into(),
            message: "Certificate checked (self-signed allowed)".into(),
        };
        process_event(&state, None, "net", &cert_notice).await;

        let conn_fail = IrcEvent::Error {
            network: "net".into(),
            message: "Connection failed to 127.0.0.1:6667 at tcp connect: refused".into(),
        };
        process_event(&state, None, "net", &conn_fail).await;

        let st = state.app_state.lock().await;
        let msgs: Vec<&str> = st.networks["net"].buffers["status"]
            .messages
            .iter()
            .map(|m| m.text.as_str())
            .collect();
        assert!(msgs.iter().any(|t| *t == "cf Connection failed to 127.0.0.1:6667 at tcp connect: refused"), "{msgs:?}");
        assert!(!msgs.iter().any(|t| t.starts_with("cf Certificate")), "{msgs:?}");
    }
}
