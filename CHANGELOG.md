# Changelog

All notable changes to Ferric are documented in this file.

## [Unreleased]

### Changed

- The font dialog lists the fonts that are installed, including common Linux fonts. A chosen font that is missing is marked.
- Light text on a dark background is a little bolder on Linux, where the web view draws it thin and pale.

### Fixed

- The default font also applies to the channel list, nick list and input line in Modern and Nachtglas.
- A DH1080 key exchange that you start also works when the other side answers in ECB mode. Ferric kept the old key before, and the messages were unreadable. It says when an ECB key replaces a CBC key.
- When the other side answers a key exchange twice (two FiSH scripts), Ferric uses the last answer and says so.
- `/keyx` follows the "CBC key exchange" switch of the nick, like the menu does.

## [0.6.9] - 2027-01-01

### Added

- `build-windows.sh` builds the Windows zip and `setup.exe` on Linux.

### Changed

- The Windows packages on GitLab are the zip and the `setup.exe`. The MSI comes from GitHub only.

### Fixed

- `/PERF` says that long tasks and long frames are not measurable where the web view does not report them (Linux), instead of "none".
- The news ticker runs again on Linux without a GPU when the options are set to scrolling.
- New chat lines draw more than twice as fast with Nachtglas on Linux without a GPU, so the ticker no longer halts at every line. The chat pane has no soft shadow there.

## [0.6.8] - 2026-12-31

### Changed

- Linux without a GPU (virtual machines, xrdp): Ferric detects this at the start and turns off the accelerated compositing that kept several CPU cores busy. The news ticker and the attention pulse stand still there.
- The attention pulse in the channel list switches between its two colors instead of fading, which needs far fewer redraws.
- Opening a large channel lays out only the nicks in view.

### Fixed

- Nachtglas scrolls smoothly again on Linux without a GPU (virtual machines, xrdp): the glass pictures are drawn once at window size instead of being scaled and blended on every scroll step.
- The Nachtglas blur slider works on Linux, where the web view cannot blur pictures by itself.
- A notice line adds its own row instead of redrawing the whole log.
- The flyouts of the logo menu stay open while the pointer moves into them.
- `/PERF` shows its CPU probe in release builds and counts the click towards the channel switch.

## [0.6.7] - 2026-12-29

### Changed

- Enabled "Cancel away on activity" by default (migrated once from earlier saved configs; turning it off afterwards persists).

### Fixed

- Clicking or sending in Ferric now clears server-reported away status even after a restart or when set from another client, with a 10-second per-network cooldown.
- Arrow keys no longer overwrite or wipe multiline drafts, selections, or fresh single-line drafts, and history recall resizes the input box cleanly.

## [0.6.6] - 2026-12-27

### Fixed

- Semantic status colors and contrast across all 7 themes: Nachtglas online indicators are green instead of peach, Modern and Nachtglas disconnected network LEDs are red, primary buttons in dialogs outside `#app` keep dark readable text, address book lists follow light themes, and error texts, badges, rank indicators and monitor dots meet readable contrast in light and dark themes.
- Preserved authoritative message arrival order on window switch and synced echo `server-time` timestamps even without a `msgid`.
- Fixed an async close race that could block reopening IRCv3 dialogs immediately after closing them.

## [0.6.5] - 2026-12-25

### Added

- A network that goes offline without your doing shows a bar with **Reconnect now**, and its entry in the channel list is marked.
- The topic editor has the emoji picker.

### Changed

- Linux: the release archive is built on Debian 12, so it also starts on systems with an older glibc (2.36 or newer).
- Linux: `build-linux.sh --install` puts Ferric into its own folder, `~/.local/share/ferric`, and moves the data of an earlier install there without overwriting anything. The menu entry no longer claims `irc://` links, which Ferric does not open.

### Fixed

- Dead connections are noticed and retried. A server that could not be reached at the first try is retried as well; a certificate that is refused ends the tries.
- A burst of lines from a server no longer drops messages, neither in the window nor in the log: Ferric reads more slowly instead, and the log is written in blocks.
- A reconnect without readable FiSH keys no longer sends encrypted channels in plain text. It waits for the keys and says why.
- Setting, removing or forgetting the master password removes the old plain-text passwords and keys from the unused parts of `ferric.db`. An existing database is cleaned once at the next start. Older copies of the file are not touched.
- Your own lines are kept in the log when they only contain a word such as "pass" or "oper". Lines to services, bouncer modules and the status window are never logged.
- Ignored users raise no unread or highlight count, and a private message from them no longer takes the focus.
- Typing notices and the online status of watched nicks show at once and end with the connection.
- The search ignores case for umlauts and other letters outside ASCII.
- A command that could not be sent shows the reason instead of doing nothing.
- Your own news feed list survives a restart, whatever it holds.
- Address book: the e-mail and website buttons work, and an unusable address is explained.
- Linux: Ferric no longer ends when the tray library is missing, and it hides the window only while the desktop shows the tray icon. Under Wayland the option says that it cannot work.
- Linux: database, logs, notes and pinned certificates can be read by their owner only.
- Linux: `DISPLAY` with a host name is accepted, dragging no longer selects interface text, and with NVIDIA on Wayland the setting against "Error 71" is made by itself.

### Removed

- Unused styles, functions and files, and the unused command for a single FiSH key.

## [0.6.4] - 2026-12-23

### Added

- Auto-away: Options can set you away after a chosen idle time, with your own reason. Sending a message ends it. Off by default.
- Options: a search field finds settings across all pages and marks the matches.

### Fixed

- `/away` sends a reason of several words as one reason, and the server's away replies appear in the status window.
- FiSH: a long CBC message cut off by the IRC line limit shows the part that arrived, ending in "…", instead of an error.

## [0.6.3] - 2026-12-22

### Added

- Nachtglas: a slider under Options sets how strongly the background picture behind the panes is blurred, from sharp to stronger than before.
- Nachtglas: an own picture can be chosen as background (it is kept in `ferric.db`), and a second slider sets how dark the panes are.

### Changed

- Nachtglas: night mountains, forest, sea, stars, dunes, city and rain are now photos (CC0 and public domain) instead of drawn pictures. A saved choice stays.
- Modern styles: the version and the update mark stand by the icons on the left instead of next to the news ticker.

## [0.6.2] - 2026-12-22

### Fixed

- Confirmation questions did not wait: deleting a server or a color scheme, forgetting the master password, the `blow.ini` import, closing a network and Kill or G-line ran at once, without the question ever showing.
- Switching to a channel from a favourite or the search scrolls the channel list to it, so it is visible and marked.

## [0.6.1] - 2026-12-22

### Changed

- Settings and the address book are kept in `ferric.db` too, along with the pinned certificates and the list of scripts to load at start, so a copied database brings them along. What an earlier version had stored is taken over on the first start.

## [0.6.0] - 2026-12-22

### Added
- **Nachtglas** theme under Options → Themes: the Modern layout as dark glass over a night picture, with nine backgrounds under Options → Interface. The glass is blurred beforehand, so nothing is blurred while Ferric runs. It is always dark.
- The version number stands in the header, and a newer release is marked there with **Update available**. Ferric looks at start and every six hours; with an IRC proxy it does not look on its own.
- IRCv3, avatar and picture dialogs can be moved by their title.
- With Nachtglas: a nick that is away says so in the nick list, a window can be marked as read from its right-click menu, the unread line shows the time, and the title bar search groups its hits.

### Changed
- **Compact is the default view.** The normal view keeps the chat lines just as close as compact does.
- The column header of the chat log follows its own switch and also shows in compact view.
- Full Screen and Compact no longer exclude each other.

### Fixed
- Modern: the window’s close button no longer says “Close find”.
- The soju bouncer, profile and search dialogs were see-through in Classic and Fluent and stuck in the top left corner.
- A newer release found at start was announced in a box that did not show up.
- The chat stays at the newest line when the window gets smaller.

## [0.5.2] - 2026-12-20

### Fixed
- Channel and user `MODE` changes are shown in the channel window and status window.
- Scrollbars are wider (10 px on desktop, 16 px on touchscreens and Remote GUI sessions) with larger thumbs and `touch-action: pan-y` on the chat log.
- Image uploads validate file size (max 10 MB, direct GIF pass-through up to 512 KB) and dimensions (max 8192 × 8192 px) before reading, use object URLs with cleanup, and surface errors in the dialog or status notice.
- Modern avoids allocating a buffer array per network on every render.
- New incoming queries arriving while the window is unfocused or minimized (or multiple new queries in one burst) stay unread and keep blinking instead of stealing focus and clearing counts; Remote GUI keeps an accent colour on unread Modern query rows.
- Up/Down input history is now kept separately for each channel and query window instead of globally across all buffers.
- Context menu, FiSH (including DH1080 key exchange), and script menu actions return focus to the chat input when no modal or other field is active.
- `Cargo.lock` matches `crates/ferric-core/Cargo.toml` (`argon2 = "0.5.1"`).

## [0.5.1] - 2026-12-17

### Added
- **Nickname format** under Options → Chat → Channels and chats: keep the theme's look, show plain nicks, wrap them in round, square, curly or angle brackets, or write your own pattern with `{nick}` and a live preview. It applies to chat senders and `/me` actions.
- Custom nickname patterns take IRC formatting codes: `Ctrl+K` opens the colour index, `Ctrl+B` bold, `Ctrl+U` underline, `Ctrl+I` italic, `Ctrl+E` strikethrough, `Ctrl+O` reset.
- Address Book tab labels and switches are translated in German.

### Fixed
- The channel mode prefix stays outside the nickname format: `~Nick` shows as `~(Nick)`, not `(~Nick)`.
- Your own nick in chat uses the Address Book nick colour rules like the nick list; the own-message colour from the colour editor applies when nick colours are off.

## [0.5.0] - 2026-12-16

### Added
- Options dialog grouped by task (General, Chat, Connection). Cancel puts back the theme, language and nick list; OK saves the values shown.
- Colour editor for the main parts of the window (background, own and system messages, join, part, quit, topic, tree, lists, input boxes, accent). Changes show at once, and Cancel restores the previous colours. Each theme has its own accent colour.
- Modern: the news ticker runs across the title bar, from the server info to the topic actions.
- Modern: the title bar search finds nicks in every channel of every connected network.

### Changed
- Modern: menus in the logo panel open on hover. FiSH there flies out to the right, like the other menus.
- README: badges and a comparison table with other IRC clients.

### Fixed
- Check for updates reports its answer in the chat window. The result used to appear in a box that did not show.
- Modern ignored the address book's nick colours. Ranks and nicks without a mode now use them, white on dark and the theme text colour on light.
- Title bar search results were hidden under the chat log.
- Colour schemes: the Fluent and Modern panels keep the theme colours when only the chat background changes, and list texts follow the scheme.

## [0.4.1] - 2026-12-15

### Changed
- **Modern Fluent** has a new look modelled on Arke: its own title bar (menus and toolbar behind the logo, back and forward, search with `Ctrl+P`), a favourites grid (right-click a channel or nick to add it), and optional log column alignment (off by default). The server strip is off in Modern and is switched on under View → Server list; the other styles keep it on.
- A network's own icon (`005 ICON`) is no longer loaded by itself, because that shows your address to a host the network chose. Right-click the network in the rail to load it; it is then kept.
- A link preview loads its picture only from the site of the link. With an IRC proxy set up, link previews are off, because they would not use it.
- `+channel-context` is ignored: anyone could use it to make a private message appear in a channel.

### Fixed
- Rejected `DH1080_INIT` key offers no longer open a new query window.
- Link previews send a standard browser `User-Agent` and decode HTML numeric/named entities (such as `&#039;`).
- Global search returns the newest matches, not the oldest, and its sender and mention filters also apply to saved logs.
- Server history no longer repeats lines that are already shown from the log or that you sent as one multiline message.
- Loading older messages into a full window leaves no gap.
- Messages missed while disconnected are requested again after a reconnect.
- Every line of a FiSH-encrypted multiline message is decrypted, and multiline messages keep their line breaks.
- `/register` sends a password with spaces complete.

## [0.4.0] - 2026-12-14

### Added
- IRCv3 `BATCH` engine (`chathistory`, `draft/chathistory-targets`, nested `draft/multiline` + `multiline-concat`).
- Automatic `CHATHISTORY` loading on channel join and query open, with `Load more` paging and `draft/event-playback`.
- `draft/message-redaction` (`REDACT` / `/redact` and context-menu delete), `draft/read-marker` (`MARKREAD` + unread divider), and `+unreact`.
- Expanded `draft/metadata-2` (`display-name`, `color`, `status`, `pronouns`, `bot`, `homepage`, `avatar`) and `/setdisplay`, `/setstatus`, `/setpronouns`, `/setcolor`.
- `draft/channel-rename` (`RENAME` / `/rename`), `draft/pre-away`, `draft/account-registration` (`/register`, `/verify`), `draft/network-icon` (`005 ICON`), `soju.im/bouncer-networks` (`/bouncer`), `+channel-context`, and `oper` tag.
- Global search across all saved logs (**Ctrl+Shift+F** / `/search`) and opt-in SSRF-safe link, image, and YouTube previews.
- Updated `README.md` feature overview, shortcuts, and command reference.

### Fixed
- Unresolved `+reply` / `+draft/reply` references no longer display a raw `msgid` fallback when the original message is missing.
- Options that were shown but did nothing now work:
  - Connect: reconnect on/off, retry count and delay, perform on connect, invisible mode (+i), default port for `/server`.
  - IRC: skip the MOTD on connect, flash the taskbar on channel messages.
  - Messages: the quit message (also for `/quit` without a reason), and stripping colours or other codes from incoming messages (optionally only above a code count).
- A lost connection is now tried again as often as Options > Connect > Retry says (default 10), not a fixed 99 times.
- A program started by a Python script can no longer stop all Python scripts by printing.
- A dialog a Python script opens while loading closes when the script is unloaded.
- UnrealIRCd admin asks before Kill and G-line, and a G-line uses the user's real address instead of the cloaked host.
- UnrealIRCd admin: "Allow self-signed TLS" accepts any certificate only for this computer. For another server the certificate is remembered on first use, and a changed one is refused. `http://` is only allowed to this computer.
- The ZNC dialog no longer shows the password of a new user in its output.
- Ferric paces what it sends: the first five lines go at once, then one per second, so a pasted block no longer gets you disconnected for flooding. Server pings are still answered at once.
- An ignore by host now matches hosts written with capital letters.
- `/write -l` refuses a line number above 1,000,000 instead of filling memory.
- `/write` without switches appends the line instead of rewriting the whole file, and keeps working past 16 MB.
- With Options > IRC "Switch to new query window on incoming message" turned off, a new query no longer opens; it blinks like a reply.
- An RSS feed can no longer redirect to a name that resolves to a local or private address.
- A manual run of the GitHub release workflow builds the tag it names, not the branch it was started from.
- A blinking query is always listed at the top of the Modern Fluent sidebar, even when it shows no count.
- The Options dialog keeps the category list scrolled when you pick an entry near the bottom.
- A message in the window you last used on another network counts as unread again. It gets its badge and, for a query, its entry at the top of the sidebar.

## [0.3.1] - 2026-12-13

### Added
- The color dialog offers the theme default again. **Default** selects it and drops your saved scheme.
- **View → Server list** hides the server icons in Modern Fluent. The channel list then shows all networks.
- Modern Fluent lists queries with unread messages at the top of the sidebar.
- **Page Up** and **Page Down** scroll the chat while you type.

### Changed
- An unread query blinks until you open it.
- Compact channel rows in Modern Fluent sit closer together.
- Windows close by their buttons or **Escape**, no longer by a click beside them.
- Quick switch and the Unread button are gone from the Modern sidebar.
- Updated to Tauri 2.13.1 and refreshed other dependencies.

### Security
- A certificate that passes the public authority check is required again on later connects. Only other certificates are pinned by fingerprint.
- An incoming FiSH key offer replaces an existing key only while your own `/keyx` with that nick is waiting.
- Ferric warns when a server password or SASL login is sent without TLS.
- Turning off typing notifications now stops them on every path.

### Fixed
- Encrypted replies and multiline messages reach FiSH partners readable.
- A rejected multiline message stays in the input line so you can send it again.
- Reaction changes update older messages without reloading or losing history.
- Saved color schemes paint Fluent surfaces and reach the channel list and nick list.

## [0.3.0] - 2026-12-12

### Fixed
- Classic chat no longer flickers or jumps between messages when Windows animations are off or the system requests reduced motion.
- Switching channels keeps the newest messages in view, even when history and live updates overlap or arrive out of order.
- Changing the chat font or switching between normal and compact mode keeps the chat pinned if you were at the bottom.
- Server Manager tracks the latest saved revision so you can reorder servers, toggle automatic connections and edit entries without reloading the list.

## [0.2.9] - 2026-12-12

### Added
- **Avatars & Monograms**: Replaced pixel robot fallbacks with Discord-style colored initials monograms, added local avatar upload + interactive crop modal, and added independent **Show avatars in nick list** and **Show avatars in chat** toggles in **Options → Display**.
- **Custom Server Abbreviations**: Right-clicking a server icon without a custom image in the Modern rail lets you set or reset a custom 2–3 character abbreviation.
- **Optional Unread Counters**: Added **Show unread counter on server icons** and **Show unread counter in channel list** toggles under **Options → Display**.

### Fixed
- **Server Manager duplicate ZNC handling**: Copying, editing, reordering, or deleting servers that share the same host, port, and ident now keeps each server's individual network name, startup flag, and order intact across UI, SQLite store, and startup entries.
- **Prefix nick colors in Modern**: Restored configured Address Book / rank prefix colors (`~`, `&`, `@`, `%`, `+`) in Modern nicklists and chat rows.
- **Disabled active server view**: Turning off the active server in Server Manager now switches cleanly to an enabled server instead of leaving the sidebar stuck in All Networks view.
- **Modern UI hot-path performance**: Reused `#m-rail` DOM/image nodes across unread ticks, removed per-render layout reads in skyline drawing and unnecessary `JSON.stringify` / `listedBuffers` passes, delegated `.monitor-nick` double-click handling, guarded typing indicator DOM writes, and skipped chat cache clears on metadata avatar updates when chat avatars are off.

## [0.2.8] - 2026-12-12

### Performance
- Reuse unchanged nick lists and chat row signatures. Update visible avatars in batches and defer hidden-window avatar work until the window returns.
- Keep the last 2,000 messages per buffer in a ring so appending a line no longer shifts the entire history.

### Added
- **Automatic unlock** for the server database using Windows DPAPI or the Linux Secret Service keyring, with manual master password fallback.
- **Avatar controls** for chat and nick lists, colored initials, local image uploads and optional sharing of presets or HTTPS URLs on IRCv3 Metadata networks.
- **Modern Fluent workspace & avatars**: Added the `modern-fluent` workspace layout with server rail (`#m-rail`), skyline banner, nicklist rank groups, avatars (`avatars.js`/`avatar.rs`), custom server icons with interactive crop/zoom/rotate modal (`imageCropModal.js`), Discord-style pulsing red unread badges for queries, and `Modern Dark` / `Modern Light` color schemes in **Colors (`Alt+K`)**.

### Fixed
- Kept single-line compact IRC chat formatting in Modern **Normal** mode, fixed `#m-rail` click reliability during rapid unread updates via `mousedown` delegation, kept RSS ticker on the single top toolbar row, and ensured Colors (`Alt+K`) variables apply cleanly in Modern style.
- Queries routed into the active window (`event.kind === "query"`) now keep the sender nickname visible instead of rendering as nickless info lines.
- `log_incoming` now also logs `JOIN`, `PART`, `KICK`, `MODE`, `TOPIC`, `QUIT`, `NICK`, and `Error` events in addition to `PRIVMSG`/`NOTICE`/`ACTION`.

## [0.2.7] - 2026-12-10

### Added
- **Tools → ZNC Control Center…**: GUI panel for controlling ZNC bouncers over IRC (`*status`, `*controlpanel`, module management, channel `Attach`/`Detach`/`PlayBuffer`/`ClearBuffer`, server `Connect`/`Disconnect`/`Jump`, and live ZNC response log).
- **UnrealIRCd 6 / IRCv3 features & Emoji Picker**: Negotiates `account-tag`, `batch`, `labeled-response`, `draft/chathistory`, `chathistory`, `extended-monitor`, `standard-replies`, `draft/multiline`, `multiline`, and `UTF8ONLY`; adds a full Unicode Emoji Picker (`😀`, 1,914 emojis with category tabs & search), live `+typing` indicators (`TAGMSG`), `[BOT]` badges (`bot` tag), message replies (`+draft/reply`), emoji reactions (`+react` pills + context menu), `CHGHOST` vhost updates, `MONITOR` online buddy list (`/monitor`) + nicklist panel, `/setname`, `FAIL`/`WARN`/`NOTE` standard replies, `multiline` batch sending, `/history [count]`, and **Tools → UnrealIRCd Admin…** (JSON-RPC panel for Users/GeoIP/Reputation, Channels, Server Bans, and Raw RPC).

## [0.2.6] - 2026-12-10

### Added
- 16 clickable IRC color swatches (`00`–`15`) in the Address Book **Edit Nickname Color Rule** and **Highlight** color pickers.

### Fixed
- `/whois <nick>` now sends `WHOIS <args>` directly to the server without popping open the Address Book modal (opening Address Book → Whois only when `/whois` has no arguments), and `client.rs` forwards additional WHOIS numerics (`307`, `310`, `320`, `338`, `378`, `379`, `569`, `671`) instead of treating `569` as an error.
- `JOIN`, `PART`, and `QUIT` lines now include the user's `user@host` (vhost) when supplied by the server (`msg.joinAddress`, `msg.partAddress*`, `msg.quitAddress*` in English/German locales).
- Double-clicking completely empty chat space (above messages in short channels) now opens Channel Central without selecting adjacent text (`user-select: none` on `.messages-log`).
- Aligned fallback `NICK_COLOR_RULES` mode colors with Address Book defaults (`#ff0000` for `@` / `&`, `#00b5b5` for `%`, `#00fc00` for `+`).
- Eliminated scrolled-up chat text flicker and subpixel distortion when new messages update the scrollbar: removed overlapping `::after`/`background-attachment: local` composited layers and `* { scrollbar-width: thin }` override (letting `::-webkit-scrollbar` and `contain: content` isolate painting cleanly), and anchored `syncLogWindow` to the visible row's exact viewport position with half-overscan top-window hysteresis and integer-pixel spacer heights.

## [0.2.5] - 2026-12-09

### Added
- **Copy** button in Server Manager to duplicate an existing server entry (pre-fills host, port, TLS, password, nick, ident, real name, and network into a new entry).

### Changed
- Redesigned Server Manager layout to eliminate horizontal scrolling (`min(940px, 95vw)` width, fixed table columns with ellipsis tooltips, inline `TLS` badge, `↑`/`↓` order controls, and a balanced 4-row form).

### Fixed
- Double-clicking a word in chat selects and copies it without opening Channel Central; double-clicking empty chat space still opens Channel Central.
- Server Manager now refreshes the network name column immediately after saving a new or edited server's order.

## [0.2.4] - 2026-12-09

### Fixed
- Eliminated text smoothing flicker when scrolled up in chat as new messages arrive (`background-attachment: local`, opaque scrolling backing, and skipping unchanged spacer/`scrollTop` updates).
- Removed the left border bar on highlighted chat messages (`368dd70`).

## [0.2.3] - 2026-12-08

### Added
- Channel Central redesign: wider layout, underline tabs with list counts, multiline topic editor with live IRC color preview, formatting toolbar (`B`, `I`, `U`, `K`, reset), history reuse button, and `Ctrl+K`/`B`/`U`/`I`/`E`/`O` + `Enter` shortcuts.
- `/raw` now permits any IRC command verb (keeping CR/LF/NUL and length validation), and unknown script `/commands` are forwarded to the server as raw IRC lines.
- Extended `/PERF` telemetry with `get_buffer_history` phase timings, Long Animation Frame script attribution, and log resize rebuild timings.

### Fixed
- Centered channel topic text in the topic bar.
- Double-clicking anywhere in non-interactive parts of the chat log opens Channel Central.
- Kept focus in the chat input box across channel switches, backend buffer changes, and window focus.

## [0.2.2] - 2026-12-05

### Added
- `/play` command and **Play Central** queue window (`/playctrl`) for timed playback of text files and clipboard lines.
- **Options → IRC** switches wired to backend and UI, including **Switch to new query window on incoming message** (`queryFocusOnOpen`, enabled by default).
- README updates and FiSH menu screenshot (`413f41d`).

### Fixed
- Regex log search (`Ctrl+F`) now jumps reliably to off-screen matches, matches across formatting spans, and highlights the current row clearly.

## [0.2.1] - 2026-12-04

### Added
- FiSH 10 menubar, channel, query, and nick context menus, including per-query CBC key exchange (`DH1080`) and a virtualized message log window (`logWindow.js`).

### Fixed
- Incoming encrypted channel topics (`TOPIC` and `332` `RPL_TOPIC`) are now decrypted automatically when a channel key is set.
- Hardened local IP lookup for FiSH against proxy/SSRF pitfalls and capped cached log row heights at 4000 signatures.

## [0.2.0] - 2026-12-03

### Changed
- Omitted empty `BufferState` and `ChatMessage` fields in state snapshots for faster IPC syncs.

## [0.1.9] - 2026-12-02

### Added
- Windows MSI and NSIS (`setup.exe`) installers in release pipelines, plus **File → Check for updates…**.
- System file picker dialog for **Import blow.ini…** and automatic `blow.ini` mode detection from key prefixes.
- Auto-reconnect, automatic log reload on opening buffers (with whole-second timestamps), and in-app chat log search.
