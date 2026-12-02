# Findings (Ferric)

Keep this current. Newest state wins; delete what turns out wrong. Max 100 lines; delete closed items.

## Repos, deploy, tests (2026-12-02)
- `ferric-gitlab` `main` is `2879fa8` plus the CI installer change (version 0.1.9, tag `v0.1.9`), pushed to origin (GitLab). Not deployed. Local tag `v0.1.7` was overwritten with origin's (approved 2026-12-02). This file lives in the repo root and is committed.
- FiSH key manager (`eba25a8`): `cbc:` in the key field selects CBC, `ecb:` or a bare key selects ECB. A prefix beats the dropdown on save. One Playwright test passed. Not deployed.
- Fish key field: a `cbc:` prefix selects CBC; a bare key is ECB while typing (ECB keys are stored bare). `0a98e74` kept the dropdown's mode instead, which was wrong; fixed in `b02ce10`, deployed as PID 9108. Not live-tested.
- `32c4b49` (log-read lines in whole seconds) and `eba25a8` (fish mode from prefix) are deployed. The two docs commits are not code.
- Import blow.ini (`df4ff17`, merged in `e8e4c49`): system open dialog (`dialog:allow-open`), ini filter, starts at the known blow.ini path. Cancel imports nothing. Language import still uses a typed path. Deployed, not live-tested.
- Tests at `1202dcf`: ferric-core 469, ferric-app 59, UI node 79, Playwright 33, lint, i18n, build clean.
- Deploy: `npm run build` in ui, `cargo build --release -p ferric-app`, stop `C:\Apps\Ferric\ferric-app.exe`, copy `target\release\ferric-app.exe`, compare SHA256, `Start-Process` with WorkingDirectory `C:\Apps\Ferric`, `git checkout -- crates/ferric-app/gen/schemas` if changed. Deploy only on user approval; it ends the IRC session.
- Running: PID 17788 (started 2026-12-02 18:15:44), SHA256 `67ADB097BF307031…`, build of `e8e4c49` (log-read lines in whole seconds, reconnect fix from `1202dcf`, fish mode from prefix, bare fish key is ECB, blow.ini system dialog). Not live-tested yet.

## Release installers (2026-12-02)
- Decided: installers are always built and listed on the release. Tag pipeline: `build-windows` runs `tauri build` in `crates/ferric-app` (MSI + NSIS); `package-release` uploads both to the generic package registry; `create-release` links them next to the zip and tar.gz.
- `@tauri-apps/cli` 2.12.6 is a pinned ui devDependency. Keep it equal to the `tauri` crate version in `Cargo.lock` (2.12.6).
- Local run of the same steps: exit 0, `Ferric_0.1.9_x64_en-US.msi` (8.61 MiB) and `Ferric_0.1.9_x64-setup.exe` (5.77 MiB). Not run on GitLab yet; the first real run is the next `v*` tag.
- Release `v0.1.9` has the MSI and setup.exe on the GitLab generic registry `ferric/v0.1.9/` (project id 66). MSI SHA256 `EB36E54F…`, setup.exe SHA256 `A141A2AA…`. Anonymous GET of the setup.exe is 401. GitHub `releases/latest` is `v0.1.9` (2026-12-02), not a prerelease. Public assets: `Ferric-v0.1.9-windows-x64.zip` and `Ferric-v0.1.9-linux-x64.tar.gz`. The separate run that attaches the exe, MSI and setup.exe is still going and is not this release.
- Update check: File → Check for updates, and once at start. Compares `CARGO_PKG_VERSION` with `releases/latest` and opens the zip or tar.gz. It does not install. Not deployed.
- WiX and NSIS download on the first bundle, so the runner needs internet. The `gitlab-runner` service on this PC runs as LocalSystem (shell executor). Not checked: whether `windows-ui` is this runner.
- Not checked: NSIS upgrade over an existing install; MSI upgrade over 0.1.8 (same UpgradeCode, untested).

## Open: channel switch (first visit)
- First visit after start waits for the `get_buffer_history` IPC and jumps once. Idea: prefetch on hover.
- First-visit fill blocks the UI once per step (5 steps, ~60-78 ms each on 2000-line channels). Undecided: (a) smaller fill steps (~150 rows), or (b) render window with top/bottom spacers (Zulip/Element model; Ctrl+F and selection need rework).
- Cached switch back: ~32-49 ms with 2000 lines (bench `C:\dev\ferric-switch-bench.spec.js`, copy into ui/tests to run).
- Constraints in code: `fullHistory` LRU (8 buffers) keeps scrollback. `content-visibility: auto` only on older rows; newest 150 rows stay laid out (cv on visible rows flickered). `overflow-anchor: auto` is required with cv.
- Sync cost is not the driver (~4 ms IPC, 0.3 ms JS). Heap and idle latency stayed flat over 3 h.

## Open: connection behaviour (not live-tested)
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
- No "mIRC" in code, comments, docs or test names; no AI trailers in Ferric commits.
- Reports from other sessions are not proof: the 2000-row fix claimed `content-visibility` that no CSS applied.
