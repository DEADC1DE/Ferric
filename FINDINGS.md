# Findings (Ferric)

Keep this current. Newest state wins; delete what turns out wrong. Max 100 lines; delete closed items.

## Options > IRC wired (2026-12-05, branch `feat/irc-options`, not deployed)
- Before: 17 of 20 IRC checkboxes were saved and never read. Now all but the four below are read by the backend (`IrcPrefs`, `set_irc_prefs`) or the UI.
- Backend: invite join, rejoin when kicked, rejoin on connect (open channels, not parted ones), keep open on kick/disconnect, show notice/CTCP/invite/query/away/whois in the active window. CTCP to us is a status line, never a query.
- UI: prefix own messages, WHOIS on query open, keep channels open on `/part`, address book reads WHOIS answers from the active window too.
- Removed 2026-12-05 (user decision): the checkboxes `queryMinimize`, `querySingleWindow`, `queryNotifyNicks`, `queryCopyMessages` are gone from Options > IRC, with their defaults and i18n keys. A saved file that still holds them loads and drops them on the next save. `queryMinimize` overlapped `queryFocusOnOpen` in the other session's uncommitted work.
- Defaults set to today's behaviour (decided 2026-12-05): keep channels open on kick/disconnect on, notice/CTCP/invite not in active, no invite auto-join, no WHOIS on query. Options saved before version 3 take these defaults once (`IRC_SWITCHES_RESET_IN_V3`).
- Tests: ferric-core 484, ferric-app 62, UI node 84, Playwright 50, lint, i18n, build clean.

## Repos, deploy, tests (2026-12-02)
- `ferric-gitlab` `main` is `2879fa8` plus the CI installer change (version 0.1.9, tag `v0.1.9`), pushed to origin (GitLab). Not deployed. Local tag `v0.1.7` was overwritten with origin's (approved 2026-12-02). This file lives in the repo root and is committed.
- FiSH key manager (`eba25a8`): `cbc:` in the key field selects CBC, `ecb:` or a bare key selects ECB. A prefix beats the dropdown on save. One Playwright test passed. Not deployed.
- Fish key field: a `cbc:` prefix selects CBC; a bare key is ECB while typing (ECB keys are stored bare). `0a98e74` kept the dropdown's mode instead, which was wrong; fixed in `b02ce10`, deployed as PID 9108. Not live-tested.
- `32c4b49` (log-read lines in whole seconds) and `eba25a8` (fish mode from prefix) are deployed. The two docs commits are not code.
- Import blow.ini (`df4ff17`, merged in `e8e4c49`): system open dialog (`dialog:allow-open`), ini filter, starts at the known blow.ini path. Cancel imports nothing. Language import still uses a typed path. Deployed, not live-tested.
- Tests at `1202dcf`: ferric-core 469, ferric-app 59, UI node 79, Playwright 33, lint, i18n, build clean.
- Deploy: `npm run build` in ui, `cargo build --release -p ferric-app`, stop `C:\Apps\Ferric\ferric-app.exe`, copy `target\release\ferric-app.exe`, compare SHA256, `Start-Process` with WorkingDirectory `C:\Apps\Ferric`, `git checkout -- crates/ferric-app/gen/schemas` if changed. Deploy only on user approval; it ends the IRC session.
- Deployed 2026-12-04 08:37 to `C:\Apps\Ferric\ferric-app.exe`: SHA256 `16F4FE9D…`, `b83790e` plus the uncommitted render window and the `/PERF` split of the slowest render. PID 924, window up. Previous exe (`E03DEF71…`, render window only) is in the session scratchpad for rollback. Startup telemetry 17:44:45 (no switches yet): JS heap 10.7 MB, DOM 1426 (48 log rows), sync 1.1/s, msgs render 11 ms, longest task 76 ms after sync. Switch numbers pending.
- Telemetry 2026-12-04 08:23 (same build, 14.5 h, 122 switches): worst switch 185 ms (113 ms long task inside it, history wait 168 ms), last switch 58 ms (click to draw 22 ms), long tasks 36 (max 648 ms). Max 648 ms is a render() called from sync, measured inside render(). Open: cause. Bench (5000 rows, selection from top to bottom, one sync; C:/dev/ferric-selection-bench.spec.js): render max 30 ms, not reproduced. The earlier trim (1962 to 201 rows) was the bench mock, which sent every snapshot as a replace. With the real same/append delta the rows and the selection stay (1963 rows, no removals). A replace only comes after a failed sync (needsFullSnapshot). Line 9 of /PERF now splits the slowest render (sidebar, msgs, nicklist, other; rows; selection). Needs a deploy to show in the app. Backend get_state max 72 ms, unexplained. Heap 14.2 MB, DOM 1923 with 107 log rows.

## Release installers (2026-12-02)
- Decided: installers are always built and listed on the release. Tag pipeline: `build-windows` runs `tauri build` in `crates/ferric-app` (MSI + NSIS); `package-release` uploads both to the generic package registry; `create-release` links them next to the zip and tar.gz.
- `@tauri-apps/cli` 2.12.6 is a pinned ui devDependency. Keep it equal to the `tauri` crate version in `Cargo.lock` (2.12.6).
- Local run of the same steps: exit 0, `Ferric_0.1.9_x64_en-US.msi` (8.61 MiB) and `Ferric_0.1.9_x64-setup.exe` (5.77 MiB). Not run on GitLab yet; the first real run is the next `v*` tag.
- Release `v0.1.9` has the MSI and setup.exe on the GitLab generic registry `ferric/v0.1.9/` (project id 66). MSI SHA256 `EB36E54F…`, setup.exe SHA256 `A141A2AA…`. Anonymous GET of the setup.exe is 401. GitHub `releases/latest` is `v0.1.9` (2026-12-02), not a prerelease. Public assets: `Ferric-v0.1.9-windows-x64.zip` and `Ferric-v0.1.9-linux-x64.tar.gz`. The GitHub release run that attached the exe, MSI and setup.exe finished OK.
- Update check: File → Check for updates, and once at start. Compares `CARGO_PKG_VERSION` with `releases/latest` and opens the zip or tar.gz. It does not install. Not deployed.
- WiX and NSIS download on the first bundle, so the runner needs internet. The `gitlab-runner` service on this PC runs as LocalSystem (shell executor). Not checked: whether `windows-ui` is this runner.
- Not checked: NSIS upgrade over an existing install; MSI upgrade over 0.1.8 (same UpgradeCode, untested).

## Open: channel switch (first visit)
- First visit after start waits for the `get_buffer_history` IPC and jumps once. Idea: prefetch on hover.
- Done 2026-12-03 (uncommitted): render window. `ui/src/utils/logWindow.js` plus spacers in `#messages-log`; rows kept per message, anchored on the row at the view top. Bench (2000 lines): cached switch 4-5 ms (was 31-44 ms); first visit draws once (no fill steps); scroll-up jitter 0 px. Ctrl+F searches every message and reveals the match. A selection keeps its rows until it is cleared. Not live-tested in the IRC app.
- Scroll-up jitter cause: the scroll anchor was a row not in the DOM, so its later height measurement moved the rendered rows. Fix: anchor clamped to rendered rows; scroll handler synchronous (a rAF delayed it past the test frame).
- Bench: C:/dev/ferric-switch-bench.spec.js, copy into ui/tests to run (remove the copy before commit).
- Constraints in code: `fullHistory` LRU (8 buffers) keeps scrollback. Rows outside the window are gone from the DOM, not from state. `overflow-anchor: none` on the log: the window does the anchoring.
- Sync cost is not the driver (~4 ms IPC, 0.3 ms JS). Heap and idle latency stayed flat over 3 h.
- Telemetry 2026-12-03 17:40, deployed build b83790e (SHA EDB6B1C0…, PID 2340 since 14:57, working set 68.7 MB): worst switch 284.6 ms (chillzone-DEADC0DE/#Paxxi5, fill steps 174 ms, top at 285 ms), longest task 144 ms after render, last switch 27.5 ms, JS heap 21.2 MB, 1692 DOM nodes (67 log rows), sync 6.3/s, 0.3 ms JS, 30.6 KB payload. Old fill code; the render window is not in it.
- 2026-12-03 research (source read): nhex (Tauri, IRC) emits each line as an event, renders all lines, no windowing. Simple IRC Client renders all rows, no windowing; its renderer talks to the server itself; keeps the first visible message in place when older ones load; pages history at 200 px. tunaDish (Tauri v2, LLM chat) pushes messages into a store and windows with react-virtuoso (overscan 600, increaseViewportBy top 400 / bottom 200). Element (Matrix web/Electron) pages events in 400s and unfills rows more than 6000 px beyond the view (debounced 200 ms). Ferric is the only one pulling snapshots; its UI cost there is ~2 ms/s. Sync stays; the log gets a window.

- 2026-12-03 Linux engine research (web, not measured here): Tauri 2 uses WebKitGTK's GTK3 port, scrolling capped near 60 fps on a 120 Hz screen (blog 2026-11-10); NVIDIA/DMABUF blank-window reports. Tauri CEF runtime (bundled Chromium) on Linux needs Tauri 3 alpha; Readest moved on 0.12.8 (10/2026); open bug: idle 100% CPU under CEF (tauri #16189). Native Rust: egui `ScrollArea::show_rows` and Slint `ListView` instantiate visible rows only; Iced leaves virtualization to the app. A native rewrite means rebuilding the whole JS UI.

## FiSH 10 menus (2026-12-04)
- Menubar FiSH and the channel, query and nick menus follow the FiSH 10 menu. Defaults: messages encrypted, NOTICE, ACTION and TOPIC clear until enabled. Plain-prefix `+p `. Both set-key items store UTF-8. Local IP lookup runs only from the menu (or after connect, once that item is enabled). The about item shows its text in the status window. Log row heights are capped at 4000 signatures. Not deployed.
- Incoming `TOPIC` and `332` (RPL_TOPIC) in `connection/client.rs` were never passed through `reveal_fish_text`; fixed so encrypted channel topics decrypt when `process_incoming` is on and a channel key exists. Not deployed.

## Open: connection behaviour (not live-tested)
- 2026-12-04 cause: `chillzone.ydns.eu:59000` (A 5.181.180.54) answers slowly since 12-03. connect-debug: 12-02 tcp p50 15 ms, tls p50 80 ms, max 206 ms, 0 timeouts (n=251). 12-03 9 timeouts, tls max 18.6 s. 12-04 by 07:54 UTC: 35 timeouts, tcp p50 1.1 s, tls p90 15 s. 08:51 local burst died at `tls handshake` after the shared 20 s (`CONNECT_TIMEOUT` covers dns+tcp+tls). One network alone right after: tcp 15 ms, tls 100 ms. .NET probe same minute: tcp 3.2 s, TLS 1.3 done in 5.7 s, cert CN=host.unknown (ZNC). No cert error. TLS code unchanged since fd90244. A failed first connect is not retried.
- 2026-12-04 08:51: TLS handshake timeout to chillzone was the ZNC server being unstable (user report), not the app. Not probed further.
- Deployed 2026-12-04 08:51 to `C:\Apps\Ferric\ferric-app.exe`: SHA256 `59A9357A…`, PID 15484, window up. Previous exe (`16F4FE9D…`) is in the scratchpad.
- 2026-12-04 connect feedback (uncommitted): `load_connectd` returns per network started / connecting / connected / disabled; the UI writes one line per network and a summary in the open window. Single Connect writes "wird aufgebaut" and, after the dialog connects, "Verbindung steht". Tests: cargo 61, node 79, Playwright 38.
- Invite-only (473): only 473 counts (not 471/474/475). Unknown whether ZNC forwards 473. The ZNC text "could not be joined, disabling it" is not handled.
- Auto-reconnect (99 tries, 30 s): a server that accepts and drops at once resets the count each time. No UI toggle. Retries start only after a lost connection, not after a failed first connect.
- Reconnect chains: one generation per network (`ReconnectSpec.generation`). Any connect the user starts ends a chain still waiting, even if that connect fails; a failed manual connect is not retried. Fixed in `1202dcf`, deployed (PID 13468).
- Red dot = `net.connected == false`. ZNC resets came in bursts (2026-12-02 10:04, 10:06, 10:50). Cause on the ZNC side unknown.
- Toolbar plug: a network never connected in this session has no saved settings, so the plug asks for a server.
- Network name: the server's 005 NETWORK name wins over the list name; the list name shows only before the server sends one.

## Open: automatic log reload (not live-tested)
- Check live: a channel or query with an old log file shows its last lines when first opened.
- Defaults: channel off, chat on. Each window reads once per open after close; `/clear` stays cleared.
- Cut: lines before the second of the oldest in-memory message. Lines of that second are skipped, never doubled.
- `logFolder` option not wired; the backend uses `<project>/logs`.
- 2026-12-02 report: query `deffy` shows `[15:26:41:954] (deffy) (14:45:04) (D3FFY) ne bessere ...`, "2x nick, 2x time". Checked: the line is the live arrival (ms set; log lines always have `:000`). `deffy.log` line 1 is `14:26:41` UTC = 15:26:41 local, same message; the cut skips it, no duplicate. The second nick and time are deffy's own quoted text.
- Decided 2026-12-02: log-read lines show their time in whole seconds (no `:ms`), so a window reads as a pause. `ChatMessage.from_log` marks them. Live lines unchanged. Not yet live-tested. The in-memory live line that opened a query still shows its ms.

## Rules learned
- Do not name the classic Windows IRC client in code, comments, docs or test names; no AI trailers in Ferric commits.
- Reports from other sessions are not proof: the 2000-row fix claimed `content-visibility` that no CSS applied.
