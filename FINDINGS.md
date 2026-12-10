# Findings (Ferric)

Keep this current. Newest state wins; delete what turns out wrong. Max 100 lines; delete closed items.

## Repos, release, deploy (2026-12-10)
- Current release: `v0.2.7` on both GitLab (`C:\dev\ferric-gitlab`) and GitHub (`C:\dev\ferric-github`, `DEADC1DE/Ferric`); older `v0.2.0`–`v0.2.6` tags/releases removed.
- Deployed EXE: `C:\Apps\Ferric\ferric-app.exe` (`SHA256=68E23FB3…`, `v0.2.7`).
- Deploy procedure: `npm run build` in `ui`, `cargo build --release -p ferric-app`, stop `C:\Apps\Ferric\ferric-app.exe`, copy `target\release\ferric-app.exe`, compare SHA256, `git checkout -- crates/ferric-app/gen/schemas` if changed. Deploy only on user approval (ends the IRC session); user starts the EXE directly from desktop/explorer.
- Release installers: `@tauri-apps/cli` in `ui/package.json` must stay pinned to the `tauri` crate version in `Cargo.lock` (`2.12.6`). Untested: NSIS/MSI upgrade over existing install.

## Shipped decisions & telemetry (2026-12-08)
- Render window (`ui/src/utils/logWindow.js`): spacers in `#messages-log`, `heightBySig` capped at 4000, `overscan = max(300px, viewport)`, `overflow-anchor: none`, `scrollbar-gutter: stable`. Live 2026-12-08 (198k syncs, 477 switches): heap 14.9 MB flat, switch last 19.3 ms / worst 104.5 ms, backend `get_state` avg 0.31 ms.
- `2026-12-09` scrolled-up text flicker/distortion (real root cause found after `3e1ffd1` failed live): (1) `* { scrollbar-width: thin; scrollbar-color: … }` overrode `::-webkit-scrollbar` and forced Edge/WebView2's accelerated thin scrollbar layer, colliding with `.messages-log`/`.nav-section`/`.nicklist-users` (`position: relative; z-index: 0; background-attachment: local; ::after`) into 4 `Overlaps other composited content` GPU layers that invalidated scrolling backgrounds on every height update; replaced with `::-webkit-scrollbar` base styling + `contain: content`. (2) When scrolled up with non-18px/fractional rows (`13px` etc.), `syncLogWindow` lacked `onLogScroll`'s half-overscan hysteresis and used unrounded fractional spacers + offset diffs, shifting visible rows (`0.4px`) when new messages arrived; locked `lo` via half-overscan hysteresis, rounded spacer heights, and anchored via `getBoundingClientRect().top` delta.
- `Options > IRC` (`0259a46`, `v0.2.2+`): `IRC_SWITCHES_RESET_IN_V3` resets defaults once (keep channels on kick/disconnect on; notice/CTCP/invite not in active; `queryFocusOnOpen` default on for newly opened incoming queries).
- `/raw` & unknown `/commands` (`51ed6a6`): `RAW_DENIED` removed (PASS, AUTHENTICATE, OPER allowed; CR/LF/NUL/length checks kept); unknown script `/commands` go to server as `IrcEffect::Raw`.
- FiSH 10 menus & `/play`: Menubar/channel/query/nick menus follow FiSH 10; incoming `TOPIC`/`332` decrypts via `reveal_fish_text`; `/play` + Play Central integrated.
- UnrealIRCd 6 / IRCv3 & ZNC (`Unreleased`): Added `Tools → ZNC Control Center…`, `Tools → UnrealIRCd Admin…` (JSON-RPC), full Unicode Emoji Picker (1,914 emojis), `+typing`, `[BOT]` badge, `+draft/reply`, `+react`, `CHGHOST`, `MONITOR` (`/monitor` + online list), `/setname`, `standard-replies`, `multiline` batch send, and `/history [count]`.

## Open items
- Connection behaviour (chillzone ZNC): failed first connect is not retried; only `473` counts for invite-only; auto-reconnect (99 tries, 30 s) resets if server drops immediately after accept; toolbar plug prompts when a network was never connected in session; 005 `NETWORK` wins over list name.
- Automatic log reload (needs live check): channel off, query on; reads once on open after close (`/clear` stays cleared); log-read lines omit `:ms`; `logFolder` option not wired (`<project>/logs`). Check `/clearall` unread reset live with `nexus_tools`.

## Rules learned
- Do not name the classic Windows IRC client in code, comments, docs or test names; no AI trailers in Ferric commits.
- Keep `FINDINGS.md` <= 100 lines and record verified facts only.
