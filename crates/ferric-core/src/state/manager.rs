use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::collections::{BTreeMap, HashSet, VecDeque};
use std::hash::{Hash, Hasher};
use crate::connection::event::{HistoryItem, IrcEvent};
use crate::protocol::{IrcMessage, StyledSpan};
use crate::text::{is_channel_name_with, strip_status_prefix};

/// Most entries kept per ban, exception or invite list of a channel.
const MAX_CHANNEL_LIST: usize = 1000;

/// Most channel buffers one network keeps. A server can name channels the user never joined,
/// by JOIN or PRIVMSG; past this many, such lines are not kept.
const MAX_CHANNEL_BUFFERS: usize = 500;

/// The structured form of a system line (join, part, quit, ...). `ChatMessage::text` keeps the
/// English wording for logs and scripts; the interface uses `kind` and `args` to show the line
/// in the user's language.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessageEvent {
    pub kind: String,
    #[serde(default)]
    pub args: std::collections::BTreeMap<String, String>,
}

impl MessageEvent {
    pub fn new(kind: &str, args: &[(&str, &str)]) -> Self {
        Self {
            kind: kind.to_string(),
            args: args.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ChatMessage {
    #[serde(default)]
    pub id: u64,
    #[serde(default)]
    pub sender: String,
    #[serde(default)]
    pub text: String,
    #[serde(default, skip_serializing)]
    pub spans: Vec<StyledSpan>,
    /// Set on system lines the interface can translate; `None` for everything else.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event: Option<MessageEvent>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_notice: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_action: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_encrypted: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_highlight: bool,
    #[serde(default)]
    pub timestamp: u64,
    /// Read back from the log file. Its time has whole seconds only, so the UI shows it without milliseconds.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub from_log: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub msgid: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_bot: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_oper: bool,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub reactions: BTreeMap<String, Vec<String>>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub redacted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub redact_reason: Option<String>,
    /// Memory only. The sender was ignored when the line came, so it never counts as unread.
    #[serde(skip)]
    pub ignored: bool,
}

impl ChatMessage {
    /// Remove a reaction by emoji and nick case-insensitively.
    fn remove_reaction(&mut self, emoji: &str, nick: &str) -> bool {
        let Some(users) = self.reactions.get_mut(emoji) else { return false; };
        let before = users.len();
        users.retain(|n| !n.eq_ignore_ascii_case(nick));
        let changed = users.len() != before;
        if users.is_empty() {
            self.reactions.remove(emoji);
        }
        changed
    }
    /// Bound both retained text and work per incoming reaction, even in a long scrollback.
    fn add_reaction(&mut self, emoji: &str, nick: &str) -> bool {
        if emoji.is_empty() || emoji.len() > 64 || nick.is_empty() || nick.len() > 128 {
            return false;
        }
        if let Some(users) = self.reactions.get(emoji) {
            if users.len() >= 64 || users.iter().any(|n| n.eq_ignore_ascii_case(nick)) {
                return false;
            }
        } else if self.reactions.len() >= 16 {
            return false;
        }
        let mut bytes = nick.len() + if self.reactions.contains_key(emoji) { 0 } else { emoji.len() };
        let mut count = 0;
        for (symbol, users) in &self.reactions {
            bytes += symbol.len() + users.iter().map(String::len).sum::<usize>();
            count += users.len();
        }
        if bytes > 4096 || count >= 128 {
            return false;
        }
        self.reactions.entry(emoji.to_owned()).or_default().push(nick.to_owned());
        true
    }
}

#[derive(Debug, Clone, Default, Hash, Serialize, Deserialize)]
pub struct ChannelUser {
    pub nick: String,
    pub prefix: Option<char>, // '~', '&', '@', '%', '+'
    #[serde(default)]
    pub prefix_modes: Vec<char>,
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub away: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub realname: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_oper: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct EntityMetadata {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pronouns: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub homepage: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
}

impl EntityMetadata {
    fn is_empty(&self) -> bool {
        self.display_name.is_none()
            && self.color.is_none()
            && self.status.is_none()
            && self.pronouns.is_none()
            && self.bot.is_none()
            && self.homepage.is_none()
            && self.avatar.is_none()
    }

    fn apply_key(&mut self, key: &str, value: Option<String>) {
        let valid_color = |s: &str| -> Option<String> {
            let hex = s.strip_prefix('#')?;
            (hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit())).then(|| s.to_string())
        };
        match key {
            "display-name" => self.display_name = value,
            "color" => self.color = value.and_then(|v| valid_color(&v)),
            "status" => self.status = value,
            "pronouns" => self.pronouns = value,
            "bot" => self.bot = value,
            "homepage" => self.homepage = value.filter(|u| u.starts_with("https://") || u.starts_with("http://")),
            "avatar" => self.avatar = value,
            _ => {}
        }
    }
}

fn is_zero_u32(v: &u32) -> bool {
    *v == 0
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct BufferState {
    #[serde(default)]
    pub name: String, // channel name or nick or "status"
    #[serde(default)]
    pub is_channel: bool,
    /// Set when the server refused us a rejoin (473, invite only). We are not in the channel, so the
    /// UI leaves it out of the channel list; the buffer and its log stay. Our own join clears it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub left: bool,
    /// Memory only. Set when we parted or were kicked and did not join again, so a reconnect does
    /// not rejoin a channel window that stays open after a part.
    #[serde(skip)]
    pub parted: bool,
    /// Memory only. Set once the log lines from before this run are in `messages`, so a window reads
    /// its log back once. A window that is closed and opened again reads it again.
    #[serde(skip)]
    pub log_loaded: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub topic: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub users: BTreeMap<String, ChannelUser>,
    #[serde(default, skip_serializing_if = "VecDeque::is_empty")]
    pub messages: VecDeque<ChatMessage>,
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub unread_count: u32,
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub highlight_count: u32,
    /// Who set the current topic, when the server said.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub topic_set_by: Option<String>,
    /// Topic changes, oldest first. A change to the same text is not added twice.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub topic_history: Vec<TopicChange>,
    /// Mode letters without a parameter that are set on the channel, e.g. "nt".
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub channel_flags: String,
    /// Channel key (+k) and user limit (+l), when set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel_limit: Option<String>,
    /// Ban list (+b) as the server reports it, plus changes seen in MODE lines.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bans: Vec<BanEntry>,
    /// Except list (+e) and invite list (+I), kept the same way as the bans.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub excepts: Vec<BanEntry>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub invites: Vec<BanEntry>,
    /// Only in UI snapshots: how `messages` relates to what the UI already holds. "full" replaces
    /// the UI's list, "append" adds to it, "same" keeps it. Empty elsewhere.
    #[serde(default)]
    pub messages_mode: String,
    /// Edits travel separately so they can coexist with an append in the same snapshot.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub message_updates: Vec<ChatMessage>,
    #[serde(skip)]
    pub changed_ids: std::collections::BTreeSet<u64>,
    #[serde(skip)]
    pub edit_revision: u64,
    /// Only in UI snapshots: "full" when the lists (users, topic history, bans, excepts and
    /// invites) are included; "same" when the UI keeps the ones it has. Empty elsewhere.
    #[serde(default)]
    pub lists_mode: String,
    /// Hash of the current lists (users, bans, etc.) sent to UI for O(1) change detection.
    #[serde(default)]
    pub lists_hash: u64,
    /// Cached hash on the backend to avoid rehashing unchanged user tables on every tick.
    #[serde(skip)]
    pub cached_lists_hash: std::cell::Cell<Option<u64>>,
    /// Active IRCv3 `+typing` users: nick -> expiry timestamp (ms).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub typing: BTreeMap<String, u64>,
    /// Synchronized IRCv3 `draft/read-marker` timestamp (UTC ms).
    #[serde(default, skip_serializing_if = "is_zero_u64")]
    pub last_read_ts: u64,
    /// True once server signaled `draft/chathistory-end` for older paging.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub history_exhausted: bool,
    /// True after initial automatic `CHATHISTORY` request was triggered for this buffer.
    #[serde(skip)]
    pub history_loaded: bool,
}

fn is_zero_u64(v: &u64) -> bool {
    *v == 0
}

/// One ban mask. `by` is empty when the server did not say who set it.
#[derive(Debug, Clone, Hash, Serialize, Deserialize)]
pub struct BanEntry {
    pub mask: String,
    pub by: String,
    pub at: u64,
}

/// One topic as it was set: who set it, when (Unix time in seconds), and the text.
#[derive(Debug, Clone, Hash, Serialize, Deserialize)]
pub struct TopicChange {
    pub by: String,
    pub at: u64,
    pub topic: String,
}

/// A channel keeps at most this many topic changes; the oldest are dropped first.
pub const MAX_TOPIC_HISTORY: usize = 50;

/// A buffer keeps at most this many messages; the oldest are dropped first.
pub const MAX_BUFFER_MESSAGES: usize = 2000;
/// How far a line from the server history and the same line stored here may be apart.
const HISTORY_CLOCK_SKEW_MS: u64 = 5_000;

/// A network keeps at most this many query buffers.
pub const MAX_QUERY_BUFFERS: usize = 200;

/// The UI renders at most this many rows per buffer, so a state snapshot carries no more.
pub const MAX_UI_MESSAGES: usize = 1000;

/// Newest messages per buffer that a sync sends to the UI. Older history comes with
/// `buffer_history` when the buffer is opened, so buffers nobody is looking at stay small.
pub const UI_TAIL_MESSAGES: usize = 200;

impl BufferState {
    /// Copy for the UI: same fields, only the newest `MAX_UI_MESSAGES` messages, lists included.
    fn ui_copy(&self) -> BufferState {
        let skip = self.messages.len().saturating_sub(MAX_UI_MESSAGES);
        self.ui_copy_with(self.messages.range(skip..).cloned().collect(), "full", true)
    }

    /// Hash of the lists the UI copies. A sync sends the lists only when this changed.
    pub fn lists_hash(&self) -> u64 {
        if let Some(h) = self.cached_lists_hash.get() {
            return h;
        }
        let mut hasher = DefaultHasher::new();
        self.users.hash(&mut hasher);
        self.topic_history.hash(&mut hasher);
        self.bans.hash(&mut hasher);
        self.excepts.hash(&mut hasher);
        self.invites.hash(&mut hasher);
        let h = hasher.finish();
        self.cached_lists_hash.set(Some(h));
        h
    }

    /// Clears the cached lists hash when users, bans, excepts, invites or topic history change.
    pub fn invalidate_lists_hash(&self) {
        self.cached_lists_hash.set(None);
    }

    /// The buffer for the UI with the given messages. The lists are copied only when `with_lists`;
    /// otherwise they stay empty and `lists_mode` tells the UI to keep the ones it has.
    fn ui_copy_with(&self, messages: Vec<ChatMessage>, messages_mode: &str, with_lists: bool) -> BufferState {
        let mut copy = BufferState {
            name: self.name.clone(),
            is_channel: self.is_channel,
            left: self.left,
            parted: false,
            log_loaded: false,
            topic: self.topic.clone(),
            users: BTreeMap::new(),
            messages: messages.into(),
            messages_mode: messages_mode.to_string(),
            message_updates: Vec::new(),
            changed_ids: Default::default(),
            edit_revision: 0,
            lists_mode: String::from("same"),
            unread_count: self.unread_count,
            highlight_count: self.highlight_count,
            topic_set_by: self.topic_set_by.clone(),
            topic_history: Vec::new(),
            channel_flags: self.channel_flags.clone(),
            channel_key: self.channel_key.clone(),
            channel_limit: self.channel_limit.clone(),
            bans: Vec::new(),
            excepts: Vec::new(),
            invites: Vec::new(),
            lists_hash: self.lists_hash(),
            cached_lists_hash: std::cell::Cell::new(self.cached_lists_hash.get()),
            typing: {
                let now = now_millis();
                self.typing
                    .iter()
                    .filter(|(_, exp)| **exp > now)
                    .map(|(k, v)| (k.clone(), *v))
                    .collect()
            },
            last_read_ts: self.last_read_ts,
            history_exhausted: self.history_exhausted,
            history_loaded: false,
        };
        if with_lists {
            copy.users = self.users.clone();
            copy.topic_history = self.topic_history.clone();
            copy.bans = self.bans.clone();
            copy.excepts = self.excepts.clone();
            copy.invites = self.invites.clone();
            copy.lists_mode = String::from("full");
        }
        copy
    }

    /// Appends a message and drops the oldest ones beyond `MAX_BUFFER_MESSAGES`.
    pub fn push_message(&mut self, message: ChatMessage) {
        if self.messages.len() == MAX_BUFFER_MESSAGES {
            if let Some(old) = self.messages.pop_front() {
                self.changed_ids.remove(&old.id);
            }
        }
        self.messages.push_back(message);
    }

    /// The lines of a server history batch this buffer does not hold yet, oldest first. A line that
    /// is here without a msgid (read from the log, or sent by us) takes over the server's msgid.
    fn new_history_lines<'a>(&mut self, items: &'a [HistoryItem]) -> Vec<&'a HistoryItem> {
        let mut known: HashSet<String> = self.messages.iter().filter_map(|m| m.msgid.clone()).collect();
        let mut taken: HashSet<u64> = HashSet::new();
        let mut fresh = Vec::new();
        for item in items {
            if item.msgid.as_ref().is_some_and(|id| known.contains(id)) {
                continue;
            }
            // The log has the local time and no line breaks, so the two can differ a little.
            let same = self.messages.iter_mut().find(|m| {
                (m.msgid.is_none() || item.msgid.is_none())
                    && m.timestamp.abs_diff(item.timestamp) <= HISTORY_CLOCK_SKEW_MS
                    && m.sender.eq_ignore_ascii_case(&item.sender)
                    && m.text.replace('\n', " ") == item.text.replace('\n', " ")
                    && !taken.contains(&m.id)
            });
            if let Some(line) = same {
                taken.insert(line.id);
                if line.msgid.is_none() && item.msgid.is_some() {
                    line.msgid.clone_from(&item.msgid);
                    self.changed_ids.insert(line.id);
                    self.edit_revision = self.edit_revision.wrapping_add(1);
                }
            } else {
                fresh.push(item);
            }
            known.extend(item.msgid.clone());
        }
        fresh.sort_by_key(|item| item.timestamp);
        fresh
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkState {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub server: String,
    #[serde(default)]
    pub nick: String,
    #[serde(default)]
    pub connected: bool,
    #[serde(default)]
    pub active_buffer: String,
    #[serde(default)]
    pub buffers: BTreeMap<String, BufferState>,
    /// The name shown for the network, when the server order gives one. Empty shows `id`.
    #[serde(default)]
    pub label: String,
    /// The network name the server gives in its 005 NETWORK token, e.g. "EFNet". Empty until one came.
    #[serde(default)]
    pub server_network: String,
    /// The place in the server order, which is also the startup order. None for networks the list does not name.
    #[serde(default)]
    pub order: Option<usize>,
    /// Whether the server is enabled in the server manager. A disabled server is not shown in the sidebar.
    #[serde(default = "network_enabled_default")]
    pub enabled: bool,
    /// Active IRCv3 capabilities negotiated for this connection.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub caps: Vec<String>,
    /// Monitored nicknames currently online (`RPL_MONONLINE` / `RPL_MONOFFLINE`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub monitor_online: Vec<String>,
    /// IRCv3 `draft/metadata` / `draft/metadata-2` key map keyed by lowercase nick or channel.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub metadata: BTreeMap<String, EntityMetadata>,
    /// Upstream bouncer networks (`soju.im/bouncer-networks`) keyed by netid.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub bouncer_networks: BTreeMap<String, BTreeMap<String, String>>,
    /// Server-advertised `005 ICON=<url>` (`draft/network-icon`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_icon: Option<String>,
    /// `005 CHATHISTORY=<max>` token value (0 if unlimited, default 50).
    #[serde(default)]
    pub chathistory_max: usize,
    /// `005 MSGREFTYPES=...` supported selectors in server order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub msgreftypes: Vec<String>,
}

fn network_enabled_default() -> bool {
    true
}

impl NetworkState {
    /// Whether a channel buffer `key` may exist: it does already, or the network has room.
    fn has_room_for_channel(&self, key: &str) -> bool {
        self.buffers.contains_key(key)
            || self.buffers.values().filter(|b| b.is_channel).count() < MAX_CHANNEL_BUFFERS
    }

    /// Heals a stale `active_buffer` (e.g. after loading persisted state or
    /// evicting buffers): falls back to `status` when the named buffer is gone.
    pub fn heal_active_buffer(&mut self) {
        if self.active_buffer.is_empty() || !self.buffers.contains_key(&self.active_buffer) {
            self.active_buffer = "status".to_string();
        }
    }

    /// Call before creating the query buffer `new_key`: when the network already holds
    /// `MAX_QUERY_BUFFERS` queries, drops the one with the oldest last activity that is not the
    /// active buffer. Does nothing if `new_key` already exists.
    pub fn make_room_for_query(&mut self, new_key: &str) {
        if self.buffers.contains_key(new_key) {
            return;
        }
        let is_query = |key: &String, buf: &BufferState| !buf.is_channel && key.as_str() != "status";
        let query_count = self.buffers.iter().filter(|(k, b)| is_query(k, b)).count();
        let mut query_count = query_count;
        while query_count >= MAX_QUERY_BUFFERS {
            // Message ids only grow, so the last message id orders buffers by recent activity.
            let oldest = self
                .buffers
                .iter()
                .filter(|(k, b)| is_query(k, b) && **k != self.active_buffer)
                .min_by_key(|(_, b)| b.messages.back().map_or(0, |m| m.id))
                .map(|(k, _)| k.clone());
            match oldest {
                Some(key) => {
                    self.buffers.remove(&key);
                    query_count = query_count.saturating_sub(1);
                }
                None => break,
            }
        }
        self.heal_active_buffer();
    }
}

/// The Options > IRC choices the state and the event loop act on. Sent by the UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct IrcPrefs {
    pub auto_join_on_invite: bool,
    pub rejoin_when_kicked: bool,
    pub rejoin_on_connect: bool,
    /// Off: a channel window closes when we are kicked or the connection is lost.
    pub keep_open_on_kick_quit: bool,
    pub show_active_away: bool,
    pub show_active_ctcp: bool,
    pub show_active_invite: bool,
    pub show_active_notice: bool,
    pub show_active_query: bool,
    pub show_active_whois: bool,
}

impl Default for IrcPrefs {
    /// Before the UI sends its choices: channel windows stay open and nothing is rerouted.
    fn default() -> Self {
        Self {
            auto_join_on_invite: false,
            rejoin_when_kicked: false,
            rejoin_on_connect: false,
            keep_open_on_kick_quit: true,
            show_active_away: false,
            show_active_ctcp: false,
            show_active_invite: false,
            show_active_notice: false,
            show_active_query: false,
            show_active_whois: false,
        }
    }
}

/// An Ignore entry of the address book, as the UI sends it. `network` of None means every network.
#[derive(Debug, Clone, Deserialize)]
pub struct IgnoreRule {
    pub mask: String,
    pub network: Option<String>,
}

/// Most ignore rules kept, and the longest mask in bytes; what goes beyond is left out.
const MAX_IGNORE_RULES: usize = 1000;
const MAX_IGNORE_MASK: usize = 512;

/// Whether all of `text` matches `mask`, where `*` is any text and `?` one character. The script
/// matcher is not used: it reads `&` as a word, and nicks can contain it.
fn mask_matches(mask: &[char], text: &[char]) -> bool {
    let (mut m, mut t) = (0, 0);
    // The last `*` and the text position it was tried up to.
    let mut star = None;
    while t < text.len() {
        if mask.get(m) == Some(&'*') {
            star = Some((m, t));
            m += 1;
        } else if mask.get(m).is_some_and(|c| *c == '?' || *c == text[t]) {
            m += 1;
            t += 1;
        } else if let Some((star_m, star_t)) = star {
            star = Some((star_m, star_t + 1));
            m = star_m + 1;
            t = star_t + 1;
        } else {
            return false;
        }
    }
    mask[m..].iter().all(|c| *c == '*')
}

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
pub struct AppState {
    /// Options > IRC. Not serialised.
    #[serde(skip)]
    pub irc_prefs: IrcPrefs,
    /// Lower-case (mask, network) of the ignore rules. Not serialised.
    #[serde(skip)]
    ignore_rules: Vec<(Vec<char>, Option<String>)>,
    pub networks: BTreeMap<String, NetworkState>,
    pub active_network: Option<String>,
    /// Per-network PREFIX pairs (mode letter, symbol), highest rank first, for the UI mode menu.
    /// The fallback pairs are used until the server sends a valid PREFIX; networks without any
    /// event yet have no entry. `default` keeps older serialized states loadable.
    #[serde(default)]
    pub network_prefix: BTreeMap<String, Vec<(char, char)>>,
    #[serde(default)]
    next_msg_id: u64,
    /// Per-network RPL_ISUPPORT data (PREFIX, CHANMODES); not sent to the UI.
    #[serde(skip)]
    isupport: BTreeMap<String, Isupport>,
    /// Masks received since the last end of each list, to drop the entries a listing no
    /// longer has. Not serialised.
    #[serde(skip)]
    list_seen: BTreeMap<(String, String, char), std::collections::BTreeSet<String>>,
    /// Per (network, buffer): the id of the newest message the UI was sent. Not serialised.
    #[serde(skip)]
    sent_to_ui: BTreeMap<(String, String), u64>,
    /// Per (network, buffer): the hash of the lists last sent to the UI. Not serialised.
    #[serde(skip)]
    sent_lists: BTreeMap<(String, String), u64>,
    /// Counts the states the UI has been offered: it moves when `ui_snapshot_delta` finds the state
    /// changed since its last call. The UI skips a sync whose revision it already applied.
    pub revision: u64,
    /// Digest of the state `revision` was last moved for. Not serialised.
    #[serde(skip)]
    digest: u64,
    /// Monotonic counter of mutations applied to state (events, UI commands).
    #[serde(skip)]
    pub events_counter: u64,
    /// Value of `events_counter` when `digest` was last refreshed.
    #[serde(skip)]
    pub last_digest_counter: u64,
    /// When true, an incoming message that opens a new query leaves the active window alone.
    #[serde(skip)]
    no_focus_new_query: bool,
    /// When true, the main window is unfocused or minimized so new queries stay unread.
    #[serde(skip)]
    window_unfocused: bool,
}

/// Values longer than this (in characters) are ignored.
const MAX_ISUPPORT_VALUE: usize = 32;

/// Fallback used until the server sends a valid PREFIX token: (mode, symbol), highest rank first.
const DEFAULT_PREFIX: [(char, char); 5] = [('q', '~'), ('a', '&'), ('o', '@'), ('h', '%'), ('v', '+')];

/// Parsed RPL_ISUPPORT tokens for one network. `None` means "not sent yet, use the fallback".
#[derive(Default, Debug, Clone)]
struct Isupport {
    /// (mode letter, symbol) pairs from PREFIX=(modes)symbols, highest rank first.
    prefix: Option<Vec<(char, char)>>,
    /// CHANMODES groups A (list), B (always param), C (param when set), D (no param).
    chanmodes: Option<[String; 4]>,
    /// CHANTYPES prefixes. `None` means "not sent yet, use the default prefixes".
    chantypes: Option<String>,
    /// Maximum messages per `CHATHISTORY` call (`0` = server unlimited, `None` = unset/default 50).
    chathistory_max: Option<usize>,
    /// Supported `CHATHISTORY` message reference selectors in priority order (`msgid`, `timestamp`).
    msgreftypes: Vec<String>,
    /// Server icon URL (`005 ICON=<url>`).
    icon: Option<String>,
}

impl Isupport {
    fn pairs(&self) -> &[(char, char)] {
        self.prefix.as_deref().unwrap_or(&DEFAULT_PREFIX)
    }

    fn mode_for_symbol(&self, symbol: char) -> Option<char> {
        self.pairs().iter().find(|(_, s)| *s == symbol).map(|(m, _)| *m)
    }

    fn symbol_for_mode(&self, mode: char) -> Option<char> {
        self.pairs().iter().find(|(m, _)| *m == mode).map(|(_, s)| *s)
    }

    /// Lower is higher rank.
    fn rank(&self, mode: char) -> Option<usize> {
        self.pairs().iter().position(|(m, _)| *m == mode)
    }

    fn mode_takes_param(&self, mode: char, adding: bool) -> bool {
        if self.symbol_for_mode(mode).is_some() {
            return true;
        }
        match &self.chanmodes {
            Some([a, b, c, _]) => a.contains(mode) || b.contains(mode) || (adding && c.contains(mode)),
            None => matches!(mode, 'b' | 'e' | 'I' | 'k') || (mode == 'l' && adding),
        }
    }

    /// Apply the tokens of one 005 line. Malformed or oversized values are ignored.
    fn apply_tokens<'a>(&mut self, tokens: impl Iterator<Item = &'a String>) {
        for token in tokens {
            let Some((key, value)) = token.split_once('=') else { continue };
            if value.chars().count() > MAX_ISUPPORT_VALUE {
                continue;
            }
            if key.eq_ignore_ascii_case("PREFIX") {
                if let Some(pairs) = parse_prefix_token(value) {
                    self.prefix = Some(pairs);
                }
            } else if key.eq_ignore_ascii_case("CHANMODES") {
                if let Some(groups) = parse_chanmodes_token(value) {
                    self.chanmodes = Some(groups);
                }
            } else if key.eq_ignore_ascii_case("CHANTYPES") {
                if !value.is_empty() && value.chars().all(|c| c.is_ascii_punctuation() && c != ',') {
                    self.chantypes = Some(value.to_string());
                }
            } else if key.eq_ignore_ascii_case("CHATHISTORY") {
                if let Ok(n) = value.parse::<usize>() {
                    self.chathistory_max = Some(n);
                }
            } else if key.eq_ignore_ascii_case("MSGREFTYPES") {
                self.msgreftypes = value
                    .split(',')
                    .map(|s| s.trim().to_ascii_lowercase())
                    .filter(|s| !s.is_empty())
                    .collect();
            } else if key.eq_ignore_ascii_case("ICON") {
                if value.starts_with("https://") && value.len() <= 350 {
                    self.icon = Some(value.to_string());
                }
            }
        }
    }
}

/// "(ov)@+" -> [('o','@'), ('v','+')]. Modes must be ASCII letters, symbols ASCII punctuation.
fn parse_prefix_token(value: &str) -> Option<Vec<(char, char)>> {
    let (modes, symbols) = value.strip_prefix('(')?.split_once(')')?;
    let modes: Vec<char> = modes.chars().collect();
    let symbols: Vec<char> = symbols.chars().collect();
    if modes.is_empty() || modes.len() != symbols.len() {
        return None;
    }
    let valid = modes.iter().all(char::is_ascii_alphabetic)
        && symbols.iter().all(|c| c.is_ascii_punctuation() && !matches!(c, ',' | ':' | '(' | ')' | '#'));
    let unique = |items: &[char]| items.iter().enumerate().all(|(i, c)| !items[..i].contains(c));
    if !valid || !unique(&modes) || !unique(&symbols) {
        return None;
    }
    Some(modes.into_iter().zip(symbols).collect())
}

/// "beI,k,l,imnpst" -> four groups of ASCII letters.
fn parse_chanmodes_token(value: &str) -> Option<[String; 4]> {
    let groups: Vec<&str> = value.split(',').collect();
    if groups.len() != 4 || !groups.iter().all(|g| g.chars().all(|c| c.is_ascii_alphabetic())) {
        return None;
    }
    Some([groups[0].to_string(), groups[1].to_string(), groups[2].to_string(), groups[3].to_string()])
}

impl AppState {
    pub fn mark_dirty(&mut self) {
        self.events_counter = self.events_counter.wrapping_add(1);
    }

    /// Append local output to an existing buffer without creating IRC events.
    pub fn push_local_message(&mut self, network: &str, buffer: &str, text: String) -> bool {
        // Buffers are keyed by their lowercase name, as in buffer_history.
        let key = buffer.to_lowercase();
        if !self.networks.get(network).is_some_and(|net| net.buffers.contains_key(&key)) {
            return false;
        }
        self.mark_dirty();
        let Some(buf) = self.networks.get_mut(network).and_then(|net| net.buffers.get_mut(&key)) else {
            return false;
        };
        self.next_msg_id += 1;
        buf.push_message(ChatMessage {
            id: self.next_msg_id,
            sender: "*".to_string(),
            spans: Vec::new(),
            event: None,
            text,
            is_notice: true,
            is_action: false,
            is_encrypted: false,
            is_highlight: false,
            from_log: false,
            timestamp: std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64,
            ..Default::default()
        });
        true
    }

    pub fn new() -> Self {
        Self::default()
    }

    /// The key of the network's active window when it is an open window other than status;
    /// with `channels_only`, only when it is a channel. Lines an option shows "in the active
    /// window" go there.
    fn active_window(&self, network: &str, channels_only: bool) -> Option<String> {
        let net = self.networks.get(network)?;
        let key = net.active_buffer.to_lowercase();
        let buf = net.buffers.get(&key)?;
        (key != "status" && (!channels_only || buf.is_channel)).then_some(key)
    }

    /// A system line (sender `*`) in `buffer`, or in status when `buffer` is None. Status is
    /// created when missing.
    fn push_system_line(&mut self, network: &str, buffer: Option<String>, text: String) {
        let key = buffer.unwrap_or_else(|| "status".to_string());
        let net = self.ensure_network(network);
        if key == "status" {
            net.buffers.entry(key.clone()).or_insert_with(|| BufferState {
                name: "status".to_string(),
                ..Default::default()
            });
        }
        self.push_local_message(network, &key, text);
    }

    /// The channels to join again after a connect: open channel windows we did not leave, with
    /// their key when one is known.
    pub fn rejoin_channels(&self, network: &str) -> Vec<(String, Option<String>)> {
        let Some(net) = self.networks.get(network) else {
            return Vec::new();
        };
        net.buffers
            .values()
            .filter(|b| b.is_channel && !b.left && !b.parted)
            .map(|b| (b.name.clone(), b.channel_key.clone()))
            .collect()
    }

    /// State for the UI sync: like `clone`, but each buffer keeps only its newest
    /// `MAX_UI_MESSAGES` messages, so older ones are never copied or serialised.
    pub fn ui_snapshot(&self) -> AppState {
        let networks = self
            .networks
            .iter()
            .map(|(key, net)| {
                let buffers = net.buffers.iter().map(|(k, b)| (k.clone(), b.ui_copy())).collect();
                let copy = NetworkState {
                    id: net.id.clone(),
                    server: net.server.clone(),
                    nick: net.nick.clone(),
                    connected: net.connected,
                    active_buffer: net.active_buffer.clone(),
                    buffers,
                    label: net.label.clone(),
                    server_network: net.server_network.clone(),
                    order: net.order,
                    enabled: net.enabled,
                    caps: net.caps.clone(),
                    monitor_online: net.monitor_online.clone(),
                    metadata: net.metadata.clone(),
                    bouncer_networks: net.bouncer_networks.clone(),
                    server_icon: net.server_icon.clone(),
                    chathistory_max: net.chathistory_max,
                    msgreftypes: net.msgreftypes.clone(),
                };
                (key.clone(), copy)
            })
            .collect();
        AppState {
            irc_prefs: self.irc_prefs,
            ignore_rules: Vec::new(),
            networks,
            active_network: self.active_network.clone(),
            network_prefix: self.network_prefix.clone(),
            next_msg_id: self.next_msg_id,
            isupport: BTreeMap::new(), // not serialised
            list_seen: BTreeMap::new(),
            sent_to_ui: BTreeMap::new(),
            sent_lists: BTreeMap::new(),
            revision: self.revision,
            digest: 0,
            events_counter: self.events_counter,
            last_digest_counter: self.last_digest_counter,
            no_focus_new_query: self.no_focus_new_query,
            window_unfocused: self.window_unfocused,
        }
    }

    /// Like `ui_snapshot`, but each buffer carries only the messages the UI has not been sent yet,
    /// marked by `messages_mode`. `full` (or a buffer the UI has never seen) sends the newest
    /// `UI_TAIL_MESSAGES`. Only the one UI may call this: it records what was sent.
    pub fn ui_snapshot_delta(&mut self, full: bool) -> AppState {
        self.refresh_revision();
        self.build_snapshot(full)
    }

    /// Moves `revision` when the UI-visible state changed. Done once per sync.
    fn refresh_revision(&mut self) {
        let digest = self.ui_digest();
        self.last_digest_counter = self.events_counter;
        if digest != self.digest {
            self.digest = digest;
            self.revision += 1;
        }
    }

    /// The snapshot itself, without looking at the revision again.
    fn build_snapshot(&mut self, full: bool) -> AppState {
        self.prune_sent_to_ui();
        let mut updates: Vec<((String, String), Option<u64>, Option<u64>)> = Vec::new();
        let mut networks = BTreeMap::new();
        for (key, net) in &mut self.networks {
            let mut buffers = BTreeMap::new();
            for (name, buffer) in &mut net.buffers {
                let slot = (key.clone(), name.clone());
                let newest = buffer.messages.back().map(|m| m.id);
                let seen = if full { None } else { self.sent_to_ui.get(&slot).copied() };
                let (mode, messages) = match (seen, newest) {
                    (_, None) => ("full", Vec::new()),
                    (Some(seen_id), Some(newest_id)) if seen_id == newest_id => ("same", Vec::new()),
                    (Some(seen_id), Some(_)) => match buffer.messages.iter().rposition(|m| m.id == seen_id) {
                        Some(pos) => {
                            let start = (pos + 1).max(buffer.messages.len().saturating_sub(UI_TAIL_MESSAGES));
                            ("append", buffer.messages.range(start..).cloned().collect())
                        }
                        None => ("full", buffer.messages.range(buffer.messages.len().saturating_sub(UI_TAIL_MESSAGES)..).cloned().collect()),
                    },
                    (None, Some(_)) => ("full", buffer.messages.range(buffer.messages.len().saturating_sub(UI_TAIL_MESSAGES)..).cloned().collect()),
                };
                // A window's lists go to the UI whenever they change, shown or not, so a window the user
                // opens never shows stale ones. Each sync compares against the hash last sent.
                let lists = buffer.lists_hash();
                let with_lists = full || self.sent_lists.get(&slot) != Some(&lists);
                updates.push((slot, newest, if with_lists { Some(lists) } else { None }));
                let mut copy = buffer.ui_copy_with(messages, mode, with_lists);
                if !buffer.changed_ids.is_empty() {
                    if mode != "full" {
                        copy.message_updates = buffer.messages.iter()
                            .filter(|m| buffer.changed_ids.contains(&m.id)).cloned().collect();
                    }
                    buffer.changed_ids.clear();
                }
                buffers.insert(name.clone(), copy);
            }
            networks.insert(
                key.clone(),
                NetworkState {
                    id: net.id.clone(),
                    server: net.server.clone(),
                    nick: net.nick.clone(),
                    connected: net.connected,
                    active_buffer: net.active_buffer.clone(),
                    buffers,
                    label: net.label.clone(),
                    server_network: net.server_network.clone(),
                    order: net.order,
                    enabled: net.enabled,
                    caps: net.caps.clone(),
                    monitor_online: net.monitor_online.clone(),
                    metadata: net.metadata.clone(),
                    bouncer_networks: net.bouncer_networks.clone(),
                    server_icon: net.server_icon.clone(),
                    chathistory_max: net.chathistory_max,
                    msgreftypes: net.msgreftypes.clone(),
                },
            );
        }
        for (slot, newest, lists) in updates {
            // Recorded only when sent, so a window that was not shown still differs when it is shown.
            if let Some(lists) = lists {
                self.sent_lists.insert(slot.clone(), lists);
            }
            match newest {
                Some(id) => {
                    self.sent_to_ui.insert(slot, id);
                }
                None => {
                    self.sent_to_ui.remove(&slot);
                }
            }
        }
        AppState {
            irc_prefs: self.irc_prefs,
            ignore_rules: Vec::new(),
            networks,
            active_network: self.active_network.clone(),
            network_prefix: self.network_prefix.clone(),
            next_msg_id: self.next_msg_id,
            isupport: BTreeMap::new(),
            list_seen: BTreeMap::new(),
            sent_to_ui: BTreeMap::new(),
            sent_lists: BTreeMap::new(),
            revision: self.revision,
            digest: 0,
            events_counter: self.events_counter,
            last_digest_counter: self.last_digest_counter,
            no_focus_new_query: self.no_focus_new_query,
            window_unfocused: self.window_unfocused,
        }
    }

    /// The newest `limit` messages of one buffer (at most `MAX_BUFFER_MESSAGES`), oldest first.
    /// Used when a buffer is opened, so the UI can show its full scrollback.
    pub fn buffer_history(&self, network: &str, buffer: &str, limit: usize) -> Vec<ChatMessage> {
        let Some(net) = self.networks.get(network) else { return Vec::new() };
        let Some(buf) = net.buffers.get(&buffer.to_lowercase()) else { return Vec::new() };
        let keep = limit.min(MAX_BUFFER_MESSAGES);
        buf.messages.range(buf.messages.len().saturating_sub(keep)..).cloned().collect()
    }

    /// For a window whose log lines are not read back yet: whether it is a channel, and the Unix
    /// second before which the logged lines are older than what `messages` holds. None for the status
    /// window, an unknown window, or one that already loaded them.
    pub fn log_reload_target(&self, network: &str, buffer: &str) -> Option<(bool, u64)> {
        let key = buffer.to_lowercase();
        let buf = self.networks.get(network)?.buffers.get(&key)?;
        if buf.log_loaded || key == "status" {
            return None;
        }
        let now_secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        // Lines of this run are already in `messages`, so only older lines are read. The oldest message
        // sets the cut; lines of its own second are not read. The current second is the cut for an empty window.
        let oldest_secs = buf
            .messages
            .iter()
            .map(|m| m.timestamp)
            .filter(|ms| *ms > 0)
            .min()
            .map_or(u64::MAX, |ms| ms / 1000);
        Some((buf.is_channel, oldest_secs.min(now_secs)))
    }

    /// Puts log lines (oldest first) in front of a window's messages and marks the window as loaded.
    /// The lines get new ids, so the ids of the messages after them stay as they were, and they do not
    /// count as unread or highlights. False when the window is missing or already loaded.
    pub fn insert_log_reload(&mut self, network: &str, buffer: &str, mut lines: Vec<ChatMessage>) -> bool {
        let key = buffer.to_lowercase();
        let open = self
            .networks
            .get(network)
            .and_then(|net| net.buffers.get(&key))
            .is_some_and(|buf| !buf.log_loaded);
        if !open {
            return false;
        }
        for line in &mut lines {
            self.next_msg_id += 1;
            line.id = self.next_msg_id;
        }
        self.mark_dirty();
        let Some(buf) = self.networks.get_mut(network).and_then(|net| net.buffers.get_mut(&key)) else {
            return false;
        };
        buf.log_loaded = true;
        lines.extend(buf.messages.drain(..));
        let excess = lines.len().saturating_sub(MAX_BUFFER_MESSAGES);
        lines.drain(..excess);
        buf.messages = lines.into();
        true
    }

    /// `/clear`: drops one buffer's scrollback, so `buffer_history` and the UI sync no longer hold
    /// those lines, and with them the unread and highlight counts of the window. Returns false when
    /// the buffer does not exist.
    pub fn clear_buffer_messages(&mut self, network: &str, buffer: &str) -> bool {
        let key = buffer.to_lowercase();
        if !self.networks.get(network).is_some_and(|net| net.buffers.contains_key(&key)) {
            return false;
        }
        self.mark_dirty();
        let Some(buf) = self.networks.get_mut(network).and_then(|net| net.buffers.get_mut(&key)) else {
            return false;
        };
        buf.messages.clear();
        buf.changed_ids.clear();
        buf.unread_count = 0;
        buf.highlight_count = 0;
        true
    }

    /// The snapshot for the UI, or `None` when nothing has changed since the revision the UI last
    /// applied (`seen`). A `full` request is always answered. An unchanged state builds and
    /// serialises no copy, which is where the cost of a sync was.
    pub fn ui_snapshot_if_changed(&mut self, full: bool, seen: Option<u64>) -> Option<AppState> {
        if !full && seen == Some(self.revision) && self.events_counter == self.last_digest_counter {
            return None;
        }
        self.refresh_revision();
        if !full && seen == Some(self.revision) {
            return None;
        }
        Some(self.build_snapshot(full))
    }

    /// Hash of everything a UI snapshot carries: network and buffer fields, message ids and the list
    /// hashes. The same digest means the UI has nothing new, so it moves no revision.
    fn ui_digest(&self) -> u64 {
        let mut h = DefaultHasher::new();
        self.active_network.hash(&mut h);
        self.network_prefix.hash(&mut h);
        for (key, net) in &self.networks {
            key.hash(&mut h);
            net.id.hash(&mut h);
            net.label.hash(&mut h);
            net.order.hash(&mut h);
            net.enabled.hash(&mut h);
            net.server.hash(&mut h);
            net.nick.hash(&mut h);
            net.server_network.hash(&mut h);
            net.connected.hash(&mut h);
            net.active_buffer.hash(&mut h);
            net.caps.hash(&mut h);
            net.metadata.hash(&mut h);
            net.bouncer_networks.hash(&mut h);
            net.server_icon.hash(&mut h);
            net.monitor_online.hash(&mut h);
            for (name, buffer) in &net.buffers {
                name.hash(&mut h);
                buffer.is_channel.hash(&mut h);
                buffer.left.hash(&mut h);
                buffer.topic.hash(&mut h);
                buffer.topic_set_by.hash(&mut h);
                buffer.channel_flags.hash(&mut h);
                buffer.channel_key.hash(&mut h);
                buffer.channel_limit.hash(&mut h);
                buffer.unread_count.hash(&mut h);
                buffer.highlight_count.hash(&mut h);
                buffer.last_read_ts.hash(&mut h);
                buffer.history_exhausted.hash(&mut h);
                // With the expiry times: a renewed one keeps the UI from hiding the nick too early.
                buffer.typing.hash(&mut h);
                buffer.edit_revision.hash(&mut h);
                buffer.messages.len().hash(&mut h);
                buffer.messages.back().map(|m| m.id).hash(&mut h);
                // Every window's lists reach the UI when they change, so they move the revision too.
                buffer.lists_hash().hash(&mut h);
            }
        }
        h.finish()
    }

    /// Forgets what was sent to the UI for buffers that no longer exist. Closing a query or a
    /// buffer drops it from `networks`, and this keeps `sent_to_ui` and `sent_lists` in step.
    fn prune_sent_to_ui(&mut self) {
        let networks = &self.networks;
        let live = |slot: &(String, String)| {
            networks.get(&slot.0).is_some_and(|n| n.buffers.contains_key(&slot.1))
        };
        self.sent_to_ui.retain(|slot, _| live(slot));
        self.sent_lists.retain(|slot, _| live(slot));
    }

    /// Forget a network and everything kept for it. If it was the active one, another network
    /// (or none) becomes active. Returns whether the network existed.
    pub fn remove_network(&mut self, network: &str) -> bool {
        let existed = self.networks.contains_key(network);
        if !existed {
            return false;
        }
        self.mark_dirty();
        self.isupport.remove(network);
        self.network_prefix.remove(network);
        self.sent_to_ui.retain(|(net, _), _| net != network);
        self.sent_lists.retain(|(net, _), _| net != network);
        self.list_seen.retain(|(net, _, _), _| net != network);
        self.networks.remove(network);
        if self.active_network.as_deref() == Some(network) {
            self.active_network = self.networks.keys().next().cloned();
        }
        true
    }

    fn isupport_for(&self, network: &str) -> Isupport {
        self.isupport.get(network).cloned().unwrap_or_default()
    }

    /// Copy the effective PREFIX pairs (server value or fallback) into the serialized field.
    fn sync_prefix(&mut self, network: &str) {
        let pairs = self.isupport_for(network).pairs().to_vec();
        self.network_prefix.insert(network.to_string(), pairs);
    }

    fn ensure_network<'a>(&'a mut self, network: &str) -> &'a mut NetworkState {
        let net = self.networks.entry(network.to_string()).or_insert_with(|| {
            let mut buffers = BTreeMap::new();
            buffers.insert("status".to_string(), BufferState {
                name: "status".to_string(),
                is_channel: false,
                topic: Some("Network status".to_string()),
                ..Default::default()
            });
            NetworkState {
                id: network.to_string(),
                server: String::new(),
                nick: "FerricUser".to_string(),
                connected: false,
                active_buffer: "status".to_string(),
                buffers,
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
            }
        });
        net.heal_active_buffer();
        net
    }

    /// Controls whether an incoming message that opens a new query switches into it.
    pub fn set_focus_new_query(&mut self, value: bool) {
        self.no_focus_new_query = !value;
    }

    /// Replaces the ignore rules. Lines already here keep their counts.
    pub fn set_ignore_rules(&mut self, rules: Vec<IgnoreRule>) {
        self.ignore_rules = rules
            .into_iter()
            .filter(|r| r.mask.len() <= MAX_IGNORE_MASK)
            .take(MAX_IGNORE_RULES)
            .map(|r| {
                let network = r.network.filter(|n| !n.is_empty() && n != "*").map(|n| n.to_lowercase());
                (r.mask.to_lowercase().chars().collect(), network)
            })
            .collect();
    }

    /// Whether an ignore rule matches the sender's nick or `nick!*@host`, the same test as
    /// `isUserIgnored` in the UI, which hides the line. Our own lines are never ignored.
    fn is_ignored(&self, network: &str, sender: &str, host: Option<&str>) -> bool {
        if self.ignore_rules.is_empty() || sender.is_empty() {
            return false;
        }
        if self.networks.get(network).is_some_and(|n| n.nick.eq_ignore_ascii_case(sender)) {
            return false;
        }
        let network = network.to_lowercase();
        let nick: Vec<char> = sender.to_lowercase().chars().collect();
        let host = host.filter(|h| !h.is_empty()).unwrap_or("*").to_lowercase();
        let full: Vec<char> = nick.iter().copied().chain("!*@".chars()).chain(host.chars()).collect();
        self.ignore_rules.iter().any(|(mask, only)| {
            only.as_ref().is_none_or(|n| *n == network) && (mask_matches(mask, &nick) || mask_matches(mask, &full))
        })
    }

    /// Tracks whether the main window is focused and visible.
    pub fn set_window_focused(&mut self, focused: bool) {
        self.window_unfocused = !focused;
    }

    /// Repairs stale `active_buffer` values in loaded state: every network whose
    /// active buffer no longer exists falls back to `status`.
    pub fn heal_active_buffers(&mut self) {
        for net in self.networks.values_mut() {
            net.heal_active_buffer();
        }
    }

    pub fn handle_event(&mut self, event: &IrcEvent) {
        // Avatar notifications are transient UI state, not part of every chat snapshot.
        if matches!(event, IrcEvent::Avatar { .. }) { return; }
        self.mark_dirty();
        match event {
            IrcEvent::Raw { network, raw } => {
                // RPL_WELCOME: the first parameter is the nick the server gave us.
                if raw.contains(" 001 ") {
                    if let Some(msg) = IrcMessage::parse(raw) {
                        if msg.command == "001" && matches!(&msg.prefix, Some(p) if p.user.is_none()) {
                            if let Some(nick) = msg.params.first().filter(|n| !n.is_empty() && *n != "*") {
                                self.ensure_network(network).nick = nick.clone();
                            }
                        }
                    }
                }
                // RPL_ISUPPORT: only from a server source (no user part), never from a user.
                if raw.contains(" 005 ") {
                    if let Some(msg) = IrcMessage::parse(raw) {
                        if msg.command == "005" && matches!(&msg.prefix, Some(p) if p.user.is_none()) {
                            let isupport = self.isupport.entry(network.clone()).or_default();
                            isupport.apply_tokens(msg.params.iter().skip(1).filter(|t| !t.contains(' ')));
                            let icon = isupport.icon.clone();
                            let ch_max = isupport.chathistory_max.unwrap_or(50);
                            let refs = isupport.msgreftypes.clone();
                            self.sync_prefix(network);
                            let net = self.ensure_network(network);
                            if let Some(url) = icon {
                                net.server_icon = Some(url);
                            }
                            if ch_max > 0 {
                                net.chathistory_max = ch_max;
                            }
                            if !refs.is_empty() {
                                net.msgreftypes = refs;
                            }
                            // The server's own name for the network, shown like the classic client does.
                            let server_network = msg.params.iter().skip(1).find_map(|param| {
                                let (key, value) = param.split_once('=')?;
                                (key.eq_ignore_ascii_case("NETWORK") && !value.is_empty() && value.chars().count() <= MAX_ISUPPORT_VALUE)
                                    .then(|| value.to_string())
                            });
                            if let Some(name) = server_network {
                                self.ensure_network(network).server_network = name;
                            }
                        }
                    }
                }
            }
            IrcEvent::Connected { network, server } => {
                // New registration: forget what the previous connection announced.
                self.isupport.remove(network);
                self.sync_prefix(network);
                let next_id = {
                    self.next_msg_id += 1;
                    self.next_msg_id
                };
                let net = self.ensure_network(network);
                net.connected = true;
                net.server = server.clone();

                let status_buf = net.buffers.entry("status".to_string()).or_insert_with(|| BufferState {
                    name: "status".to_string(),
                    is_channel: false,
                    topic: Some(format!("Connected to {}", server)),
                    ..Default::default()
                });
                status_buf.push_message(ChatMessage {
                    id: next_id,
                    sender: "*".to_string(),
                    text: format!("*** Connected to {} ({})", network, server),
                    spans: Vec::new(),
                    event: Some(MessageEvent::new("connected", &[("network", &network[..]), ("server", &server[..])])),
                    is_notice: true,
                    is_action: false,
                    is_encrypted: false,
                    is_highlight: false,
                    from_log: false,
                    timestamp: now_millis(),
                    ..Default::default()
                });
            }
            IrcEvent::Disconnected { network, reason } => {
                self.list_seen.retain(|(net, _, _), _| net != network);
                let next_id = {
                    self.next_msg_id += 1;
                    self.next_msg_id
                };
                let prefs = self.irc_prefs;
                let net = self.ensure_network(network);
                net.connected = false;
                net.caps.clear();
                net.monitor_online.clear();
                // The user lists are stale now; NAMES after the next connect rebuilds them.
                // Without this, nicks that left while offline would stay for good.
                for buf in net.buffers.values_mut() {
                    buf.users.clear();
                    buf.typing.clear();
                    buf.invalidate_lists_hash();
                    // The next join or switch asks the server for what was missed meanwhile.
                    buf.history_loaded = false;
                }
                // Options > IRC: without "keep open" the channel windows close, unless they are
                // kept to be rejoined on the next connect.
                if !prefs.keep_open_on_kick_quit && !prefs.rejoin_on_connect {
                    net.buffers.retain(|_, b| !b.is_channel);
                    if !net.buffers.contains_key(&net.active_buffer) {
                        net.active_buffer = "status".to_string();
                    }
                }

                if let Some(status_buf) = net.buffers.get_mut("status") {
                    status_buf.push_message(ChatMessage {
                        id: next_id,
                        sender: "*".to_string(),
                        text: format!("*** Disconnected: {}", reason),
                        spans: Vec::new(),
                        event: Some(MessageEvent::new("disconnected", &[("reason", &reason[..])])),
                        is_notice: true,
                        is_action: false,
                        is_encrypted: false,
                        is_highlight: false,
                        from_log: false,
                        timestamp: now_millis(),
                        ..Default::default()
                    });
                }
            }
            IrcEvent::Error { network, message } => {
                let next_id = {
                    self.next_msg_id += 1;
                    self.next_msg_id
                };
                let net = self.ensure_network(network);
                let status_buf = net.buffers.entry("status".to_string()).or_insert_with(|| BufferState {
                    name: "status".to_string(),
                    is_channel: false,
                    ..Default::default()
                });
                status_buf.push_message(ChatMessage {
                    id: next_id,
                    sender: "*".to_string(),
                    text: format!("*** Error: {}", message),
                    spans: Vec::new(),
                    event: Some(MessageEvent::new("error", &[("message", &message[..])])),
                    is_notice: true,
                    is_action: false,
                    is_encrypted: false,
                    is_highlight: false,
                    from_log: false,
                    timestamp: now_millis(),
                    ..Default::default()
                });
            }
            IrcEvent::Message {
                network,
                target,
                sender,
                text,
                spans: _,
                is_notice,
                is_action,
                is_encrypted,
                timestamp,
                sender_host,
                msgid,
                reply_to,
                is_bot,
                ..
            } => {
                let next_id = {
                    self.next_msg_id += 1;
                    self.next_msg_id
                };
                let chantypes = self.isupport.get(network).and_then(|i| i.chantypes.clone());
                // A message to a status prefix (`@#chan`) belongs to the channel, not to a query named `@#chan`.
                let stripped = strip_status_prefix(target, chantypes.as_deref()).to_string();
                let target = &stripped;
                // Ensure the network exists so the default nick is present for routing.
                if !self.networks.contains_key(network) {
                    self.ensure_network(network);
                }
                let nick_snapshot = self.networks.get(network).map(|n| n.nick.clone());
                let nick_for_key = nick_snapshot.as_deref().unwrap_or("");

                let is_channel = is_channel_name_with(target, chantypes.as_deref());
                let private_to_us = !is_channel && !sender.is_empty() && !nick_for_key.is_empty() && target.eq_ignore_ascii_case(nick_for_key);
                // A CTCP request or reply to us is a status line, not a query.
                let ctcp = if private_to_us { ctcp_line(text, *is_notice) } else { None };
                let (mut buf_key, display_name) = if is_channel {
                    (target.to_lowercase(), target.clone())
                } else if target == "*" || target.eq_ignore_ascii_case("status") || target.eq_ignore_ascii_case("auth") || sender.is_empty() {
                    ("status".to_string(), "status".to_string())
                } else if ctcp.is_some() {
                    ("status".to_string(), "status".to_string())
                } else if *is_notice && target.eq_ignore_ascii_case(nick_for_key) {
                    // A private notice (service or server) belongs to status, not to a query.
                    ("status".to_string(), "status".to_string())
                } else if !nick_for_key.is_empty() && target.eq_ignore_ascii_case(nick_for_key) {
                    // Incoming private message from sender to us
                    (sender.to_lowercase(), sender.clone())
                } else {
                    // Outgoing message to target
                    (target.to_lowercase(), target.clone())
                };

                // A server can name channels the user never joined; past the cap they are not kept.
                if is_channel {
                    let capped = self
                        .networks
                        .get(network)
                        .map(|n| !n.has_room_for_channel(&buf_key))
                        .unwrap_or(false);
                    if capped {
                        self.push_local_message(
                            network,
                            "status",
                            format!("Not tracking {target}: this network already has {MAX_CHANNEL_BUFFERS} channels open"),
                        );
                        return;
                    }
                }
                let focus_new_query = !self.no_focus_new_query && !self.window_unfocused;
                // Options > IRC "show in active": CTCP and private notices go to the active window
                // instead of status; a new query goes to the active channel instead of opening.
                let prefs = self.irc_prefs;
                let to_active = if ctcp.is_some() {
                    prefs.show_active_ctcp
                } else {
                    *is_notice && private_to_us && prefs.show_active_notice
                };
                let mut query_in_active = false;
                if to_active {
                    if let Some(active) = self.active_window(network, false) {
                        buf_key = active;
                    }
                } else if private_to_us && !*is_notice && prefs.show_active_query {
                    let open = self.networks.get(network).is_some_and(|n| n.buffers.contains_key(&buf_key));
                    if let Some(active) = self.active_window(network, true).filter(|_| !open) {
                        buf_key = active;
                        query_in_active = true;
                    }
                }
                let network_shown = self.active_network.as_deref().is_none_or(|n| n == network);
                let ignored = self.is_ignored(network, sender, sender_host.as_deref());
                let net = self.ensure_network(network);
                // Our own lines never highlight, and a nick only highlights as a whole word.
                let is_highlight = !sender.eq_ignore_ascii_case(&net.nick) && mentions_nick(text, &net.nick);
                let is_incoming_query = !is_channel && buf_key != "status" && !sender.eq_ignore_ascii_case(&net.nick);
                if !is_channel && buf_key != "status" {
                    net.make_room_for_query(&buf_key);
                }
                let is_new_query = is_incoming_query && !net.buffers.contains_key(&buf_key);

                let buffer = net.buffers.entry(buf_key.clone()).or_insert_with(|| BufferState {
                    name: display_name.clone(),
                    is_channel,
                    topic: if is_channel { None } else { Some(format!("Private conversation with {}", display_name)) },
                    ..Default::default()
                });

                buffer.typing.retain(|k, _| !k.eq_ignore_ascii_case(sender));
                buffer.push_message(ChatMessage {
                    id: next_id,
                    sender: sender.clone(),
                    text: ctcp.unwrap_or_else(|| text.clone()),
                    spans: Vec::new(),
                    // A private message shown in a channel is marked, so it does not read as said there.
                    event: query_in_active.then(|| MessageEvent::new("query", &[("nick", &sender[..])])),
                    is_notice: *is_notice,
                    is_action: *is_action,
                    is_encrypted: *is_encrypted,
                    is_highlight,
                    timestamp: *timestamp,
                    from_log: false,
                    msgid: msgid.clone(),
                    reply_to: reply_to.clone(),
                    is_bot: *is_bot,
                    ignored,
                    ..Default::default()
                });

                let switch_to_query = is_new_query && focus_new_query && !ignored;
                if switch_to_query {
                    net.active_buffer = buf_key.clone();
                }

                // A network keeps its last window while another one is on screen: that window is unread
                // then. Status lines of such a network stay uncounted as before.
                let on_screen = net.active_buffer == buf_key && (switch_to_query || network_shown || buf_key == "status");
                if !on_screen && !ignored {
                    buffer.unread_count += 1;
                    if is_highlight {
                        buffer.highlight_count += 1;
                    }
                }

                if let Some(host) = sender_host {
                    if !sender.is_empty() && sender != "*" {
                        let key = sender.to_lowercase();
                        for buf in net.buffers.values_mut() {
                            if let Some(user) = buf.users.get_mut(&key) {
                                if user.host.as_deref() != Some(host.as_str()) {
                                    user.host = Some(host.clone());
                                    buf.invalidate_lists_hash();
                                }
                            }
                        }
                    }
                }
                if switch_to_query {
                    self.active_network = Some(network.clone());
                }
            }
            IrcEvent::Join { network, channel, nick, host, address } => {
                let chan_key = channel.to_lowercase();
                if !self.networks.get(network).map_or(true, |n| n.has_room_for_channel(&chan_key)) {
                    let text = format!(
                        "Not tracking {channel}: this network already has {MAX_CHANNEL_BUFFERS} channels open"
                    );
                    self.push_local_message(network, "status", text);
                    return;
                }
                let next_id = {
                    self.next_msg_id += 1;
                    self.next_msg_id
                };
                let isupport = self.isupport_for(network);
                let net = self.ensure_network(network);
                let buffer = net.buffers.entry(chan_key.clone()).or_insert_with(|| BufferState {
                    name: channel.clone(),
                    is_channel: true,
                    ..Default::default()
                });

                let (prefix, pure_nick) = parse_user_prefix(&isupport, nick);
                let user_key = pure_nick.to_lowercase();
                let host = host.clone().or_else(|| buffer.users.get(&user_key).and_then(|u| u.host.clone()));
                let prev = buffer.users.get(&user_key).cloned();
                buffer.users.insert(
                    user_key,
                    ChannelUser {
                        nick: pure_nick.clone(),
                        prefix,
                        prefix_modes: prefix.and_then(|s| mode_for_prefix(&isupport, s)).into_iter().collect(),
                        host: host.clone(),
                        account: prev.as_ref().and_then(|u| u.account.clone()),
                        away: prev.as_ref().and_then(|u| u.away.clone()),
                        realname: prev.as_ref().and_then(|u| u.realname.clone()),
                        is_oper: prev.is_some_and(|u| u.is_oper),
                    },
                );
                buffer.invalidate_lists_hash();
                if pure_nick.eq_ignore_ascii_case(&net.nick) {
                    // We are in the channel again, so it goes back into the channel list.
                    buffer.left = false;
                    buffer.parted = false;
                }

                // If user is self and currently on status, switch active buffer to channel
                if pure_nick.eq_ignore_ascii_case(&net.nick) && net.active_buffer == "status" {
                    net.active_buffer = chan_key;
                }

                let join_addr = address.as_deref().or(host.as_deref()).map(str::to_string);
                let text = match join_addr.as_deref() {
                    Some(addr) => format!("{pure_nick} ({addr}) has joined {channel}"),
                    None => format!("{pure_nick} has joined {channel}"),
                };
                let mut event_args: Vec<(&str, &str)> = vec![("nick", &pure_nick[..]), ("channel", &channel[..])];
                if let Some(addr) = join_addr.as_deref() {
                    event_args.push(("address", addr));
                }
                buffer.push_message(ChatMessage {
                    id: next_id,
                    sender: "*".to_string(),
                    text,
                    spans: Vec::new(),
                    event: Some(MessageEvent::new("join", &event_args)),
                    is_notice: true,
                    is_action: false,
                    is_encrypted: false,
                    is_highlight: false,
                    from_log: false,
                    timestamp: now_millis(),
                    ..Default::default()
                });
            }
            IrcEvent::Part { network, channel, nick, message, address } => {
                let next_id = {
                    self.next_msg_id += 1;
                    self.next_msg_id
                };
                let isupport = self.isupport_for(network);
                let net = self.ensure_network(network);
                let chan_key = channel.to_lowercase();
                if let Some(buffer) = net.buffers.get_mut(&chan_key) {
                    let (_, pure_nick) = parse_user_prefix(&isupport, nick);
                    if pure_nick.eq_ignore_ascii_case(&net.nick) {
                        // We left: nobody in the channel is known any more.
                        buffer.users.clear();
                        buffer.parted = true;
                    } else {
                        buffer.users.remove(&pure_nick.to_lowercase());
                    }
                    buffer.invalidate_lists_hash();

                    let reason = message.as_ref().map(|m| format!(" ({})", m)).unwrap_or_default();
                    let addr = address.as_deref().filter(|a| !a.is_empty());
                    let text = match addr {
                        Some(addr) => format!("{pure_nick} ({addr}) has left {channel}{reason}"),
                        None => format!("{pure_nick} has left {channel}{reason}"),
                    };
                    let mut event_args: Vec<(&str, &str)> = vec![
                        ("nick", &pure_nick[..]),
                        ("channel", &channel[..]),
                        ("reason", message.as_deref().unwrap_or("")),
                    ];
                    if let Some(addr) = addr {
                        event_args.push(("address", addr));
                    }
                    buffer.push_message(ChatMessage {
                        id: next_id,
                        sender: "*".to_string(),
                        text,
                        spans: Vec::new(),
                        event: Some(MessageEvent::new("part", &event_args)),
                        is_notice: true,
                        is_action: false,
                        is_encrypted: false,
                        is_highlight: false,
                        from_log: false,
                        timestamp: now_millis(),
                        ..Default::default()
                    });
                }
            }
            IrcEvent::Invite { network, channel, by } => {
                let to = if self.irc_prefs.show_active_invite { self.active_window(network, false) } else { None };
                self.push_system_line(network, to, format!("{by} invites you to join {channel}"));
            }
            IrcEvent::Whois { network, nick, text, away_reply } => {
                // Away answer: into the open query of that nick. Other WHOIS lines: the active window.
                let prefs = self.irc_prefs;
                let to = if *away_reply {
                    let key = nick.to_lowercase();
                    let open = self.networks.get(network).is_some_and(|n| n.buffers.contains_key(&key));
                    (prefs.show_active_away && open).then_some(key)
                } else if prefs.show_active_whois {
                    self.active_window(network, false)
                } else {
                    None
                };
                self.push_system_line(network, to, text.clone());
            }
            IrcEvent::JoinRefused { network, channel } => {
                // Only a buffer we already have is marked; the server's reply does not open one.
                let key = channel.to_lowercase();
                let next_id = {
                    self.next_msg_id += 1;
                    self.next_msg_id
                };
                if let Some(buffer) = self.networks.get_mut(network).and_then(|net| net.buffers.get_mut(&key)) {
                    buffer.left = true;
                    buffer.users.clear();
                    buffer.invalidate_lists_hash();
                    buffer.push_message(ChatMessage {
                        id: next_id,
                        sender: "*".to_string(),
                        text: format!("Not in {channel} any more (invite only, +i). It is hidden from the channel list; the log stays open."),
                        spans: Vec::new(),
                        event: None,
                        is_notice: true,
                        is_action: false,
                        is_encrypted: false,
                        is_highlight: false,
                        from_log: false,
                        timestamp: now_millis(),
                        ..Default::default()
                    });
                }
            }
            IrcEvent::Kick { network, channel, nick, by, reason } => {
                let next_id = {
                    self.next_msg_id += 1;
                    self.next_msg_id
                };
                let prefs = self.irc_prefs;
                let net = self.ensure_network(network);
                let reason_raw = reason.clone();
                let reason = reason.as_ref().map(|r| format!(" ({})", r)).unwrap_or_default();
                let key = channel.to_lowercase();
                let kicked_us = nick.eq_ignore_ascii_case(&net.nick);
                let mut closed = false;
                if let Some(buffer) = net.buffers.get_mut(&key) {
                    let reason_plain = reason_raw.as_deref().unwrap_or("");
                    let (text, event) = if kicked_us {
                        // We were removed, so nobody in the channel is known any more.
                        buffer.users.clear();
                        buffer.parted = true;
                        (
                            format!("You were kicked from {} by {}{}", channel, by, reason),
                            MessageEvent::new("kick_self", &[("channel", &channel[..]), ("by", &by[..]), ("reason", reason_plain)]),
                        )
                    } else {
                        buffer.users.remove(&nick.to_lowercase());
                        (
                            format!("{} was kicked from {} by {}{}", nick, channel, by, reason),
                            MessageEvent::new("kick", &[("nick", &nick[..]), ("channel", &channel[..]), ("by", &by[..]), ("reason", reason_plain)]),
                        )
                    };
                    buffer.invalidate_lists_hash();
                    buffer.push_message(ChatMessage {
                        id: next_id,
                        sender: "*".to_string(),
                        text,
                        spans: Vec::new(),
                        event: Some(event),
                        is_notice: true,
                        is_action: false,
                        is_encrypted: false,
                        is_highlight: false,
                        from_log: false,
                        timestamp: now_millis(),
                        ..Default::default()
                    });
                    // Options > IRC: without "keep open" (and no rejoin), the window closes.
                    if kicked_us && !prefs.keep_open_on_kick_quit && !prefs.rejoin_when_kicked {
                        net.buffers.remove(&key);
                        if net.active_buffer == key {
                            net.active_buffer = "status".to_string();
                        }
                        closed = true;
                    }
                }
                if closed {
                    // The reason goes to status, so it is not lost with the window.
                    let text = format!("You were kicked from {} by {}{}", channel, by, reason);
                    self.push_system_line(network, None, text);
                }
            }
            IrcEvent::Quit { network, nick, message, address } => {
                let next_id = {
                    self.next_msg_id += 1;
                    self.next_msg_id
                };
                let isupport = self.isupport_for(network);
                let net = self.ensure_network(network);
                let (_, pure_nick) = parse_user_prefix(&isupport, nick);
                let key = pure_nick.to_lowercase();
                let reason = message.as_ref().map(|m| format!(" ({})", m)).unwrap_or_default();
                let addr = address.as_deref().filter(|a| !a.is_empty());
                let text = match addr {
                    Some(addr) => format!("{pure_nick} ({addr}) has quit{reason}"),
                    None => format!("{pure_nick} has quit{reason}"),
                };
                let mut event_args: Vec<(&str, &str)> = vec![
                    ("nick", &pure_nick[..]),
                    ("reason", message.as_deref().unwrap_or("")),
                ];
                if let Some(addr) = addr {
                    event_args.push(("address", addr));
                }

                for buf in net.buffers.values_mut() {
                    if buf.users.remove(&key).is_some() {
                        buf.invalidate_lists_hash();
                        buf.push_message(ChatMessage {
                            id: next_id,
                            sender: "*".to_string(),
                            text: text.clone(),
                            spans: Vec::new(),
                            event: Some(MessageEvent::new("quit", &event_args)),
                            is_notice: true,
                            is_action: false,
                            is_encrypted: false,
                            is_highlight: false,
                            from_log: false,
                            timestamp: now_millis(),
                            ..Default::default()
                        });
                    }
                }
            }
            IrcEvent::NickChange { network, old_nick, new_nick, host, .. } => {
                let next_id = {
                    self.next_msg_id += 1;
                    self.next_msg_id
                };
                let net = self.ensure_network(network);
                if old_nick.eq_ignore_ascii_case(&net.nick) {
                    net.nick = new_nick.clone();
                }

                let old_key = old_nick.to_lowercase();
                for buf in net.buffers.values_mut() {
                    if let Some(user) = buf.users.remove(&old_key) {
                        buf.users.insert(new_nick.to_lowercase(), ChannelUser {
                            nick: new_nick.clone(),
                            prefix: user.prefix,
                            prefix_modes: user.prefix_modes,
                            host: host.clone().or(user.host),
                            account: user.account,
                            away: user.away,
                            realname: user.realname,
                            is_oper: user.is_oper,
                        });
                        buf.invalidate_lists_hash();
                        buf.push_message(ChatMessage {
                            id: next_id,
                            sender: "*".to_string(),
                            text: format!("{} is now known as {}", old_nick, new_nick),
                            spans: Vec::new(),
                            event: Some(MessageEvent::new("nick", &[("old", &old_nick[..]), ("new", &new_nick[..])])),
                            is_notice: true,
                            is_action: false,
                            is_encrypted: false,
                            is_highlight: false,
                            from_log: false,
                            timestamp: now_millis(),
                            ..Default::default()
                        });
                    }
                }
            }
            IrcEvent::Topic { network, channel, topic, set_by } => {
                let next_id = {
                    self.next_msg_id += 1;
                    self.next_msg_id
                };
                let net = self.ensure_network(network);
                let chan_key = channel.to_lowercase();
                if let Some(buffer) = net.buffers.get_mut(&chan_key) {
                    buffer.topic = Some(topic.clone());
                    buffer.topic_set_by = set_by.clone();
                    if buffer.topic_history.last().map(|c| c.topic.as_str()) != Some(topic.as_str()) {
                        buffer.topic_history.push(TopicChange {
                            by: set_by.clone().unwrap_or_default(),
                            at: now_timestamp(),
                            topic: topic.clone(),
                        });
                        let excess = buffer.topic_history.len().saturating_sub(MAX_TOPIC_HISTORY);
                        buffer.topic_history.drain(..excess);
                        buffer.invalidate_lists_hash();
                    }
                    let by_str = set_by.as_ref().map(|s| format!(" by {}", s)).unwrap_or_default();
                    let text = format!("Topic set{}: {}", by_str, topic);
                    buffer.push_message(ChatMessage {
                        id: next_id,
                        sender: "*".to_string(),
                        text: text.clone(),
                        spans: Vec::new(),
                        event: Some(MessageEvent::new("topic", &[("by", set_by.as_deref().unwrap_or("")), ("topic", &topic[..])])),
                        is_notice: true,
                        is_action: false,
                        is_encrypted: false,
                        is_highlight: false,
                        from_log: false,
                        timestamp: now_millis(),
                        ..Default::default()
                    });
                }
            }
            IrcEvent::Names { network, channel, names } => {
                let isupport = self.isupport_for(network);
                let net = self.ensure_network(network);
                let chan_key = channel.to_lowercase();
                if let Some(buffer) = net.buffers.get_mut(&chan_key) {
                    buffer.invalidate_lists_hash();
                    for name in names {
                        let (prefix_modes, raw_nick) = parse_name_prefixes(&isupport, name);
                        // userhost-in-names: `nick!user@host`. The host is kept, the nick is the part before `!`.
                        let (pure_nick, name_host) = split_name_userhost(&raw_nick);
                        let prefix = displayed_prefix(&isupport, &prefix_modes);
                        let user_key = pure_nick.to_lowercase();
                        let prev = buffer.users.get(&user_key).cloned();
                        let host = name_host.or_else(|| prev.as_ref().and_then(|u| u.host.clone()));
                        buffer.users.insert(
                            user_key,
                            ChannelUser {
                                nick: pure_nick,
                                prefix,
                                prefix_modes,
                                host: host.clone(),
                                account: prev.as_ref().and_then(|u| u.account.clone()),
                                away: prev.as_ref().and_then(|u| u.away.clone()),
                                realname: prev.as_ref().and_then(|u| u.realname.clone()),
                                is_oper: prev.is_some_and(|u| u.is_oper),
                            },
                        );
                    }
                }
            }
            IrcEvent::ChannelModes { network, channel, modes, params } => {
                let isupport = self.isupport_for(network);
                let net = self.ensure_network(network);
                if let Some(buffer) = net.buffers.get_mut(&channel.to_lowercase()) {
                    // 324 is the whole flag set, so the flags, key and limit start from empty.
                    buffer.channel_flags.clear();
                    buffer.channel_key = None;
                    buffer.channel_limit = None;
                    apply_channel_modes(buffer, &isupport, modes, params);
                }
            }
            IrcEvent::ChannelList { network, channel, list, mask, set_by, set_at } => {
                // Recorded up to the cap, like the entries, so a listing without an end line
                // cannot grow this set without limit.
                let seen = self
                    .list_seen
                    .entry((network.clone(), channel.to_lowercase(), *list))
                    .or_default();
                let mask_key = mask.to_lowercase();
                if seen.len() < MAX_CHANNEL_LIST || seen.contains(&mask_key) {
                    seen.insert(mask_key);
                }
                let net = self.ensure_network(network);
                if let Some(buffer) = net.buffers.get_mut(&channel.to_lowercase()) {
                    buffer.invalidate_lists_hash();
                    let entries = list_entries_mut(buffer, *list);
                    let full = entries.len() >= MAX_CHANNEL_LIST;
                    match entries.iter_mut().find(|b| b.mask.eq_ignore_ascii_case(mask)) {
                        Some(existing) => {
                            existing.by = set_by.clone();
                            existing.at = *set_at;
                        }
                        None if !full => entries.push(BanEntry {
                            mask: mask.clone(),
                            by: set_by.clone(),
                            at: *set_at,
                        }),
                        None => {}
                    }
                }
            }
            IrcEvent::ChannelListEnd { network, channel, list } => {
                let seen = self
                    .list_seen
                    .remove(&(network.clone(), channel.to_lowercase(), *list))
                    .unwrap_or_default();
                if let Some(buffer) = self
                    .networks
                    .get_mut(network)
                    .and_then(|net| net.buffers.get_mut(&channel.to_lowercase()))
                {
                    buffer.invalidate_lists_hash();
                    list_entries_mut(buffer, *list).retain(|b| seen.contains(&b.mask.to_lowercase()));
                }
            }
            IrcEvent::Mode { network, target, by, modes, params } => {
                let next_id = {
                    self.next_msg_id += 1;
                    self.next_msg_id
                };
                let isupport = self.isupport_for(network);
                let who = by.as_deref().unwrap_or("*");
                let full_mode = if params.is_empty() {
                    modes.clone()
                } else {
                    format!("{modes} {}", params.join(" "))
                };
                let mode_msg = ChatMessage {
                    id: next_id,
                    sender: "*".to_string(),
                    text: format!("*** {who} sets mode: {full_mode}"),
                    spans: Vec::new(),
                    event: Some(MessageEvent::new("mode", &[("by", who), ("modes", &full_mode)])),
                    is_notice: false,
                    is_action: false,
                    is_encrypted: false,
                    is_highlight: false,
                    from_log: false,
                    timestamp: now_millis(),
                    ..Default::default()
                };
                let net = self.ensure_network(network);
                if let Some(buffer) = net.buffers.get_mut(&target.to_lowercase()).filter(|b| b.is_channel) {
                    buffer.invalidate_lists_hash();

                    apply_channel_modes(buffer, &isupport, modes, params);
                    let mut adding = true;
                    let mut param_index = 0;
                    for mode in modes.chars() {
                        match mode {
                            '+' => adding = true,
                            '-' => adding = false,
                            _ => {
                                let takes_param = isupport.mode_takes_param(mode, adding);
                                let param = if takes_param {
                                    let param = params.get(param_index);
                                    param_index += 1;
                                    param
                                } else {
                                    None
                                };

                                // `mode` is a mode letter here (o, v, ...), not a symbol.
                                if let (Some(_), Some(nick)) = (isupport.symbol_for_mode(mode), param) {
                                    let prefix_mode = mode;
                                    if let Some(user) = buffer.users.get_mut(&nick.to_lowercase()) {
                                        if adding {
                                            if !user.prefix_modes.contains(&prefix_mode) {
                                                user.prefix_modes.push(prefix_mode);
                                            }
                                        } else {
                                            user.prefix_modes.retain(|existing| *existing != prefix_mode);
                                        }
                                        user.prefix = displayed_prefix(&isupport, &user.prefix_modes);
                                    }
                                }
                            }
                        }
                    }
                    buffer.push_message(mode_msg);
                } else if !is_channel_name_with(target, isupport.chantypes.as_deref()) {
                    if let Some(status) = net.buffers.get_mut("status") {
                        status.push_message(mode_msg);
                    }
                }
            }
            IrcEvent::EchoMsgId { network, target, text, msgid, timestamp } => {
                let chantypes = self.isupport.get(network).and_then(|i| i.chantypes.clone());
                let stripped = strip_status_prefix(target, chantypes.as_deref()).to_lowercase();
                if let Some(net) = self.networks.get_mut(network) {
                    let own = net.nick.clone();
                    if let Some(buffer) = net.buffers.get_mut(&stripped) {
                        if let Some(msg) = buffer
                            .messages
                            .iter_mut()
                            .rev()
                            .take(25)
                            .find(|m| m.msgid.is_none() && m.sender.eq_ignore_ascii_case(&own) && m.text == *text)
                        {
                            let new_msgid = (!msgid.is_empty()).then(|| msgid.clone());
                            if msg.msgid != new_msgid || msg.timestamp != *timestamp {
                                buffer.changed_ids.insert(msg.id);
                                buffer.edit_revision = buffer.edit_revision.wrapping_add(1);
                                if let Some(id) = new_msgid {
                                    msg.msgid = Some(id);
                                }
                                msg.timestamp = *timestamp;
                            }
                        }
                    }
                }
            }
            IrcEvent::Typing { network, target, nick, status, .. } => {
                let chantypes = self.isupport.get(network).and_then(|i| i.chantypes.clone());
                let stripped = strip_status_prefix(target, chantypes.as_deref());
                let buf_key = if is_channel_name_with(stripped, chantypes.as_deref()) {
                    stripped.to_lowercase()
                } else {
                    nick.to_lowercase()
                };
                if let Some(net) = self.networks.get_mut(network) {
                    if let Some(buffer) = net.buffers.get_mut(&buf_key) {
                        let now = now_millis();
                        buffer.typing.retain(|k, exp| *exp > now && !k.eq_ignore_ascii_case(nick));
                        if status == "active" {
                            buffer.typing.insert(nick.clone(), now + 6_000);
                        } else if status == "paused" {
                            buffer.typing.insert(nick.clone(), now + 15_000);
                        }
                    }
                }
            }
            IrcEvent::Reaction { network, target, nick, emoji, reply_to, .. } => {
                let chantypes = self.isupport.get(network).and_then(|i| i.chantypes.clone());
                let stripped = strip_status_prefix(target, chantypes.as_deref());
                let is_chan = is_channel_name_with(stripped, chantypes.as_deref());
                if let Some(net) = self.networks.get_mut(network) {
                    let buf_key = if is_chan || !stripped.eq_ignore_ascii_case(&net.nick) {
                        stripped.to_lowercase()
                    } else {
                        nick.to_lowercase()
                    };
                    if let Some(buffer) = net.buffers.get_mut(&buf_key) {
                        if let Some(msg) = buffer
                            .messages
                            .iter_mut()
                            .rev()
                            .find(|m| m.msgid.as_deref() == Some(reply_to.as_str()))
                        {
                            if msg.add_reaction(emoji, nick) {
                                buffer.changed_ids.insert(msg.id);
                                buffer.edit_revision = buffer.edit_revision.wrapping_add(1);
                            }
                        }
                    }
                }
            }
            IrcEvent::ChgHost { network, nick, host, .. } => {
                if let Some(net) = self.networks.get_mut(network) {
                    let key = nick.to_lowercase();
                    for buf in net.buffers.values_mut() {
                        if let Some(user) = buf.users.get_mut(&key) {
                            if user.host.as_deref() != Some(host.as_str()) {
                                user.host = Some(host.clone());
                                buf.invalidate_lists_hash();
                            }
                        }
                    }
                }
            }
            IrcEvent::Capabilities { network, caps } => {
                let net = self.ensure_network(network);
                net.caps = caps.clone();
            }
            IrcEvent::MonitorOnline { network, targets } => {
                let net = self.ensure_network(network);
                for nick in targets {
                    if !net.monitor_online.iter().any(|n| n.eq_ignore_ascii_case(nick)) {
                        net.monitor_online.push(nick.clone());
                    }
                }
            }
            IrcEvent::MonitorOffline { network, targets } => {
                if let Some(net) = self.networks.get_mut(network) {
                    net.monitor_online
                        .retain(|n| !targets.iter().any(|t| t.eq_ignore_ascii_case(n)));
                }
            }
            IrcEvent::Avatar { .. } | IrcEvent::StandardReply { .. } | IrcEvent::RegisterResult { .. } => {}
            IrcEvent::ReactionRemove { network, target, nick, emoji, reply_to } => {
                let chantypes = self.isupport.get(network).and_then(|i| i.chantypes.clone());
                let stripped = strip_status_prefix(target, chantypes.as_deref());
                let is_chan = is_channel_name_with(stripped, chantypes.as_deref());
                if let Some(net) = self.networks.get_mut(network) {
                    let buf_key = if is_chan || !stripped.eq_ignore_ascii_case(&net.nick) {
                        stripped.to_lowercase()
                    } else {
                        nick.to_lowercase()
                    };
                    if let Some(buffer) = net.buffers.get_mut(&buf_key) {
                        if let Some(msg) = buffer.messages.iter_mut().rev().find(|m| m.msgid.as_deref() == Some(reply_to.as_str())) {
                            if msg.remove_reaction(emoji, nick) {
                                buffer.changed_ids.insert(msg.id);
                                buffer.edit_revision = buffer.edit_revision.wrapping_add(1);
                            }
                        }
                    }
                }
            }
            IrcEvent::Metadata { network, target, key, value } => {
                let net = self.ensure_network(network);
                let entity_key = target.to_lowercase();
                if value.is_some() && !net.metadata.contains_key(&entity_key) && net.metadata.len() >= 2000 {
                    return;
                }
                let entry = net.metadata.entry(entity_key.clone()).or_default();
                entry.apply_key(key, value.clone());
                if entry.is_empty() {
                    net.metadata.remove(&entity_key);
                }
            }
            IrcEvent::Redacted { network, target, msgid, reason, .. } => {
                let chantypes = self.isupport.get(network).and_then(|i| i.chantypes.clone());
                let buf_key = strip_status_prefix(target, chantypes.as_deref()).to_lowercase();
                if let Some(net) = self.networks.get_mut(network) {
                    let resolved_key = if net.buffers.contains_key(&buf_key) {
                        buf_key
                    } else {
                        // Also check PM buffer if target was our own nick
                        net.buffers.iter().find_map(|(k, b)| {
                            b.messages.iter().any(|m| m.msgid.as_deref() == Some(msgid.as_str())).then(|| k.clone())
                        }).unwrap_or(buf_key)
                    };
                    if let Some(buffer) = net.buffers.get_mut(&resolved_key) {
                        if let Some(msg) = buffer.messages.iter_mut().rev().find(|m| m.msgid.as_deref() == Some(msgid.as_str())) {
                            if !msg.redacted {
                                msg.redacted = true;
                                msg.redact_reason = reason.clone();
                                msg.reactions.clear();
                                buffer.changed_ids.insert(msg.id);
                                buffer.edit_revision = buffer.edit_revision.wrapping_add(1);
                            }
                        }
                    }
                }
            }
            IrcEvent::ReadMarker { network, target, timestamp } => {
                let chantypes = self.isupport.get(network).and_then(|i| i.chantypes.clone());
                let buf_key = strip_status_prefix(target, chantypes.as_deref()).to_lowercase();
                if let Some(net) = self.networks.get_mut(network) {
                    let own = net.nick.clone();
                    if let Some(buffer) = net.buffers.get_mut(&buf_key) {
                        if *timestamp > buffer.last_read_ts {
                            buffer.last_read_ts = *timestamp;
                        }
                        if *timestamp == 0 {
                            buffer.unread_count = 0;
                            buffer.highlight_count = 0;
                        } else {
                            let (unread, hl) = buffer.messages.iter().filter(|m| {
                                !m.from_log
                                    && !m.ignored
                                    && m.timestamp > buffer.last_read_ts
                                    && !m.sender.eq_ignore_ascii_case(&own)
                                    && m.sender != "*"
                            }).fold((0u32, 0u32), |(u, h), m| {
                                (u + 1, h + u32::from(m.is_highlight))
                            });
                            buffer.unread_count = unread;
                            buffer.highlight_count = hl;
                        }
                    }
                }
            }
            IrcEvent::HistoryBatch { network, target, items, end_of_history } => {
                let chantypes = self.isupport.get(network).and_then(|i| i.chantypes.clone());
                let stripped = strip_status_prefix(target, chantypes.as_deref()).to_string();
                let is_chan = is_channel_name_with(&stripped, chantypes.as_deref());
                let buf_key = stripped.to_lowercase();
                let mut next_id = self.next_msg_id;
                let net_active = self.active_network.as_deref() == Some(network);
                // Each sender once: a batch has many lines of few people.
                let mut ignored: HashSet<(&str, Option<&str>)> =
                    items.iter().map(|i| (i.sender.as_str(), i.sender_host.as_deref())).collect();
                ignored.retain(|(sender, host)| self.is_ignored(network, sender, *host));
                let net = self.ensure_network(network);
                let own = net.nick.clone();
                if !is_chan && buf_key != "status" {
                    net.make_room_for_query(&buf_key);
                }
                let is_shown = net_active && net.active_buffer == buf_key;
                let buffer = net.buffers.entry(buf_key.clone()).or_insert_with(|| BufferState {
                    name: stripped.clone(),
                    is_channel: is_chan,
                    topic: (!is_chan).then(|| format!("Private conversation with {}", stripped)),
                    ..Default::default()
                });
                buffer.history_loaded = true;
                buffer.history_exhausted = *end_of_history;
                let lines = buffer.new_history_lines(items);
                let sort_needed = buffer.messages.back().zip(lines.first()).is_some_and(|(old, new)| new.timestamp < old.timestamp);
                for item in lines {
                    next_id += 1;
                    let from_other = !item.sender.eq_ignore_ascii_case(&own);
                    let is_highlight = from_other && mentions_nick(&item.text, &own);
                    let ignored = ignored.contains(&(item.sender.as_str(), item.sender_host.as_deref()));
                    if !ignored && !is_shown && buffer.last_read_ts > 0 && item.timestamp > buffer.last_read_ts && from_other && item.sender != "*" {
                        buffer.unread_count += 1;
                        buffer.highlight_count += u32::from(is_highlight);
                    }
                    buffer.messages.push_back(ChatMessage {
                        id: next_id,
                        sender: item.sender.clone(),
                        text: item.text.clone(),
                        is_notice: item.is_notice,
                        is_action: item.is_action,
                        is_encrypted: item.is_encrypted,
                        is_highlight,
                        timestamp: item.timestamp,
                        msgid: item.msgid.clone(),
                        reply_to: item.reply_to.clone(),
                        is_bot: item.is_bot,
                        is_oper: item.is_oper,
                        reactions: item.reactions.clone(),
                        redacted: item.redacted,
                        redact_reason: item.redact_reason.clone(),
                        ignored,
                        ..Default::default()
                    });
                }
                if sort_needed {
                    buffer.messages.make_contiguous().sort_by_key(|m| (m.timestamp, m.id));
                }
                // Sorted first, so a full window drops the oldest lines and keeps no gap.
                while buffer.messages.len() > MAX_BUFFER_MESSAGES {
                    if let Some(old) = buffer.messages.pop_front() {
                        buffer.changed_ids.remove(&old.id);
                    }
                }
                self.next_msg_id = next_id;
                if sort_needed {
                    self.sent_to_ui.remove(&(network.clone(), buf_key));
                }
            }
            IrcEvent::HistoryTargets { network, targets } => {
                let chantypes = self.isupport.get(network).and_then(|i| i.chantypes.clone());
                let net = self.ensure_network(network);
                for (target, _ts) in targets {
                    let stripped = strip_status_prefix(target, chantypes.as_deref());
                    let is_chan = is_channel_name_with(stripped, chantypes.as_deref());
                    if !is_chan && !stripped.eq_ignore_ascii_case("status") {
                        let key = stripped.to_lowercase();
                        net.make_room_for_query(&key);
                        net.buffers.entry(key).or_insert_with(|| BufferState {
                            name: stripped.to_string(),
                            is_channel: false,
                            topic: Some(format!("Private conversation with {}", stripped)),
                            ..Default::default()
                        });
                    }
                }
            }
            IrcEvent::ChannelRename { network, old_name, new_name, by, reason } => {
                let old_key = old_name.to_lowercase();
                let new_key = new_name.to_lowercase();
                self.next_msg_id += 1;
                let msg_id = self.next_msg_id;
                if let Some(net) = self.networks.get_mut(network) {
                    if let Some(mut buf) = net.buffers.remove(&old_key) {
                        buf.name = new_name.clone();
                        buf.invalidate_lists_hash();
                        let by_part = by.as_deref().map(|b| format!(" by {b}")).unwrap_or_default();
                        let reason_part = reason.as_deref().map(|r| format!(" ({r})")).unwrap_or_default();
                        buf.push_message(ChatMessage {
                            id: msg_id,
                            sender: "*".into(),
                            text: format!("Channel renamed from {old_name} to {new_name}{by_part}{reason_part}"),
                            is_notice: true,
                            timestamp: now_millis(),
                            ..Default::default()
                        });
                        net.buffers.insert(new_key.clone(), buf);
                        if net.active_buffer == old_key {
                            net.active_buffer = new_key.clone();
                        }
                    }
                }
                self.sent_to_ui.remove(&(network.clone(), old_key.clone()));
                self.sent_to_ui.remove(&(network.clone(), new_key.clone()));
                self.sent_lists.remove(&(network.clone(), old_key));
                self.sent_lists.remove(&(network.clone(), new_key));
            }
            IrcEvent::UserAway { network, nick, away } => {
                if let Some(net) = self.networks.get_mut(network) {
                    let key = nick.to_lowercase();
                    for buf in net.buffers.values_mut() {
                        if let Some(user) = buf.users.get_mut(&key) {
                            let keep_reason = away.as_deref() == Some("*")
                                && user.away.as_deref().is_some_and(|cur| !cur.is_empty() && cur != "*");
                            if !keep_reason && user.away != *away {
                                user.away = away.clone();
                                buf.invalidate_lists_hash();
                            }
                        }
                    }
                }
            }
            IrcEvent::UserAccount { network, nick, account } => {
                if let Some(net) = self.networks.get_mut(network) {
                    let key = nick.to_lowercase();
                    for buf in net.buffers.values_mut() {
                        if let Some(user) = buf.users.get_mut(&key) {
                            if user.account != *account {
                                user.account = account.clone();
                                buf.invalidate_lists_hash();
                            }
                        }
                    }
                }
            }
            IrcEvent::UserRealname { network, nick, realname } => {
                if let Some(net) = self.networks.get_mut(network) {
                    let key = nick.to_lowercase();
                    for buf in net.buffers.values_mut() {
                        if let Some(user) = buf.users.get_mut(&key) {
                            if user.realname.as_deref() != Some(realname.as_str()) {
                                user.realname = Some(realname.clone());
                                buf.invalidate_lists_hash();
                            }
                        }
                    }
                }
            }
            IrcEvent::UserOper { network, nick, is_oper } => {
                if let Some(net) = self.networks.get_mut(network) {
                    let key = nick.to_lowercase();
                    for buf in net.buffers.values_mut() {
                        if let Some(user) = buf.users.get_mut(&key) {
                            if user.is_oper != *is_oper {
                                user.is_oper = *is_oper;
                                buf.invalidate_lists_hash();
                            }
                        }
                    }
                }
            }
            IrcEvent::BouncerNetwork { network, netid, removed, attrs } => {
                let net = self.ensure_network(network);
                if *removed {
                    net.bouncer_networks.remove(netid);
                } else {
                    let entry = net.bouncer_networks.entry(netid.clone()).or_default();
                    for (k, v) in attrs {
                        entry.insert(k.clone(), v.clone());
                    }
                }
            }
        }
    }
}

/// The list behind a list mode: 'b' bans, 'e' excepts, 'I' invites.
fn list_entries_mut(buffer: &mut BufferState, list: char) -> &mut Vec<BanEntry> {
    match list {
        'e' => &mut buffer.excepts,
        'I' => &mut buffer.invites,
        _ => &mut buffer.bans,
    }
}

/// Applies a mode string to a channel: flags, key, limit and the ban list. Prefix modes (o, v, ...)
/// belong to the nick list and are skipped here, but their parameters are still counted so the
/// parameter order stays right for the modes after them.
fn apply_channel_modes(buffer: &mut BufferState, isupport: &Isupport, modes: &str, params: &[String]) {
    buffer.invalidate_lists_hash();
    let mut adding = true;
    let mut param_index = 0;
    for mode in modes.chars() {
        match mode {
            '+' => adding = true,
            '-' => adding = false,
            _ => {
                let takes_param = isupport.mode_takes_param(mode, adding);
                let param = if takes_param {
                    let value = params.get(param_index).cloned();
                    param_index += 1;
                    value
                } else {
                    None
                };
                if isupport.symbol_for_mode(mode).is_some() {
                    continue;
                }
                match mode {
                    'b' | 'e' | 'I' => {
                        if let Some(mask) = param {
                            let entries = list_entries_mut(buffer, mode);
                            if adding {
                                if entries.len() < MAX_CHANNEL_LIST
                                    && !entries.iter().any(|b| b.mask.eq_ignore_ascii_case(&mask))
                                {
                                    entries.push(BanEntry { mask, by: String::new(), at: now_timestamp() });
                                }
                            } else {
                                entries.retain(|b| !b.mask.eq_ignore_ascii_case(&mask));
                            }
                        }
                    }
                    'k' => buffer.channel_key = if adding { param } else { None },
                    'l' => buffer.channel_limit = if adding { param } else { None },
                    _ => {
                        // Flags are letters; anything else from a server is ignored.
                        if !mode.is_ascii_alphabetic() {
                            continue;
                        }
                        if adding {
                            if !buffer.channel_flags.contains(mode) {
                                buffer.channel_flags.push(mode);
                            }
                        } else {
                            buffer.channel_flags.retain(|c| c != mode);
                        }
                    }
                }
            }
        }
    }
}

fn now_timestamp() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Unix time in milliseconds, for chat messages (the chat shows milliseconds on request).
fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn parse_user_prefix(isupport: &Isupport, raw: &str) -> (Option<char>, String) {
    if let Some(first) = raw.chars().next() {
        if mode_for_prefix(isupport, first).is_some() {
            return (Some(first), raw[first.len_utf8()..].to_string());
        }
    }
    (None, raw.to_string())
}

fn parse_name_prefixes(isupport: &Isupport, raw: &str) -> (Vec<char>, String) {
    let mut modes = Vec::new();
    let mut nick_start = 0;
    for (index, symbol) in raw.char_indices() {
        let Some(mode) = mode_for_prefix(isupport, symbol) else { break };
        modes.push(mode);
        nick_start = index + symbol.len_utf8();
    }
    (modes, raw[nick_start..].to_string())
}

/// Splits `nick!user@host` (userhost-in-names) into the nick and the host. A name without a host
/// part is returned unchanged, with no host.
fn split_name_userhost(raw: &str) -> (String, Option<String>) {
    match raw.split_once('!') {
        Some((nick, rest)) => {
            let host = rest.split_once('@').map(|(_, host)| host.to_string()).filter(|h| !h.is_empty());
            (nick.to_string(), host)
        }
        None => (raw.to_string(), None),
    }
}

/// Mode letter for a prefix symbol, e.g. '@' -> 'o'.
fn mode_for_prefix(isupport: &Isupport, symbol: char) -> Option<char> {
    isupport.mode_for_symbol(symbol)
}

/// Symbol of the highest-ranked mode in `modes`.
fn displayed_prefix(isupport: &Isupport, modes: &[char]) -> Option<char> {
    modes
        .iter()
        .filter_map(|mode| isupport.rank(*mode).map(|rank| (rank, *mode)))
        .min_by_key(|(rank, _)| *rank)
        .and_then(|(_, mode)| isupport.symbol_for_mode(mode))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_output_survives_backend_events_and_stays_in_the_selected_buffer() {
        let mut state = AppState::new();
        state.handle_event(&IrcEvent::Connected { network: "net".into(), server: "server".into() });
        assert!(!state.push_local_message("net", "missing", "wrong".into()));
        assert!(state.push_local_message("net", "status", "script output".into()));
        state.handle_event(&IrcEvent::Disconnected { network: "net".into(), reason: "done".into() });
        let messages = &state.networks["net"].buffers["status"].messages;
        assert!(messages.iter().any(|message| message.text == "script output"));
        assert!(messages.iter().zip(messages.iter().skip(1)).all(|(a, b)| a.id < b.id));
    }

    #[test]
    fn push_local_message_and_clear_buffer_produce_snapshot_after_previous_sync() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        let snap1 = state.ui_snapshot_if_changed(false, None);
        assert!(snap1.is_some());
        let rev1 = snap1.unwrap().revision;

        assert!(state.ui_snapshot_if_changed(false, Some(rev1)).is_none());

        assert!(state.push_local_message("net", "#chan", "local text".to_string()));
        let snap2 = state.ui_snapshot_if_changed(false, Some(rev1));
        assert!(snap2.is_some(), "push_local_message should trigger a snapshot");
        let rev2 = snap2.unwrap().revision;
        assert_ne!(rev1, rev2);

        assert!(state.ui_snapshot_if_changed(false, Some(rev2)).is_none());

        assert!(state.clear_buffer_messages("net", "#chan"));
        let snap3 = state.ui_snapshot_if_changed(false, Some(rev2));
        assert!(snap3.is_some(), "clear_buffer_messages should trigger a snapshot");
        let rev3 = snap3.unwrap().revision;
        assert_ne!(rev2, rev3);
    }

    fn join(state: &mut AppState, nick: &str, host: Option<&str>) {
        state.handle_event(&IrcEvent::Join { address: None,
            network: "net".into(),
            channel: "#chan".into(),
            nick: nick.into(),
            host: host.map(str::to_string),
        });
    }

    fn privmsg(state: &mut AppState, sender: &str, host: Option<&str>) {
        state.handle_event(&IrcEvent::Message { sender_address: None,
            network: "net".into(),
            target: "#chan".into(),
            sender: sender.into(),
            text: "hi".into(),
            spans: Vec::new(),
            is_notice: false,
            is_action: false,
            is_encrypted: false,
            timestamp: 0,
            msgid: None,
            reply_to: None,
            is_bot: false,
            sender_host: host.map(str::to_string),
        });
    }

    fn host_of(state: &AppState, nick: &str) -> Option<String> {
        state.networks["net"].buffers["#chan"].users.get(&nick.to_lowercase())?.host.clone()
    }

    #[test]
    fn join_stores_host() {
        let mut state = AppState::new();
        join(&mut state, "Alice", Some("a.example.com"));
        assert_eq!(host_of(&state, "alice").as_deref(), Some("a.example.com"));
    }

    #[test]
    fn privmsg_updates_host() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        assert_eq!(host_of(&state, "alice"), None);
        privmsg(&mut state, "Alice", Some("b.example.com"));
        assert_eq!(host_of(&state, "alice").as_deref(), Some("b.example.com"));
    }

    #[test]
    fn nick_change_keeps_host() {
        let mut state = AppState::new();
        join(&mut state, "Alice", Some("a.example.com"));
        state.handle_event(&IrcEvent::NickChange { address: None,
            network: "net".into(),
            old_nick: "Alice".into(),
            new_nick: "Alicia".into(),
            host: None,
        });
        assert_eq!(host_of(&state, "alice"), None);
        assert_eq!(host_of(&state, "alicia").as_deref(), Some("a.example.com"));
    }

    fn last_line(state: &AppState) -> &ChatMessage {
        state.networks["net"].buffers["#chan"].messages.back().expect("a message")
    }

    #[test]
    fn join_line_carries_a_translatable_event() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        let line = last_line(&state);
        assert_eq!(line.text, "Alice has joined #chan");
        let event = line.event.as_ref().expect("event on a join line");
        assert_eq!(event.kind, "join");
        assert_eq!(event.args["nick"], "Alice");
        assert_eq!(event.args["channel"], "#chan");
    }

    #[test]
    fn nick_change_line_carries_a_translatable_event() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        state.handle_event(&IrcEvent::NickChange { address: None,
            network: "net".into(),
            old_nick: "Alice".into(),
            new_nick: "Alicia".into(),
            host: None,
        });
        let event = last_line(&state).event.clone().expect("event on a nick line");
        assert_eq!(event.kind, "nick");
        assert_eq!((event.args["old"].as_str(), event.args["new"].as_str()), ("Alice", "Alicia"));
    }

    #[test]
    fn chat_lines_have_no_event_and_the_field_stays_out_of_json() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        privmsg(&mut state, "Alice", None);
        let line = last_line(&state);
        assert!(line.event.is_none());
        assert!(!serde_json::to_string(line).unwrap().contains("event"));
    }

    #[test]
    fn event_survives_a_json_round_trip() {
        let event = MessageEvent::new("part", &[("nick", "Bob"), ("channel", "#c"), ("reason", "")]);
        let json = serde_json::to_string(&event).unwrap();
        assert_eq!(serde_json::from_str::<MessageEvent>(&json).unwrap(), event);
    }

    fn isupport_line(state: &mut AppState, tokens: &str) {
        state.handle_event(&IrcEvent::Raw {
            network: "net".into(),
            raw: format!(":irc.example.net 005 me {} :are supported by this server", tokens),
        });
    }

    /// Join #chan, deliver NAMES, return (prefix_modes, prefix) per pure nick.
    fn names(state: &mut AppState, names: &[&str]) -> Vec<(String, Vec<char>, Option<char>)> {
        join(state, "me", None);
        state.handle_event(&IrcEvent::Names {
            network: "net".into(),
            channel: "#chan".into(),
            names: names.iter().map(|n| n.to_string()).collect(),
        });
        let users = &state.networks["net"].buffers["#chan"].users;
        let mut out: Vec<_> = users
            .values()
            .filter(|u| u.nick != "me")
            .map(|u| (u.nick.clone(), u.prefix_modes.clone(), u.prefix))
            .collect();
        out.sort();
        out
    }

    const DEFAULT_NAMES: [&str; 6] = ["~Q", "&A", "@O", "%H", "+V", "@+OV"];

    #[test]
    fn default_prefix_005_matches_fallback() {
        let mut with_005 = AppState::new();
        isupport_line(&mut with_005, "CHANTYPES=# PREFIX=(qaohv)~&@%+ NETWORK=Test");
        let mut without = AppState::new();
        assert_eq!(names(&mut with_005, &DEFAULT_NAMES), names(&mut without, &DEFAULT_NAMES));
        let got = names(&mut with_005, &DEFAULT_NAMES);
        assert!(got.contains(&("Q".to_string(), vec!['q'], Some('~'))));
        assert!(got.contains(&("OV".to_string(), vec!['o', 'v'], Some('@'))));
    }

    #[test]
    fn custom_prefix_005_changes_mapping() {
        let mut state = AppState::new();
        isupport_line(&mut state, "PREFIX=(yov)!@+");
        let got = names(&mut state, &["!Alice", "@Bob", "~Carol", "@!Dave"]);
        assert!(got.contains(&("Alice".to_string(), vec!['y'], Some('!'))));
        assert!(got.contains(&("Bob".to_string(), vec!['o'], Some('@'))));
        // '~' is not a prefix on this network, so it stays part of the nick.
        assert!(got.contains(&("~Carol".to_string(), vec![], None)));
        // Highest rank in PREFIX order wins: y outranks o.
        assert!(got.contains(&("Dave".to_string(), vec!['o', 'y'], Some('!'))));
    }

    #[test]
    fn missing_005_uses_fallback() {
        let mut state = AppState::new();
        let got = names(&mut state, &["~Q", "+V"]);
        assert!(got.contains(&("Q".to_string(), vec!['q'], Some('~'))));
        assert!(got.contains(&("V".to_string(), vec!['v'], Some('+'))));
    }

    #[test]
    fn prefix_pairs_are_exposed_to_the_ui() {
        let mut state = AppState::new();
        isupport_line(&mut state, "PREFIX=(yov)!@+");
        assert_eq!(state.network_prefix["net"], vec![('y', '!'), ('o', '@'), ('v', '+')]);

        // A 005 line without PREFIX, or a fresh connection, gives the fallback.
        let fallback = DEFAULT_PREFIX.to_vec();
        let mut no_prefix = AppState::new();
        isupport_line(&mut no_prefix, "CHANTYPES=# NETWORK=Test");
        assert_eq!(no_prefix.network_prefix["net"], fallback);
        state.handle_event(&IrcEvent::Connected { network: "net".into(), server: "s".into() });
        assert_eq!(state.network_prefix["net"], fallback);
    }

    #[test]
    fn malformed_prefix_is_ignored() {
        let long = format!("PREFIX=({}){}", "a".repeat(20), "!".repeat(20));
        for bad in [
            "PREFIX=(ov)@",      // length mismatch
            "PREFIX=(o1)@+",     // mode is not a letter
            "PREFIX=(ov)a+",     // symbol is a letter
            "PREFIX=(ov@+",      // no closing paren
            "PREFIX=ov@+",       // no parens
            "PREFIX=(oo)@+",     // duplicate mode
            "PREFIX=",           // empty
            long.as_str(),       // longer than 32 characters
        ] {
            let mut state = AppState::new();
            isupport_line(&mut state, bad);
            let got = names(&mut state, &["@Bob"]);
            assert_eq!(got, vec![("Bob".to_string(), vec!['o'], Some('@'))], "token {bad}");
            assert!(state.isupport_for("net").prefix.is_none(), "token {bad}");
        }

        // A malformed token after a valid one keeps the valid mapping.
        let mut state = AppState::new();
        isupport_line(&mut state, "PREFIX=(yov)!@+");
        isupport_line(&mut state, "PREFIX=(ov)@");
        assert_eq!(state.isupport_for("net").prefix, Some(vec![('y', '!'), ('o', '@'), ('v', '+')]));
    }

    #[test]
    fn prefix_005_from_user_is_ignored_and_reconnect_resets() {
        let mut state = AppState::new();
        state.handle_event(&IrcEvent::Raw {
            network: "net".into(),
            raw: ":evil!u@h 005 me PREFIX=(yov)!@+ :x".into(),
        });
        assert!(state.isupport_for("net").prefix.is_none());
        isupport_line(&mut state, "PREFIX=(yov)!@+");
        assert!(state.isupport_for("net").prefix.is_some());
        state.handle_event(&IrcEvent::Connected { network: "net".into(), server: "s".into() });
        assert!(state.isupport_for("net").prefix.is_none());
    }

    #[test]
    fn the_005_network_name_reaches_the_ui_and_survives_later_005_lines() {
        let mut state = AppState::new();
        isupport_line(&mut state, "NETWORK=EFNet");
        assert_eq!(state.networks["net"].server_network, "EFNet");
        let snapshot = state.ui_snapshot_delta(true);
        assert_eq!(snapshot.networks["net"].server_network, "EFNet");
        isupport_line(&mut state, "CHANTYPES=#");
        assert_eq!(state.networks["net"].server_network, "EFNet");
    }

    #[test]
    fn names_keep_multi_prefixes_and_the_host() {
        let mut state = AppState::new();
        names(&mut state, &["@+Alice!a@alice.example", "Bob"]);
        let users = &state.networks["net"].buffers["#chan"].users;
        let alice = &users["alice"];
        assert_eq!(alice.nick, "Alice");
        assert_eq!(alice.prefix, Some('@'));
        assert_eq!(alice.host.as_deref(), Some("alice.example"));
        assert_eq!(users["bob"].host, None);
    }

    #[test]
    fn mode_event_updates_prefix_modes() {
        let mut state = AppState::new();
        names(&mut state, &["Alice"]);
        state.handle_event(&IrcEvent::Mode {
            network: "net".into(),
            target: "#chan".into(),
            modes: "+o".into(),
            params: vec!["Alice".into()],
            by: None,
        });
        let user = &state.networks["net"].buffers["#chan"].users["alice"];
        assert_eq!((user.prefix_modes.clone(), user.prefix), (vec!['o'], Some('@')));
        let msg = state.networks["net"].buffers["#chan"].messages.back().unwrap();
        assert_eq!(msg.text, "*** * sets mode: +o Alice");
        assert_eq!(msg.event.as_ref().map(|e| e.kind.as_str()), Some("mode"));
        state.handle_event(&IrcEvent::Mode {
            network: "net".into(),
            target: "Ferric".into(),
            modes: "+i".into(),
            params: vec![],
            by: Some("Ferric".into()),
        });
        let status_msg = state.networks["net"].buffers["status"].messages.back().unwrap();
        assert_eq!(status_msg.text, "*** Ferric sets mode: +i");
    }

    #[test]
    fn chanmodes_005_decides_which_modes_take_params() {
        let mode = |state: &mut AppState| {
            state.handle_event(&IrcEvent::Mode {
                network: "net".into(),
                target: "#chan".into(),
                modes: "+Zo".into(),
                params: vec!["x!*@*".into(), "Alice".into()],
                by: None,
            });
            state.networks["net"].buffers["#chan"].users["alice"].prefix
        };

        // Z is a type-A (list) mode on this network: it consumes the first param.
        let mut with_005 = AppState::new();
        isupport_line(&mut with_005, "CHANMODES=beIZ,k,l,imnpst");
        names(&mut with_005, &["Alice"]);
        assert_eq!(mode(&mut with_005), Some('@'));

        // Fallback table does not know Z, so "x!*@*" is taken as the op target and Alice stays plain.
        let mut without = AppState::new();
        names(&mut without, &["Alice"]);
        assert_eq!(mode(&mut without), None);
    }

    #[test]
    fn remove_network_drops_buffers_and_moves_active() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        state.handle_event(&IrcEvent::Connected { network: "other".into(), server: "s".into() });
        state.active_network = Some("net".into());

        assert!(state.remove_network("net"));
        assert!(!state.networks.contains_key("net"));
        assert!(!state.network_prefix.contains_key("net"));
        assert_eq!(state.active_network.as_deref(), Some("other"));

        assert!(!state.remove_network("net"));
        assert!(state.remove_network("other"));
        assert_eq!(state.active_network, None);
    }

    #[test]
    fn ui_snapshot_caps_messages_per_buffer() {
        let mut state = AppState::new();
        for i in 0..MAX_BUFFER_MESSAGES {
            state.handle_event(&IrcEvent::Message { sender_address: None,
                network: "net".into(),
                target: "#chan".into(),
                sender: "Alice".into(),
                text: format!("line {i}"),
                spans: Vec::new(),
                is_notice: false,
                is_action: false,
                is_encrypted: false,
                timestamp: 0,
                msgid: None,
                reply_to: None,
                is_bot: false,
                sender_host: None,
            });
        }
        let snap = state.ui_snapshot();
        let sent = &snap.networks["net"].buffers["#chan"].messages;
        assert_eq!(sent.len(), MAX_UI_MESSAGES);
        assert_eq!(sent.front().unwrap().text, format!("line {}", MAX_BUFFER_MESSAGES - MAX_UI_MESSAGES));
        assert_eq!(sent.back().unwrap().text, format!("line {}", MAX_BUFFER_MESSAGES - 1));
        assert_eq!(state.networks["net"].buffers["#chan"].messages.len(), MAX_BUFFER_MESSAGES);
        assert_eq!(snap.networks["net"].buffers["#chan"].name, "#chan");
    }

    #[test]
    fn buffer_keeps_only_the_newest_messages() {
        let mut state = AppState::new();
        let total = MAX_BUFFER_MESSAGES + 25;
        for i in 0..total {
            state.handle_event(&IrcEvent::Message { sender_address: None,
                network: "net".into(),
                target: "#chan".into(),
                sender: "Alice".into(),
                text: format!("line {i}"),
                spans: Vec::new(),
                is_notice: false,
                is_action: false,
                is_encrypted: false,
                timestamp: 0,
                msgid: None,
                reply_to: None,
                is_bot: false,
                sender_host: None,
            });
        }
        let messages = &state.networks["net"].buffers["#chan"].messages;
        assert_eq!(messages.len(), MAX_BUFFER_MESSAGES);
        assert_eq!(messages.front().unwrap().text, "line 25");
        assert_eq!(messages.back().unwrap().text, format!("line {}", total - 1));
        assert!(messages.iter().zip(messages.iter().skip(1)).all(|(a, b)| a.id < b.id));
    }

    #[test]
    fn status_buffer_is_capped_by_system_lines() {
        let mut state = AppState::new();
        for _ in 0..MAX_BUFFER_MESSAGES + 5 {
            state.handle_event(&IrcEvent::Error { network: "net".into(), message: "x".into() });
        }
        assert_eq!(state.networks["net"].buffers["status"].messages.len(), MAX_BUFFER_MESSAGES);
    }

    #[test]
    fn topic_history_records_changes_once_and_caps() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        let topic = |text: &str, by: Option<&str>| IrcEvent::Topic {
            network: "net".into(),
            channel: "#chan".into(),
            topic: text.into(),
            set_by: by.map(str::to_string),
        };
        state.handle_event(&topic("first", Some("Alice")));
        state.handle_event(&topic("first", Some("Alice")));
        state.handle_event(&topic("second", Some("Bob")));
        let buffer = &state.networks["net"].buffers["#chan"];
        assert_eq!(buffer.topic_history.len(), 2);
        assert_eq!(buffer.topic_history[1].topic, "second");
        assert_eq!(buffer.topic_history[1].by, "Bob");
        assert_eq!(buffer.topic_set_by.as_deref(), Some("Bob"));
        for i in 0..MAX_TOPIC_HISTORY + 10 {
            state.handle_event(&topic(&format!("t{i}"), Some("Carol")));
        }
        let buffer = &state.networks["net"].buffers["#chan"];
        assert_eq!(buffer.topic_history.len(), MAX_TOPIC_HISTORY);
        assert_eq!(buffer.topic_history.last().unwrap().topic, format!("t{}", MAX_TOPIC_HISTORY + 9));
    }

    #[test]
    fn a_kicked_user_leaves_the_user_list() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        join(&mut state, "Bob", None);
        state.handle_event(&IrcEvent::Kick {
            network: "net".into(),
            channel: "#chan".into(),
            nick: "Bob".into(),
            by: "Alice".into(),
            reason: Some("spam".into()),
        });
        let buffer = &state.networks["net"].buffers["#chan"];
        assert!(!buffer.users.contains_key("bob"));
        assert!(buffer.messages.iter().any(|m| m.text == "Bob was kicked from #chan by Alice (spam)"));
    }

    #[test]
    fn a_private_notice_goes_to_status_not_to_a_new_query() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        state.networks.get_mut("net").unwrap().nick = "Alice".into();
        state.handle_event(&IrcEvent::Message {
            sender_address: None,
            network: "net".into(),
            target: "Alice".into(),
            sender: "Oper".into(),
            text: "hello".into(),
            spans: Vec::new(),
            is_notice: true,
            is_action: false,
            is_encrypted: false,
            timestamp: 0,
            msgid: None,
            reply_to: None,
            is_bot: false,
            sender_host: None,
        });
        assert!(!state.networks["net"].buffers.contains_key("oper"));
        assert!(state.networks["net"].buffers["status"].messages.iter().any(|m| m.text == "hello"));
    }

    #[test]
    fn a_notice_to_channel_operators_stays_in_the_channel() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        state.networks.get_mut("net").unwrap().nick = "Alice".into();
        state.handle_event(&IrcEvent::Message {
            sender_address: None,
            network: "net".into(),
            target: "@#chan".into(),
            sender: "server.example".into(),
            text: "CZ invited badkid into the channel.".into(),
            spans: Vec::new(),
            is_notice: true,
            is_action: false,
            is_encrypted: false,
            timestamp: 0,
            msgid: None,
            reply_to: None,
            is_bot: false,
            sender_host: None,
        });
        assert!(!state.networks["net"].buffers.contains_key("@#chan"));
        assert!(state.networks["net"].buffers["#chan"].messages.iter().any(|m| m.text.contains("invited badkid")));
    }

    #[test]
    fn channels_past_the_cap_are_not_tracked() {
        let mut state = AppState::new();
        for i in 0..=MAX_CHANNEL_BUFFERS {
            state.handle_event(&IrcEvent::Join {
                address: None,
                network: "net".into(),
                channel: format!("#c{i}"),
                nick: "Alice".into(),
                host: None,
            });
        }
        let net = &state.networks["net"];
        assert_eq!(net.buffers.values().filter(|b| b.is_channel).count(), MAX_CHANNEL_BUFFERS);
        assert!(net.buffers["status"].messages.iter().any(|m| m.text.starts_with("Not tracking #c500")));
    }

    #[test]
    fn mode_lists_stop_at_the_cap() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        let masks: Vec<String> = (0..MAX_CHANNEL_LIST + 10).map(|i| format!("*!*@host{i}")).collect();
        state.handle_event(&IrcEvent::Mode {
            network: "net".into(),
            target: "#chan".into(),
            modes: format!("+{}", "b".repeat(masks.len())),
            params: masks,
            by: None,
        });
        assert_eq!(state.networks["net"].buffers["#chan"].bans.len(), MAX_CHANNEL_LIST);
    }

    #[test]
    fn an_unchanged_state_builds_no_copy_for_the_revision_the_ui_has() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        let first = state.ui_snapshot_if_changed(false, None).expect("first copy");
        assert!(state.ui_snapshot_if_changed(false, Some(first.revision)).is_none());
        join(&mut state, "Bob", None);
        let second = state.ui_snapshot_if_changed(false, Some(first.revision)).expect("changed");
        assert!(second.revision > first.revision);
        assert!(state.ui_snapshot_if_changed(true, Some(second.revision)).is_some());
    }

    #[test]
    fn a_background_buffers_lists_are_sent_when_they_change() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        join(&mut state, "Bob", None);
        state.active_network = Some("net".into());
        state.networks.get_mut("net").unwrap().active_buffer = "status".into();
        let away = state.ui_snapshot_delta(false);
        let buffer = &away.networks["net"].buffers["#chan"];
        assert_eq!(buffer.lists_mode, "full");
        assert_eq!(buffer.users.len(), 2);

        // Nothing changed: the background window's lists are left out of the copy.
        let unchanged = state.ui_snapshot_delta(false);
        assert_eq!(unchanged.networks["net"].buffers["#chan"].lists_mode, "same");

        join(&mut state, "Carol", None);
        let changed = state.ui_snapshot_delta(false);
        let buffer = &changed.networks["net"].buffers["#chan"];
        assert_eq!(buffer.lists_mode, "full");
        assert_eq!(buffer.users.len(), 3);
    }

    #[test]
    fn a_background_window_list_change_moves_the_digest() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        join(&mut state, "Bob", None);
        state.active_network = Some("net".into());
        state.networks.get_mut("net").unwrap().active_buffer = "status".into();
        let before = state.ui_digest();
        let chan = state.networks.get_mut("net").unwrap().buffers.get_mut("#chan").unwrap();
        chan.users.get_mut("bob").unwrap().prefix = Some('@');
        chan.invalidate_lists_hash();
        assert_ne!(before, state.ui_digest());
    }

    #[test]
    fn the_revision_moves_only_when_the_ui_would_see_a_change() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        let first = state.ui_snapshot_delta(false).revision;
        assert_eq!(state.ui_snapshot_delta(false).revision, first);
        join(&mut state, "Bob", None);
        let second = state.ui_snapshot_delta(false).revision;
        assert!(second > first);
        assert_eq!(state.ui_snapshot_delta(false).revision, second);
    }

    #[test]
    fn lists_are_sent_again_only_when_they_change() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        join(&mut state, "Bob", None);
        // The lists go to the window the user looks at.
        state.active_network = Some("net".into());
        state.networks.get_mut("net").unwrap().active_buffer = "#chan".into();
        let first = state.ui_snapshot_delta(false);
        let buffer = &first.networks["net"].buffers["#chan"];
        assert_eq!(buffer.lists_mode, "full");
        assert_eq!(buffer.users.len(), 2);

        // Nothing changed: the lists are left out of the copy.
        let unchanged = state.ui_snapshot_delta(false);
        let buffer = &unchanged.networks["net"].buffers["#chan"];
        assert_eq!(buffer.lists_mode, "same");
        assert!(buffer.users.is_empty());

        join(&mut state, "Carol", None);
        let changed = state.ui_snapshot_delta(false);
        let buffer = &changed.networks["net"].buffers["#chan"];
        assert_eq!(buffer.lists_mode, "full");
        assert_eq!(buffer.users.len(), 3);

        // A full snapshot always carries the lists.
        let forced = state.ui_snapshot_delta(true);
        assert_eq!(forced.networks["net"].buffers["#chan"].lists_mode, "full");
    }

    #[test]
    fn a_closed_query_is_forgotten_by_the_ui_sync() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        state.networks.get_mut("net").unwrap().nick = "Alice".into();
        state.handle_event(&IrcEvent::Message {
            sender_address: None,
            network: "net".into(),
            target: "Alice".into(),
            sender: "Bob".into(),
            text: "hi".into(),
            spans: Vec::new(),
            is_notice: false,
            is_action: false,
            is_encrypted: false,
            timestamp: 0,
            msgid: None,
            reply_to: None,
            is_bot: false,
            sender_host: None,
        });
        let key = ("net".to_string(), "bob".to_string());
        state.active_network = Some("net".into());
        state.networks.get_mut("net").unwrap().active_buffer = "bob".into();
        state.ui_snapshot_delta(true);
        assert!(state.sent_to_ui.contains_key(&key));
        assert!(state.sent_lists.contains_key(&key));
        state.networks.get_mut("net").unwrap().buffers.remove("bob");
        state.ui_snapshot_delta(false);
        assert!(!state.sent_to_ui.contains_key(&key));
        assert!(!state.sent_lists.contains_key(&key));
    }

    #[test]
    fn a_ban_the_server_no_longer_lists_is_dropped() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        let entry = |mask: &str| IrcEvent::ChannelList {
            network: "net".into(),
            channel: "#chan".into(),
            list: 'b',
            mask: mask.into(),
            set_by: "Bob".into(),
            set_at: 1,
        };
        let end = IrcEvent::ChannelListEnd {
            network: "net".into(),
            channel: "#chan".into(),
            list: 'b',
        };
        state.handle_event(&entry("*!*@old.example"));
        state.handle_event(&entry("*!*@kept.example"));
        state.handle_event(&end);
        assert_eq!(state.networks["net"].buffers["#chan"].bans.len(), 2);
        // The next listing has only one of them: the other was lifted on the server.
        state.handle_event(&entry("*!*@kept.example"));
        state.handle_event(&end);
        let bans = &state.networks["net"].buffers["#chan"].bans;
        assert_eq!(bans.len(), 1);
        assert_eq!(bans[0].mask, "*!*@kept.example");
    }

    #[test]
    fn channel_modes_and_ban_list_follow_the_server() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        state.handle_event(&IrcEvent::ChannelModes {
            network: "net".into(),
            channel: "#chan".into(),
            modes: "+ntk".into(),
            params: vec!["secret".into()],
        });
        let buffer = &state.networks["net"].buffers["#chan"];
        assert_eq!(buffer.channel_flags, "nt");
        assert_eq!(buffer.channel_key.as_deref(), Some("secret"));
        state.handle_event(&IrcEvent::ChannelList {
            network: "net".into(),
            channel: "#chan".into(),
            list: 'b',
            mask: "*!*@bad.example".into(),
            set_by: "Bob".into(),
            set_at: 42,
        });
        state.handle_event(&IrcEvent::Mode {
            network: "net".into(),
            target: "#chan".into(),
            modes: "+b-n".into(),
            params: vec!["*!*@evil.example".into()],
            by: None,
        });
        state.handle_event(&IrcEvent::Mode {
            network: "net".into(),
            target: "#chan".into(),
            modes: "-b-k".into(),
            params: vec!["*!*@bad.example".into(), "secret".into()],
            by: None,
        });
        let buffer = &state.networks["net"].buffers["#chan"];
        assert_eq!(buffer.bans.len(), 1);
        assert_eq!(buffer.bans[0].mask, "*!*@evil.example");
        assert_eq!(buffer.channel_flags, "t");
        assert_eq!(buffer.channel_key, None);
    }

    #[test]
    fn ui_snapshot_sends_only_new_messages() {
        let mut state = AppState::new();
        let error = |state: &mut AppState, text: &str| {
            state.handle_event(&IrcEvent::Error { network: "net".into(), message: text.into() });
        };
        error(&mut state, "one");
        let first = state.ui_snapshot_delta(false);
        let status = &first.networks["net"].buffers["status"];
        assert_eq!(status.messages_mode, "full");
        assert_eq!(status.messages.len(), 1);

        let unchanged = state.ui_snapshot_delta(false);
        let status = &unchanged.networks["net"].buffers["status"];
        assert_eq!(status.messages_mode, "same");
        assert!(status.messages.is_empty());

        error(&mut state, "two");
        error(&mut state, "three");
        let appended = state.ui_snapshot_delta(false);
        let status = &appended.networks["net"].buffers["status"];
        assert_eq!(status.messages_mode, "append");
        let texts: Vec<&str> = status.messages.iter().map(|m| m.text.as_str()).collect();
        assert_eq!(texts, ["*** Error: two", "*** Error: three"]);

        let forced = state.ui_snapshot_delta(true);
        let status = &forced.networks["net"].buffers["status"];
        assert_eq!(status.messages_mode, "full");
        assert_eq!(status.messages.len(), 3);
    }

    #[test]
    fn buffer_history_is_the_full_scrollback_and_the_ui_gets_a_tail() {
        let mut state = AppState::new();
        for i in 0..300 {
            state.handle_event(&IrcEvent::Error { network: "net".into(), message: format!("m{i}") });
        }
        assert_eq!(state.buffer_history("net", "status", 2000).len(), 300);
        let last = state.buffer_history("net", "STATUS", 5);
        assert_eq!(last.len(), 5);
        assert!(last[4].text.ends_with("m299"));
        assert!(state.buffer_history("net", "missing", 5).is_empty());
        assert!(state.push_local_message("net", "STATUS", "local".to_string()));
        let snapshot = state.ui_snapshot_delta(true);
        assert_eq!(snapshot.networks["net"].buffers["status"].messages.len(), UI_TAIL_MESSAGES);
    }

    #[test]
    fn clear_buffer_drops_the_scrollback_for_good() {
        let mut state = AppState::new();
        for i in 0..3 {
            state.handle_event(&IrcEvent::Error { network: "net".into(), message: format!("m{i}") });
        }
        assert_eq!(state.ui_snapshot_delta(false).networks["net"].buffers["status"].messages.len(), 3);
        assert!(state.clear_buffer_messages("net", "STATUS"));
        assert!(state.buffer_history("net", "status", 2000).is_empty());
        assert!(state.ui_snapshot_delta(false).networks["net"].buffers["status"].messages.is_empty());
        assert!(state.push_local_message("net", "status", "after".to_string()));
        let fresh = state.ui_snapshot_delta(false);
        let messages = &fresh.networks["net"].buffers["status"].messages;
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0].text, "after");
        assert!(!state.clear_buffer_messages("net", "missing"));
    }

    #[test]
    fn clear_buffer_zeroes_the_unread_and_highlight_counts() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        msg(&mut state, "#chan", "Alice", "one");
        msg(&mut state, "#chan", "Alice", "me: two");
        state.networks.get_mut("net").unwrap().active_buffer = "status".into();
        msg(&mut state, "#chan", "Alice", "three");
        assert!(state.networks["net"].buffers["#chan"].unread_count > 0);
        assert!(state.clear_buffer_messages("net", "#Chan"));
        let buf = &state.networks["net"].buffers["#chan"];
        assert_eq!((buf.unread_count, buf.highlight_count), (0, 0));
        let snap = state.ui_snapshot_delta(false);
        assert_eq!(snap.networks["net"].buffers["#chan"].unread_count, 0);
    }

    #[test]
    fn excepts_and_invites_follow_the_server() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        state.handle_event(&IrcEvent::ChannelList {
            network: "net".into(),
            channel: "#chan".into(),
            list: 'e',
            mask: "*!*@friend.example".into(),
            set_by: "Bob".into(),
            set_at: 7,
        });
        state.handle_event(&IrcEvent::ChannelList {
            network: "net".into(),
            channel: "#chan".into(),
            list: 'I',
            mask: "guest!*@*".into(),
            set_by: String::new(),
            set_at: 0,
        });
        state.handle_event(&IrcEvent::Mode {
            network: "net".into(),
            target: "#chan".into(),
            modes: "+I-e".into(),
            params: vec!["*!*@new.example".into(), "*!*@friend.example".into()],
            by: None,
        });
        let buffer = &state.networks["net"].buffers["#chan"];
        assert!(buffer.excepts.is_empty());
        let masks: Vec<&str> = buffer.invites.iter().map(|b| b.mask.as_str()).collect();
        assert_eq!(masks, ["guest!*@*", "*!*@new.example"]);
        assert!(buffer.bans.is_empty());
    }

    #[test]
    fn disconnect_and_own_part_clear_user_lists() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        state.networks.get_mut("net").unwrap().nick = "me".into();
        join(&mut state, "me", None);
        assert_eq!(state.networks["net"].buffers["#chan"].users.len(), 2);
        state.handle_event(&IrcEvent::Part { address: None,
            network: "net".into(),
            channel: "#chan".into(),
            nick: "me".into(),
            message: None,
        });
        assert!(state.networks["net"].buffers["#chan"].users.is_empty());

        join(&mut state, "Alice", None);
        state.handle_event(&IrcEvent::Disconnected { network: "net".into(), reason: "x".into() });
        assert!(state.networks["net"].buffers["#chan"].users.is_empty());
    }

    #[test]
    fn part_removes_user() {
        let mut state = AppState::new();
        join(&mut state, "Alice", Some("a.example.com"));
        state.handle_event(&IrcEvent::Part { address: None,
            network: "net".into(),
            channel: "#chan".into(),
            nick: "Alice".into(),
            message: None,
        });
        assert!(state.networks["net"].buffers["#chan"].users.is_empty());
    }

    #[test]
    fn join_refused_marks_channel_left_and_keeps_its_log() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        msg(&mut state, "#chan", "Alice", "before the drop");
        let revision = state.ui_snapshot_delta(true).revision;

        state.handle_event(&IrcEvent::JoinRefused { network: "net".into(), channel: "#Chan".into() });

        let buffer = &state.networks["net"].buffers["#chan"];
        assert!(buffer.left);
        assert!(buffer.users.is_empty());
        assert!(buffer.messages.iter().any(|m| m.text == "before the drop"));
        assert!(buffer.messages.back().unwrap().text.contains("invite only"));
        // The UI gets the flag, and the revision moves so it redraws the list.
        let snapshot = state.ui_snapshot_delta(false);
        assert!(snapshot.networks["net"].buffers["#chan"].left);
        assert!(snapshot.revision > revision);
    }

    #[test]
    fn own_join_brings_a_left_channel_back() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        state.handle_event(&IrcEvent::JoinRefused { network: "net".into(), channel: "#chan".into() });
        state.networks.get_mut("net").unwrap().nick = "me".into();

        join(&mut state, "Alice", None);
        assert!(state.networks["net"].buffers["#chan"].left, "another nick joining does not count");

        join(&mut state, "me", None);
        assert!(!state.networks["net"].buffers["#chan"].left);
    }

    #[test]
    fn join_refused_for_unknown_channel_opens_nothing() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        state.handle_event(&IrcEvent::JoinRefused { network: "net".into(), channel: "#other".into() });
        assert!(!state.networks["net"].buffers.contains_key("#other"));
    }

    fn log_line_msg(text: &str, ms: u64) -> ChatMessage {
        ChatMessage {
            id: 0,
            sender: "bob".into(),
            text: text.into(),
            spans: Vec::new(),
            event: None,
            is_notice: false,
            is_action: false,
            is_encrypted: false,
            is_highlight: false,
            from_log: false,
            timestamp: ms,
            ..Default::default()
        }
    }

    #[test]
    fn log_reload_goes_in_front_and_counts_nothing() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        msg(&mut state, "#chan", "Alice", "this run");
        let oldest_ms = state.networks["net"].buffers["#chan"]
            .messages
            .iter()
            .map(|m| m.timestamp)
            .filter(|ms| *ms > 0)
            .min()
            .unwrap();
        let (is_channel, cut) = state.log_reload_target("net", "#Chan").unwrap();
        assert!(is_channel);
        assert_eq!(cut, oldest_ms / 1000);
        let live = state.networks["net"].buffers["#chan"]
            .messages
            .iter()
            .find(|m| m.text == "this run")
            .unwrap();
        let live_id = live.id;
        let unread = state.networks["net"].buffers["#chan"].unread_count;

        let lines = vec![log_line_msg("<bob> old one", 1_000), log_line_msg("<bob> old two", 2_000)];
        assert!(state.insert_log_reload("net", "#chan", lines));

        let buf = &state.networks["net"].buffers["#chan"];
        let at = |text: &str| buf.messages.iter().position(|m| m.text == text).unwrap();
        assert!(at("<bob> old one") < at("<bob> old two"));
        assert!(at("<bob> old two") < at("this run"));
        assert_eq!(buf.messages.iter().find(|m| m.text == "this run").unwrap().id, live_id);
        assert_eq!(buf.unread_count, unread);
        assert!(buf.log_loaded);
        // Once per window: a second insert and a second target both do nothing.
        assert!(!state.insert_log_reload("net", "#chan", vec![log_line_msg("again", 500)]));
        assert!(state.log_reload_target("net", "#chan").is_none());
    }

    #[test]
    fn log_reload_is_not_for_status_or_unknown_windows() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        assert!(state.log_reload_target("net", "status").is_none());
        assert!(state.log_reload_target("net", "#nowhere").is_none());
        assert!(state.log_reload_target("other", "#chan").is_none());
        assert!(!state.insert_log_reload("net", "#nowhere", Vec::new()));
    }

    #[test]
    fn log_reload_keeps_the_buffer_cap() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        let lines: Vec<ChatMessage> = (0..MAX_BUFFER_MESSAGES + 5)
            .map(|i| log_line_msg(&format!("old {i}"), 1_000 + i as u64))
            .collect();
        assert!(state.insert_log_reload("net", "#chan", lines));
        let buf = &state.networks["net"].buffers["#chan"];
        assert_eq!(buf.messages.len(), MAX_BUFFER_MESSAGES);
        assert!(buf.messages[0].text.starts_with("old "));
        assert!(buf.messages.iter().all(|m| m.id > 0));
    }

    fn msg(state: &mut AppState, target: &str, sender: &str, text: &str) {
        state.handle_event(&IrcEvent::Message { sender_address: None,
            network: "net".into(),
            target: target.into(),
            sender: sender.into(),
            text: text.into(),
            spans: Vec::new(),
            is_notice: false,
            is_action: false,
            is_encrypted: false,
            timestamp: 0,
            msgid: None,
            reply_to: None,
            is_bot: false,
            sender_host: None,
        });
    }

    #[test]
    fn welcome_sets_the_server_assigned_nick() {
        let mut state = AppState::new();
        state.handle_event(&IrcEvent::Raw {
            network: "net".into(),
            raw: ":irc.example.net 001 Assigned_ :Welcome".into(),
        });
        assert_eq!(state.networks["net"].nick, "Assigned_");
        state.handle_event(&IrcEvent::Connected { network: "net".into(), server: "s".into() });
        assert_eq!(state.networks["net"].nick, "Assigned_");
        // A PM to the assigned nick lands in the sender's query buffer.
        msg(&mut state, "Assigned_", "Bob", "hello");
        assert!(state.networks["net"].buffers.contains_key("bob"));
        // A user cannot fake it.
        state.handle_event(&IrcEvent::Raw {
            network: "net".into(),
            raw: ":evil!u@h 001 Mallory :x".into(),
        });
        assert_eq!(state.networks["net"].nick, "Assigned_");
    }

    #[test]
    fn channel_prefixes_decide_channel_buffers() {
        let mut state = AppState::new();
        for name in ["#a", "&b", "+c", "!d"] {
            msg(&mut state, name, "Bob", "x");
            assert!(state.networks["net"].buffers[&name.to_lowercase()].is_channel, "{name}");
        }
        msg(&mut state, "Carol", "Bob", "x");
        assert!(!state.networks["net"].buffers["carol"].is_channel);

        // With CHANTYPES=# only, "&b" is a query target.
        let mut state = AppState::new();
        isupport_line(&mut state, "CHANTYPES=#");
        msg(&mut state, "&b", "Bob", "x");
        assert!(!state.networks["net"].buffers["&b"].is_channel);
    }

    #[test]
    fn query_buffers_are_capped_and_the_stalest_is_dropped() {
        let mut state = AppState::new();
        for i in 0..MAX_QUERY_BUFFERS {
            msg(&mut state, "FerricUser", &format!("user{i}"), "hi");
        }
        msg(&mut state, "#chan", "Bob", "x");
        // user0 is the stalest but active, so user1 goes instead.
        state.networks.get_mut("net").unwrap().active_buffer = "user0".into();
        msg(&mut state, "FerricUser", "newcomer", "hi");
        let buffers = &state.networks["net"].buffers;
        let queries = buffers.values().filter(|b| !b.is_channel && b.name != "status").count();
        assert_eq!(queries, MAX_QUERY_BUFFERS);
        assert!(buffers.contains_key("user0"));
        assert!(!buffers.contains_key("user1"));
        assert!(buffers.contains_key("newcomer"));
        assert!(buffers.contains_key("#chan"));
        // A reply in an existing query does not evict anything.
        msg(&mut state, "FerricUser", "user5", "again");
        assert_eq!(state.networks["net"].buffers.values().filter(|b| !b.is_channel && b.name != "status").count(), MAX_QUERY_BUFFERS);
    }

    #[test]
    fn stale_active_buffer_heals_to_status() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        {
            let net = state.networks.get_mut("net").unwrap();
            net.active_buffer = "gone".to_string();
        }
        state.heal_active_buffers();
        assert_eq!(state.networks["net"].active_buffer, "status");
    }

    #[test]
    fn no_op_mutations_do_not_mark_dirty() {
        let mut state = AppState::new();
        join(&mut state, "Alice", None);
        let before = state.events_counter;
        assert!(!state.push_local_message("net", "missing", "n".into()));
        assert!(!state.clear_buffer_messages("net", "missing"));
        assert!(!state.remove_network("unknown"));
        assert_eq!(state.events_counter, before);
        assert!(state.remove_network("net"));
        assert_ne!(state.events_counter, before);
    }

    #[test]
    fn old_snapshot_without_new_fields_loads_with_defaults() {
        let json = r#"{"networks":{"net":{"id":"net","server":"irc.test","nick":"Bob","connected":true,"active_buffer":"status","buffers":{"status":{"name":"status","is_channel":false,"topic":"Network status","users":{},"messages":[{"id":1,"sender":"*","text":"hi","is_notice":true,"is_action":false,"is_encrypted":false,"is_highlight":false,"timestamp":1}],"unread_count":0,"highlight_count":0}}}},"active_network":null,"network_prefix":{},"next_msg_id":1,"revision":1}"#;
        let state: AppState = serde_json::from_str(json).expect("old shape loads");
        assert_eq!(state.networks["net"].buffers["status"].messages.len(), 1);
    }


    /// "me" in #chan, which is the active window; Alice is in it too.
    fn in_channel(prefs: IrcPrefs) -> AppState {
        let mut state = AppState::new();
        state.irc_prefs = prefs;
        state.ensure_network("net").nick = "me".into();
        join(&mut state, "me", None);
        join(&mut state, "Alice", None);
        state.networks.get_mut("net").unwrap().active_buffer = "#chan".into();
        state
    }

    fn private(state: &mut AppState, sender: &str, text: &str, is_notice: bool) {
        state.handle_event(&IrcEvent::Message { sender_address: None,
            network: "net".into(),
            target: "me".into(),
            sender: sender.into(),
            text: text.into(),
            spans: Vec::new(),
            is_notice,
            is_action: false,
            is_encrypted: false,
            timestamp: 0,
            msgid: None,
            reply_to: None,
            is_bot: false,
            sender_host: None,
        });
    }

    fn last_text(state: &AppState, buffer: &str) -> String {
        state.networks["net"].buffers[buffer].messages.back().map(|m| m.text.clone()).unwrap_or_default()
    }

    #[test]
    fn ctcp_to_us_is_a_status_line_and_never_opens_a_query() {
        let mut state = in_channel(IrcPrefs::default());
        private(&mut state, "Bob", "\u{1}VERSION\u{1}", false);
        private(&mut state, "Bob", "\u{1}VERSION Ferric 1.0\u{1}", true);
        assert!(!state.networks["net"].buffers.contains_key("bob"));
        let status: Vec<&str> = state.networks["net"].buffers["status"].messages.iter().map(|m| m.text.as_str()).collect();
        assert_eq!(status, vec!["CTCP VERSION", "CTCP VERSION reply: Ferric 1.0"]);
    }

    #[test]
    fn show_in_active_moves_ctcp_notice_and_invite_lines_to_the_active_window() {
        let mut state = in_channel(IrcPrefs::default());
        private(&mut state, "NickServ", "hello", true);
        state.handle_event(&IrcEvent::Invite { network: "net".into(), channel: "#x".into(), by: "Alice".into() });
        assert_eq!(last_text(&state, "status"), "Alice invites you to join #x");
        assert_eq!(state.networks["net"].buffers["status"].messages.len(), 2);

        let mut state = in_channel(IrcPrefs { show_active_ctcp: true, show_active_notice: true, show_active_invite: true, ..IrcPrefs::default() });
        private(&mut state, "NickServ", "hello", true);
        assert_eq!(last_text(&state, "#chan"), "hello");
        private(&mut state, "Bob", "\u{1}PING 1\u{1}", false);
        assert_eq!(last_text(&state, "#chan"), "CTCP PING 1");
        state.handle_event(&IrcEvent::Invite { network: "net".into(), channel: "#x".into(), by: "Alice".into() });
        assert_eq!(last_text(&state, "#chan"), "Alice invites you to join #x");
        assert!(state.networks["net"].buffers.get("status").map_or(true, |b| b.messages.is_empty()));
        // With status active there is no other window, so the line stays in status.
        state.networks.get_mut("net").unwrap().active_buffer = "status".into();
        private(&mut state, "NickServ", "again", true);
        assert_eq!(last_text(&state, "status"), "again");
    }

    #[test]
    fn show_query_in_active_puts_a_new_query_into_the_active_channel() {
        let mut state = in_channel(IrcPrefs { show_active_query: true, ..IrcPrefs::default() });
        private(&mut state, "Bob", "psst", false);
        assert!(!state.networks["net"].buffers.contains_key("bob"));
        let line = state.networks["net"].buffers["#chan"].messages.back().unwrap();
        assert_eq!((line.sender.as_str(), line.text.as_str()), ("Bob", "psst"));
        assert_eq!(line.event.as_ref().map(|e| e.kind.as_str()), Some("query"));
        // An open query keeps getting its messages.
        state.networks.get_mut("net").unwrap().buffers.insert("bob".into(), BufferState { name: "Bob".into(), ..Default::default() });
        private(&mut state, "Bob", "in the query", false);
        assert_eq!(last_text(&state, "bob"), "in the query");
        // Off: a new query opens as before.
        let mut state = in_channel(IrcPrefs::default());
        private(&mut state, "Bob", "psst", false);
        assert_eq!(last_text(&state, "bob"), "psst");
    }

    #[test]
    fn whois_lines_go_to_status_or_the_active_window_and_away_to_the_open_query() {
        let whois = |state: &mut AppState, text: &str, away_reply: bool| {
            state.handle_event(&IrcEvent::Whois { network: "net".into(), nick: "Bob".into(), text: text.into(), away_reply });
        };
        let mut state = in_channel(IrcPrefs::default());
        whois(&mut state, "Bob [b@h] Bob", false);
        whois(&mut state, "Bob is away: out", true);
        assert_eq!(state.networks["net"].buffers["status"].messages.len(), 2);

        let mut state = in_channel(IrcPrefs { show_active_whois: true, show_active_away: true, ..IrcPrefs::default() });
        whois(&mut state, "Bob [b@h] Bob", false);
        assert_eq!(last_text(&state, "#chan"), "Bob [b@h] Bob");
        // No query open with Bob: the away answer stays in status.
        whois(&mut state, "Bob is away: out", true);
        assert_eq!(last_text(&state, "status"), "Bob is away: out");
        state.networks.get_mut("net").unwrap().buffers.insert("bob".into(), BufferState { name: "Bob".into(), ..Default::default() });
        whois(&mut state, "Bob is away: still out", true);
        assert_eq!(last_text(&state, "bob"), "Bob is away: still out");
    }

    #[test]
    fn a_kick_closes_the_window_only_without_keep_open_or_rejoin() {
        let kick = |state: &mut AppState| {
            state.handle_event(&IrcEvent::Kick { network: "net".into(), channel: "#chan".into(), nick: "me".into(), by: "Op".into(), reason: Some("bye".into()) });
        };
        let mut state = in_channel(IrcPrefs::default());
        kick(&mut state);
        assert!(state.networks["net"].buffers.contains_key("#chan"));

        let mut state = in_channel(IrcPrefs { keep_open_on_kick_quit: false, rejoin_when_kicked: true, ..IrcPrefs::default() });
        kick(&mut state);
        assert!(state.networks["net"].buffers.contains_key("#chan"));

        let mut state = in_channel(IrcPrefs { keep_open_on_kick_quit: false, ..IrcPrefs::default() });
        kick(&mut state);
        let net = &state.networks["net"];
        assert!(!net.buffers.contains_key("#chan"));
        assert_eq!(net.active_buffer, "status");
        assert_eq!(last_text(&state, "status"), "You were kicked from #chan by Op (bye)");
    }

    #[test]
    fn a_disconnect_closes_channel_windows_only_without_keep_open_or_rejoin() {
        let drop = |state: &mut AppState| {
            state.handle_event(&IrcEvent::Disconnected { network: "net".into(), reason: "gone".into() });
        };
        let mut state = in_channel(IrcPrefs::default());
        drop(&mut state);
        assert!(state.networks["net"].buffers.contains_key("#chan"));

        let mut state = in_channel(IrcPrefs { keep_open_on_kick_quit: false, rejoin_on_connect: true, ..IrcPrefs::default() });
        drop(&mut state);
        assert!(state.networks["net"].buffers.contains_key("#chan"));

        let mut state = in_channel(IrcPrefs { keep_open_on_kick_quit: false, ..IrcPrefs::default() });
        state.set_focus_new_query(false);
        private(&mut state, "Bob", "query stays", false);
        drop(&mut state);
        let net = &state.networks["net"];
        assert!(!net.buffers.contains_key("#chan"));
        assert!(net.buffers.contains_key("bob"));
        assert_eq!(net.active_buffer, "status");
    }

    #[test]
    fn rejoin_channels_skips_parted_and_refused_channels_and_keeps_keys() {
        let mut state = in_channel(IrcPrefs::default());
        for chan in ["#parted", "#keyed", "#refused"] {
            state.handle_event(&IrcEvent::Join { address: None, network: "net".into(), channel: chan.into(), nick: "me".into(), host: None });
        }
        state.networks.get_mut("net").unwrap().buffers.get_mut("#keyed").unwrap().channel_key = Some("sesame".into());
        state.handle_event(&IrcEvent::Part { address: None, network: "net".into(), channel: "#parted".into(), nick: "me".into(), message: None });
        state.handle_event(&IrcEvent::JoinRefused { network: "net".into(), channel: "#refused".into() });
        let mut list = state.rejoin_channels("net");
        list.sort();
        assert_eq!(list, vec![("#chan".to_string(), None), ("#keyed".to_string(), Some("sesame".to_string()))]);
        // Joining again makes a parted channel count again.
        state.handle_event(&IrcEvent::Join { address: None, network: "net".into(), channel: "#parted".into(), nick: "me".into(), host: None });
        assert_eq!(state.rejoin_channels("net").len(), 3);
    }
}

/// Characters an IRC nick can contain, besides letters and digits.
fn is_nick_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '[' | ']' | '\\' | '`' | '^' | '{' | '}' | '|' | '_')
}

/// Whether `text` names `nick` as a whole word, ignoring case. Uses the same
/// Unicode lowercasing as buffer/user keys so keys and mentions agree.
/// The status line of a CTCP request (`\x01VERSION\x01`) or, for a notice, of a CTCP reply.
/// None when the text is not CTCP. ACTION never gets here: the client makes it an action.
fn ctcp_line(text: &str, is_notice: bool) -> Option<String> {
    let body = text.strip_prefix('\u{1}')?;
    let body = body.strip_suffix('\u{1}').unwrap_or(body).trim();
    if body.is_empty() {
        return None;
    }
    if !is_notice {
        return Some(format!("CTCP {body}"));
    }
    Some(match body.split_once(' ') {
        Some((command, rest)) => format!("CTCP {command} reply: {rest}"),
        None => format!("CTCP {body} reply"),
    })
}

fn mentions_nick(text: &str, nick: &str) -> bool {
    if nick.is_empty() {
        return false;
    }
    let lower_text = text.to_lowercase();
    let lower_nick = nick.to_lowercase();
    lower_text.match_indices(&lower_nick).any(|(at, _)| {
        let before = lower_text[..at].chars().next_back();
        let after = lower_text[at + lower_nick.len()..].chars().next();
        !before.is_some_and(is_nick_char) && !after.is_some_and(is_nick_char)
    })
}

#[cfg(test)]
mod mention_tests {
    use super::mentions_nick;

    #[test]
    fn a_nick_mentions_only_as_a_whole_word() {
        assert!(mentions_nick("hi al!", "al"));
        assert!(mentions_nick("Alice: hello", "alice"));
        assert!(!mentions_nick("alpha beta", "al"));
        assert!(!mentions_nick("need a sec", "ed"));
        assert!(!mentions_nick("[al]x", "al"));
        assert!(!mentions_nick("hello", ""));
    }
}

#[cfg(test)]
mod query_focus_tests {
    use super::AppState;
    use crate::connection::IrcEvent;

    fn msg(network: &str, sender: &str, target: &str, text: &str) -> IrcEvent {
        IrcEvent::Message {
            network: network.to_string(),
            sender: sender.to_string(),
            sender_host: None,
            sender_address: None,
            target: target.to_string(),
            text: text.to_string(),
            spans: Vec::new(),
            is_notice: false,
            is_action: false,
            is_encrypted: false,
            timestamp: 1,
            msgid: None,
            reply_to: None,
            is_bot: false,
        }
    }

    #[test]
    fn incoming_new_query_focuses_by_default_but_only_when_newly_opened() {
        let mut st = AppState::default();
        st.ensure_network("n1").nick = "Me".into();
        st.ensure_network("n2").nick = "Me".into();
        st.active_network = Some("n1".into());
        st.networks.get_mut("n1").unwrap().active_buffer = "status".into();

        // First incoming message from Alice on n2 opens and focuses her query.
        st.handle_event(&msg("n2", "Alice", "Me", "hi"));
        assert_eq!(st.active_network.as_deref(), Some("n2"));
        assert_eq!(st.networks["n2"].active_buffer, "alice");
        assert_eq!(st.networks["n2"].buffers["alice"].unread_count, 0);

        // User switches back to status; a second message in the already-open query keeps focus.
        st.networks.get_mut("n2").unwrap().active_buffer = "status".into();
        st.handle_event(&msg("n2", "Alice", "Me", "still there?"));
        assert_eq!(st.networks["n2"].active_buffer, "status");
        assert_eq!(st.networks["n2"].buffers["alice"].unread_count, 1);
    }

    #[test]
    fn incoming_new_query_stays_in_background_when_option_is_off() {
        let mut st = AppState::default();
        st.set_focus_new_query(false);
        st.ensure_network("n1").nick = "Me".into();
        st.active_network = Some("n1".into());
        st.networks.get_mut("n1").unwrap().active_buffer = "status".into();

        st.handle_event(&msg("n1", "Bob", "Me", "hi"));
        assert_eq!(st.networks["n1"].active_buffer, "status");
        assert_eq!(st.networks["n1"].buffers["bob"].unread_count, 1);
    }

    fn rule(mask: &str, network: Option<&str>) -> super::IgnoreRule {
        super::IgnoreRule { mask: mask.into(), network: network.map(str::to_string) }
    }

    #[test]
    fn ignore_masks_match_like_the_ui() {
        let mut st = AppState::default();
        st.ensure_network("Net").nick = "Me".into();
        let mut hit = |mask: &str, network: Option<&str>, nick: &str, host: Option<&str>| {
            st.set_ignore_rules(vec![rule(mask, network)]);
            st.is_ignored("Net", nick, host)
        };
        assert!(hit("BOB", None, "Bob", None));
        assert!(!hit("bob", None, "Bobby", None));
        assert!(hit("bo?*", None, "Bobby", None));
        assert!(hit("*!*@*.Example.net", None, "Bob", Some("Host.EXAMPLE.net")));
        assert!(!hit("*!*@*.example.net", None, "Bob", Some("192.0.2.1")));
        assert!(!hit("*!*@*.example.net", None, "Bob", None));
        assert!(hit("bob!*@*", None, "Bob", None));
        assert!(hit("bob", Some("nET"), "Bob", None));
        assert!(hit("bob", Some("*"), "Bob", None));
        assert!(!hit("bob", Some("other"), "Bob", None));
        assert!(!hit("", None, "Bob", None));
        // Only `*` and `?` are wildcards.
        assert!(hit("[b]{o}^|\\&", None, "[B]{o}^|\\&", None));
        assert!(!hit("[bob]", None, "b", None));
        assert!(!hit("&", None, "Bob", None));
        assert!(!hit("b.b", None, "bob", None));
        // Our own lines never count as ignored.
        assert!(!hit("*", None, "me", None));

        st.set_ignore_rules((0..2000).map(|_| rule("bob", None)).chain([rule(&"x".repeat(5000), None)]).collect());
        assert_eq!(st.ignore_rules.len(), super::MAX_IGNORE_RULES);
    }

    #[test]
    fn an_ignored_sender_raises_no_badge_and_takes_no_focus() {
        let mut st = AppState::default();
        st.ensure_network("n1").nick = "Me".into();
        st.active_network = Some("n1".into());
        st.set_ignore_rules(vec![rule("[Bob]", None)]);
        let counts = |st: &AppState, key: &str| {
            let b = &st.networks["n1"].buffers[key];
            (b.messages.len(), b.unread_count, b.highlight_count)
        };
        // Stored, but the new window stays in the background.
        st.handle_event(&msg("n1", "[Bob]", "Me", "Me: hi"));
        assert_eq!(st.networks["n1"].active_buffer, "status");
        assert_eq!(counts(&st, "[bob]"), (1, 0, 0));
        st.handle_event(&msg("n1", "[Bob]", "#c", "Me: hi"));
        st.handle_event(&msg("n1", "Alice", "#c", "Me: hi"));
        assert_eq!(counts(&st, "#c"), (2, 1, 1));
        // A read marker counts again, still without the ignored line.
        st.networks.get_mut("n1").unwrap().buffers.get_mut("#c").unwrap().last_read_ts = 0;
        for m in &mut st.networks.get_mut("n1").unwrap().buffers.get_mut("#c").unwrap().messages {
            m.timestamp = 10;
        }
        st.handle_event(&IrcEvent::ReadMarker { network: "n1".into(), target: "#c".into(), timestamp: 5 });
        assert_eq!(counts(&st, "#c"), (2, 1, 1));

        // Lines the server replays.
        let replay = |st: &mut AppState, at: u64| {
            let items = ["[Bob]", "Alice"].map(|sender| {
                let line = serde_json::json!({ "sender": sender, "target": "#c", "text": "Me: missed", "timestamp": at });
                serde_json::from_value(line).unwrap()
            });
            st.handle_event(&IrcEvent::HistoryBatch { network: "n1".into(), target: "#c".into(), items: items.into(), end_of_history: false });
        };
        replay(&mut st, 100_000);
        assert_eq!(counts(&st, "#c"), (4, 2, 2));

        // Not ignored any more: both ways count again.
        st.set_ignore_rules(Vec::new());
        replay(&mut st, 200_000);
        assert_eq!(counts(&st, "#c"), (6, 4, 4));
        st.handle_event(&msg("n1", "[Bob]", "#c", "Me: hi"));
        assert_eq!(counts(&st, "#c"), (7, 5, 5));
    }

    #[test]
    fn last_window_of_a_network_that_is_not_shown_counts_unread() {
        let mut st = AppState::default();
        st.ensure_network("n1").nick = "Me".into();
        st.ensure_network("n2").nick = "Me".into();
        st.active_network = Some("n2".into());
        st.handle_event(&msg("n2", "Alice", "Me", "hi"));
        assert_eq!(st.networks["n2"].active_buffer, "alice");

        // The user looks at the other network; n2 still remembers the query.
        st.active_network = Some("n1".into());
        st.handle_event(&msg("n2", "Alice", "Me", "Me: still there?"));
        let buf = &st.networks["n2"].buffers["alice"];
        assert_eq!((buf.unread_count, buf.highlight_count), (1, 1));

        // Back on n2 the query is the shown window, so nothing more is counted.
        st.active_network = Some("n2".into());
        st.handle_event(&msg("n2", "Alice", "Me", "again"));
        assert_eq!(st.networks["n2"].buffers["alice"].unread_count, 1);
    }

    #[test]
    fn incoming_new_queries_stay_unread_when_window_is_unfocused() {
        let mut st = AppState::default();
        st.ensure_network("n1").nick = "Me".into();
        st.active_network = Some("n1".into());
        st.networks.get_mut("n1").unwrap().active_buffer = "status".into();
        st.set_window_focused(false);

        st.handle_event(&msg("n1", "Alice", "Me", "hi"));
        st.handle_event(&msg("n1", "Bob", "Me", "yo"));
        assert_eq!(st.networks["n1"].active_buffer, "status");
        assert_eq!(st.networks["n1"].buffers["alice"].unread_count, 1);
        assert_eq!(st.networks["n1"].buffers["bob"].unread_count, 1);
    }

    #[test]
    fn generic_nowaway_marker_does_not_overwrite_explicit_away_reason() {
        let mut st = AppState::default();
        st.ensure_network("n1").nick = "Me".into();
        st.handle_event(&IrcEvent::Join { network: "n1".into(), channel: "#c".into(), nick: "Me".into(), host: None, address: None });
        st.handle_event(&IrcEvent::UserAway { network: "n1".into(), nick: "Me".into(), away: Some("Lunch".into()) });
        st.handle_event(&IrcEvent::UserAway { network: "n1".into(), nick: "Me".into(), away: Some("*".into()) });
        assert_eq!(st.networks["n1"].buffers["#c"].users["me"].away.as_deref(), Some("Lunch"));
        st.handle_event(&IrcEvent::UserAway { network: "n1".into(), nick: "Me".into(), away: None });
        assert_eq!(st.networks["n1"].buffers["#c"].users["me"].away, None);
    }

    #[test]
    fn echo_timestamp_updates_without_requiring_msgid() {
        let mut st = AppState::default();
        st.ensure_network("n1").nick = "Me".into();
        st.handle_event(&IrcEvent::Message {
            network: "n1".into(),
            target: "#c".into(),
            sender: "Me".into(),
            text: "!ping".into(),
            spans: Vec::new(),
            is_notice: false,
            is_action: false,
            is_encrypted: false,
            timestamp: 2000,
            sender_host: None,
            sender_address: None,
            msgid: None,
            reply_to: None,
            is_bot: false,
        });
        st.handle_event(&IrcEvent::EchoMsgId {
            network: "n1".into(),
            target: "#c".into(),
            text: "!ping".into(),
            msgid: String::new(),
            timestamp: 1400,
        });
        let msg = st.networks["n1"].buffers["#c"].messages.back().unwrap();
        assert_eq!(msg.timestamp, 1400);
        assert_eq!(msg.msgid, None);
    }
}

#[cfg(test)]
mod ircv3_tests {
    use super::{AppState, HistoryItem, MAX_BUFFER_MESSAGES};
    use crate::connection::IrcEvent;
    use crate::state::ChatMessage;
    use std::collections::BTreeMap;

    #[test]
    fn reactions_are_bounded_and_case_insensitive() {
        let mut m = super::ChatMessage::default();
        assert!(!m.add_reaction(&"x".repeat(65), "nick"));
        assert!(m.add_reaction("a", "Alice"));
        assert!(!m.add_reaction("a", "ALICE"));
        for i in 1..16 { assert!(m.add_reaction(&i.to_string(), "Alice")); }
        assert!(!m.add_reaction("extra", "Alice"));
        for i in 0..100 { m.add_reaction("a", &format!("n{i}")); }
        assert_eq!(m.reactions["a"].len(), 64);
        for i in 0..100 { m.add_reaction("1", &format!("{i:0128}")); }
        assert!(m.reactions["1"].len() < 33);
    }

    #[test]
    fn typing_and_monitor_changes_reach_the_ui_and_end_with_the_connection() {
        let mut st = AppState::default();
        st.ensure_network("net").nick = "Me".into();
        st.handle_event(&IrcEvent::Join { network: "net".into(), channel: "#room".into(), nick: "Alice".into(), host: None, address: None });
        let typing = |status: &str| IrcEvent::Typing {
            network: "net".into(), target: "#room".into(), nick: "Alice".into(), status: status.into(), timestamp: 0,
        };
        let online = || IrcEvent::MonitorOnline { network: "net".into(), targets: vec!["Bob".into()] };
        // Who types in #room and who is online in the next snapshot; None when there is none.
        fn sync(st: &mut AppState) -> Option<(usize, usize)> {
            let seen = Some(st.revision);
            let net = st.ui_snapshot_if_changed(false, seen)?.networks.remove("net").unwrap();
            Some((net.buffers["#room"].typing.len(), net.monitor_online.len()))
        }
        assert_eq!(sync(&mut st), Some((0, 0)));

        st.handle_event(&typing("active"));
        assert_eq!(sync(&mut st), Some((1, 0)));
        st.handle_event(&online());
        assert_eq!(sync(&mut st), Some((1, 1)));
        // Already known to be online: nothing new to show.
        st.handle_event(&online());
        assert_eq!(sync(&mut st), None);
        st.handle_event(&typing("done"));
        assert_eq!(sync(&mut st), Some((0, 1)));
        st.handle_event(&typing("done"));
        assert_eq!(sync(&mut st), None);
        st.handle_event(&IrcEvent::MonitorOffline { network: "net".into(), targets: vec!["bob".into()] });
        assert_eq!(sync(&mut st), Some((0, 0)));

        st.handle_event(&typing("active"));
        st.handle_event(&online());
        st.handle_event(&IrcEvent::Disconnected { network: "net".into(), reason: "gone".into() });
        assert!(st.networks["net"].buffers["#room"].typing.is_empty());
        assert!(st.networks["net"].monitor_online.is_empty());
    }

    #[test]
    fn ircv3_message_tags_typing_reaction_and_chghost() {
        let mut st = AppState::default();
        st.ensure_network("net").nick = "Me".into();
        st.handle_event(&IrcEvent::Capabilities {
            network: "net".into(),
            caps: vec!["message-tags".into(), "chathistory".into()],
        });
        assert_eq!(st.networks["net"].caps, vec!["message-tags", "chathistory"]);

        st.handle_event(&IrcEvent::Join {
            network: "net".into(),
            channel: "#room".into(),
            nick: "Alice".into(),
            host: Some("old.host".into()),
            address: None,
        });

        st.handle_event(&IrcEvent::Typing {
            network: "net".into(),
            target: "#room".into(),
            nick: "Alice".into(),
            status: "active".into(),
            timestamp: 10,
        });
        assert!(st.networks["net"].buffers["#room"].typing.contains_key("Alice"));

        // Incoming message clears typing for sender and records msgid/reply_to/is_bot
        st.handle_event(&IrcEvent::Message {
            network: "net".into(),
            target: "#room".into(),
            sender: "Alice".into(),
            text: "hello!".into(),
            spans: Vec::new(),
            is_notice: false,
            is_action: false,
            is_encrypted: false,
            timestamp: 20,
            sender_host: None,
            sender_address: None,
            msgid: Some("msg-1".into()),
            reply_to: Some("msg-0".into()),
            is_bot: true,
        });
        let buf = &st.networks["net"].buffers["#room"];
        assert!(buf.typing.is_empty());
        let m = buf.messages.back().unwrap();
        assert_eq!(m.msgid.as_deref(), Some("msg-1"));
        assert_eq!(m.reply_to.as_deref(), Some("msg-0"));
        assert!(m.is_bot);

        let seen = st.ui_snapshot_delta(true).revision;
        // Reaction attaches to msgid
        st.handle_event(&IrcEvent::Reaction {
            network: "net".into(),
            target: "#room".into(),
            nick: "Bob".into(),
            emoji: "👍".into(),
            reply_to: "msg-1".into(),
            timestamp: 25,
        });
        assert_eq!(
            st.networks["net"].buffers["#room"].messages.back().unwrap().reactions.get("👍"),
            Some(&vec!["Bob".to_string()])
        );

        let delta = st.ui_snapshot_if_changed(false, Some(seen)).unwrap();
        let updated = &delta.networks["net"].buffers["#room"];
        assert_eq!(updated.messages_mode, "same");
        assert_eq!(updated.message_updates.len(), 1);
        assert_eq!(updated.message_updates[0].msgid.as_deref(), Some("msg-1"));
        assert!(st.ui_snapshot_delta(false).networks["net"].buffers["#room"].message_updates.is_empty());

        // CHGHOST updates user host
        st.handle_event(&IrcEvent::ChgHost {
            network: "net".into(),
            nick: "Alice".into(),
            user: "alice".into(),
            host: "new.vhost".into(),
        });
        assert_eq!(
            st.networks["net"].buffers["#room"].users["alice"].host.as_deref(),
            Some("new.vhost")
        );

        // MONITOR online / offline updates monitor_online
        st.handle_event(&IrcEvent::MonitorOnline {
            network: "net".into(),
            targets: vec!["Alice".into(), "Charlie".into()],
        });
        assert_eq!(st.networks["net"].monitor_online, vec!["Alice", "Charlie"]);
        st.handle_event(&IrcEvent::MonitorOffline {
            network: "net".into(),
            targets: vec!["alice".into()],
        });
        assert_eq!(st.networks["net"].monitor_online, vec!["Charlie"]);
    }

    fn history_room(lines: &[(&str, u64, Option<&str>, bool)]) -> AppState {
        let mut st = AppState::new();
        st.handle_event(&IrcEvent::Connected { network: "net".into(), server: "irc.test".into() });
        join_room(&mut st);
        let room = st.networks.get_mut("net").unwrap().buffers.get_mut("#room").unwrap();
        room.messages.clear();
        for (i, (text, timestamp, msgid, from_log)) in lines.iter().enumerate() {
            room.push_message(ChatMessage {
                id: 1000 + i as u64,
                sender: "Alice".into(),
                text: text.to_string(),
                timestamp: *timestamp,
                msgid: msgid.map(str::to_string),
                from_log: *from_log,
                ..Default::default()
            });
        }
        st.next_msg_id = 10_000;
        st
    }

    fn join_room(st: &mut AppState) {
        st.handle_event(&IrcEvent::Join {
            network: "net".into(), channel: "#room".into(), nick: "FerricUser".into(), host: None, address: None,
        });
    }

    fn history(st: &mut AppState, lines: &[(String, u64, String)]) {
        let items = lines.iter().map(|(text, timestamp, msgid)| HistoryItem {
            sender: "Alice".into(), target: "#room".into(), text: text.clone(), timestamp: *timestamp,
            msgid: Some(msgid.clone()), is_notice: false, is_action: false, is_encrypted: false,
            sender_host: None, reply_to: None, is_bot: false, is_oper: false,
            reactions: BTreeMap::new(), redacted: false, redact_reason: None,
        }).collect();
        st.handle_event(&IrcEvent::HistoryBatch { network: "net".into(), target: "#room".into(), items, end_of_history: false });
    }

    #[test]
    fn server_history_does_not_repeat_lines_from_the_log_or_our_own_multiline_message() {
        let mut st = history_room(&[("hi", 101_000, None, true), ("a b", 102_000, None, true), ("lol", 103_000, Some("m3"), false)]);
        history(&mut st, &[
            ("hi".into(), 99_800, "m1".into()),
            ("a\nb".into(), 102_400, "m2".into()),
            ("lol".into(), 103_000, "m3".into()),
            // Said twice within a second: two messages, not one.
            ("lol".into(), 103_500, "m4".into()),
        ]);
        let got: Vec<_> = st.networks["net"].buffers["#room"].messages.iter().map(|m| (m.text.as_str(), m.msgid.as_deref().unwrap())).collect();
        assert_eq!(got, [("hi", "m1"), ("a b", "m2"), ("lol", "m3"), ("lol", "m4")]);
    }

    #[test]
    fn older_history_leaves_no_gap_in_a_full_window() {
        let lines: Vec<(String, u64, String)> = (0..MAX_BUFFER_MESSAGES as u64 - 10)
            .map(|i| (format!("new {i}"), 1_000_000 + i * 10_000, format!("n{i}"))).collect();
        let mut st = history_room(&[]);
        history(&mut st, &lines);
        let older: Vec<(String, u64, String)> = (0..50).map(|i| (format!("old {i}"), 1_000 + i * 10_000, format!("o{i}"))).collect();
        history(&mut st, &older);
        let msgs = &st.networks["net"].buffers["#room"].messages;
        assert_eq!(msgs.len(), MAX_BUFFER_MESSAGES);
        let around: Vec<&str> = msgs.iter().skip(8).take(4).map(|m| m.text.as_str()).collect();
        assert_eq!(around, ["old 48", "old 49", "new 0", "new 1"]);
    }

    #[test]
    fn a_reconnect_asks_for_the_history_again() {
        let mut st = history_room(&[]);
        history(&mut st, &[]);
        assert!(st.networks["net"].buffers["#room"].history_loaded);
        st.handle_event(&IrcEvent::Disconnected { network: "net".into(), reason: "gone".into() });
        st.handle_event(&IrcEvent::Connected { network: "net".into(), server: "irc.test".into() });
        join_room(&mut st);
        assert!(!st.networks["net"].buffers["#room"].history_loaded);
    }

    #[test]
    fn ircv3_history_redaction_read_marker_metadata_rename_and_bouncer() {
        let mut st = AppState::new();
        st.handle_event(&IrcEvent::Connected { network: "net".into(), server: "irc.test".into() });
        st.handle_event(&IrcEvent::Join {
            network: "net".into(),
            channel: "#room".into(),
            nick: "FerricUser".into(),
            host: None,
            address: None,
        });
        st.handle_event(&IrcEvent::Message {
            network: "net".into(),
            target: "#room".into(),
            sender: "Alice".into(),
            text: "live line".into(),
            spans: Vec::new(),
            is_notice: false,
            is_action: false,
            is_encrypted: false,
            timestamp: 2_000,
            sender_host: None,
            sender_address: None,
            msgid: Some("m-live".into()),
            reply_to: None,
            is_bot: false,
        });
        // HistoryBatch prepends older history & deduplicates m-live.
        st.handle_event(&IrcEvent::HistoryBatch {
            network: "net".into(),
            target: "#room".into(),
            end_of_history: true,
            items: vec![
                crate::connection::HistoryItem {
                    sender: "Bob".into(),
                    target: "#room".into(),
                    text: "older".into(),
                    is_notice: false,
                    is_action: false,
                    is_encrypted: false,
                    timestamp: 1_000,
                    sender_host: None,
                    msgid: Some("m-old".into()),
                    reply_to: None,
                    is_bot: false,
                    is_oper: false,
                    reactions: BTreeMap::new(),
                    redacted: false,
                    redact_reason: None,
                },
                crate::connection::HistoryItem {
                    sender: "Alice".into(),
                    target: "#room".into(),
                    text: "live line".into(),
                    is_notice: false,
                    is_action: false,
                    is_encrypted: false,
                    timestamp: 2_000,
                    sender_host: None,
                    msgid: Some("m-live".into()),
                    reply_to: None,
                    is_bot: false,
                    is_oper: false,
                    reactions: BTreeMap::new(),
                    redacted: false,
                    redact_reason: None,
                },
            ],
        });
        let msgs = &st.networks["net"].buffers["#room"].messages;
        assert_eq!(msgs.iter().filter(|m| m.msgid.is_some()).count(), 2);
        let msgid_texts: Vec<&str> = msgs.iter().filter(|m| m.msgid.is_some()).map(|m| m.text.as_str()).collect();
        assert_eq!(msgid_texts, vec!["older", "live line"]);
        assert!(st.networks["net"].buffers["#room"].history_exhausted);

        // Redact m-old.
        st.handle_event(&IrcEvent::Redacted {
            network: "net".into(),
            target: "#room".into(),
            msgid: "m-old".into(),
            sender: "Bob".into(),
            reason: Some("typo".into()),
        });
        assert!(st.networks["net"].buffers["#room"].messages.iter().find(|m| m.msgid.as_deref() == Some("m-old")).unwrap().redacted);

        // ReadMarker clears unread count when past newest message.
        st.networks.get_mut("net").unwrap().buffers.get_mut("#room").unwrap().unread_count = 3;
        st.handle_event(&IrcEvent::ReadMarker { network: "net".into(), target: "#room".into(), timestamp: 2_000 });
        assert_eq!(st.networks["net"].buffers["#room"].unread_count, 0);

        // Metadata display-name + color validation.
        st.handle_event(&IrcEvent::Metadata { network: "net".into(), target: "Alice".into(), key: "display-name".into(), value: Some("Alice Cooper".into()) });
        st.handle_event(&IrcEvent::Metadata { network: "net".into(), target: "Alice".into(), key: "color".into(), value: Some("javascript:bad".into()) });
        assert_eq!(st.networks["net"].metadata["alice"].display_name.as_deref(), Some("Alice Cooper"));
        assert_eq!(st.networks["net"].metadata["alice"].color, None);

        // ChannelRename moves buffer & active_buffer cleanly.
        st.networks.get_mut("net").unwrap().active_buffer = "#room".into();
        st.handle_event(&IrcEvent::ChannelRename {
            network: "net".into(),
            old_name: "#room".into(),
            new_name: "#renamed".into(),
            by: Some("Alice".into()),
            reason: None,
        });
        assert!(!st.networks["net"].buffers.contains_key("#room"));
        assert_eq!(st.networks["net"].active_buffer, "#renamed");

        // BouncerNetwork tracks add and removal.
        let mut attrs = BTreeMap::new();
        attrs.insert("name".into(), "Libera".into());
        st.handle_event(&IrcEvent::BouncerNetwork { network: "net".into(), netid: "7".into(), removed: false, attrs });
        assert_eq!(st.networks["net"].bouncer_networks["7"]["name"], "Libera");
        st.handle_event(&IrcEvent::BouncerNetwork { network: "net".into(), netid: "7".into(), removed: true, attrs: BTreeMap::new() });
        assert!(!st.networks["net"].bouncer_networks.contains_key("7"));
    }
}
