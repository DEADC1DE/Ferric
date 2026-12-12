<div align="center">

# Ferric

**A fast, native IRC client with a classic feel, a modern look, built-in FiSH encryption and scripting.**

Rust core · Tauri 2 shell · Windows and Linux

![Rust](https://img.shields.io/badge/Rust-2021%20edition-orange?logo=rust)
![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-blue)
![Version](https://img.shields.io/badge/version-0.2.5-8A2BE2)
![License](https://img.shields.io/badge/license-MIT-green)
![Status](https://img.shields.io/badge/status-early%20development-yellow)

[Features](#features) · [Scripting](#scripting) · [Quick start](#quick-start) · [Configuration](#configuration) · [Security](#security) · [How it fits together](#how-it-fits-together) · [License](#license)

<br>

<img src="assets/screenshots/main-dark.png" alt="Ferric in Fluent Dark: server tree, chat with IRC colors, nick list with channel modes, RSS ticker" width="100%">

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/main-light.png" alt="Ferric in Fluent Light"></td>
    <td width="50%"><img src="assets/screenshots/classic-dark.png" alt="Ferric in Classic Dark"></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Fluent Light</b> · modern and layered</sub></td>
    <td align="center"><sub><b>Classic Dark</b> · the traditional IRC look</sub></td>
  </tr>
</table>

<sub>Screenshots use demo data only: fake nicks, demo headlines and the reserved domain <code>example.invalid</code>.</sub>

</div>

---

## Why Ferric

- **Your setup, imported once.** Drop your `connectd.mrc` into `Scripts` and keep your `blow.ini`: Ferric moves servers and FiSH keys into its own database, CBC and ECB modes included, and deletes the plain-text files.
- **Passwords under lock, if you want.** Set a master password and server passwords are stored encrypted; leave it unset and they are stored as they are. Your choice, on Windows and Linux alike.
- **Encrypted by key.** Messages to a target with a stored FiSH key go out encrypted (ECB or CBC); incoming ones are decrypted. DH1080 key exchange for queries.
- **Three styles.** Modern Fluent, Fluent and Classic each support dark and light themes or follow the system.
- **Avatars in Modern Fluent.** Open **Tools → My avatar…** for your network or click a picture in the nick list to customize that nick locally. Choose from 100 pixel avatars or load a public HTTPS PNG or JPEG. **Automatic** clears the local choice. Nicknames can change owners, so pictures are no proof of identity.
  - Without IRCv3 Metadata, choices stay on this device. On compatible networks you can opt in to sharing your own avatar per network. Ferric sends a small GIF data URL or your chosen HTTPS URL. Other clients may not display embedded images.
  - External images load only on request in the desktop app. The image host sees your IP. Direct loading is disabled with an IRC proxy. Images must be at most 1 MiB and 2048 × 2048 pixels.
- **Classic habits.** Right-click menus, nick colors by channel mode, a tree of options, Tab completion for nicks, and the shortcuts you know: **Alt+O** for Options, **Alt+R** for the Scripts Editor.
- **Scripts that do real work.** `.mrc` scripts with aliases, events, timers, menus, custom `@windows` and text files, or `.py` Python scripts.
- **Native core.** Connections, IRC parsing, TLS, FiSH, and config handling are plain Rust in the `ferric-core` crate. The interface is a light Vite app, no heavy framework.

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/nick-menu.png" alt="Right-click menu on a nick: Infos, Status, Kicks and bans, Ignore, Invite, CTCP, FiSH, Fun"></td>
    <td width="50%"><img src="assets/screenshots/options.png" alt="Options dialog on the Themes page: Fluent Dark, Fluent Light, Classic Dark, Classic Light"></td>
  </tr>
  <tr>
    <td align="center"><sub>Context menus for nicks, channels, queries and the status window</sub></td>
    <td align="center"><sub>Options with a category tree and the Theme Switcher (Alt+O)</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/screenshots/script-editor.png" alt="Scripts Editor with a script list, line numbers, folding and syntax colors"></td>
    <td width="50%"><img src="assets/screenshots/channel-central.png" alt="Channel Central with the tabs Topic, Channel modes, Bans, Excepts and Invites"></td>
  </tr>
  <tr>
    <td align="center"><sub>Scripts Editor with syntax check, folding and completion (Alt+R)</sub></td>
    <td align="center"><sub>Channel Central: topic, modes and lists (double-click the topic bar)</sub></td>
  </tr>
</table>

<div align="center">
  <img src="assets/screenshots/fish-menu.png" alt="FiSH menubar menu: Show key, Set new key, Set new key (UTF-8), Remove key, plain-prefix, Auto-KeyXchange, Local IP and Misc config" width="85%">
  <br>
  <sub><b>FiSH menu</b> · per-target keys, plain-prefix (<code>+p </code>), DH1080 Auto-KeyXchange, Local IP and encryption switches</sub>
</div>

## Features

| Area | What you get |
|---|---|
| **IRC** | Multiple networks, channels, private conversations, nick lists, unread counts, and highlights. IRC color and formatting codes (bold, underline, colors) are rendered; ANSI color sequences are converted to IRC colors, also in decrypted FiSH text. |
| **Chat input** | **Tab** completes nicks of the active window. **Ctrl+B**, **Ctrl+U**, **Ctrl+I** and **Ctrl+O** insert formatting codes; **Ctrl+K** opens the color index. Selecting chat text copies it right away; hold **Ctrl** to keep the IRC formatting. |
| **Themes** | **Options → Themes**: Fluent Dark, Fluent Light, Classic Dark, and Classic Light, or follow the system's dark mode. The chat colors follow the theme until you pick a color scheme in **Colors…** (Alt+K). |
| **Channel Central** | Double-click the topic bar or an empty part of the chat: topic with history, channel modes, and the ban, exception and invite lists. |
| **TLS** | Options → Connect: **Allow self-signed certificates** (on by default) and **Reject invalid certificates** (off by default; it also refuses self-signed ones). A self-signed certificate is trusted on the first connect and its fingerprint is stored. Later connects are refused if the certificate changed. See [Security](#security). |
| **FiSH** | ECB by default; keys with a `cbc:` prefix send in CBC. Incoming CBC messages (`+OK *` / `mcps *`) and encrypted channel topics (`TOPIC` / `332`) are decrypted automatically when a key is set. Key exchange via DH1080 for private queries, with optional per-query CBC key exchange. Use the **FiSH** menubar menu, channel/query/nick context menus, **Tools → FiSH key manager…**, or `/fish`, `/keys`, and `/delkey` to manage keys, `+p ` plain-prefix, `Auto-KeyXchange`, `Local IP`, and encryption switches (`Encrypt outgoing`, `NOTICE`, `ACTION`, `TOPIC`, `Process incoming`). The key manager filters by CBC/ECB and imports any `blow.ini` with **Import blow.ini…**. |
| **Context menus** | Right-click menus for the sidebar, the status window, channels, queries, the nick list, chat senders, and the menu bar. |
| **Nick colors** | Nick list and chat names follow the channel mode (`~`, `&`, `@`, `%`, `+`), first match wins. |
| **Queries** | Double-click a nick or use `/query <nick> [message]` to open a private conversation. `/close` or the close button ends it. |
| **Options** | **Alt+O** opens the Options dialog with a category tree, among them Display, Mouse, Logging, Identd, and Proxy. The Proxy page supports SOCKS4, SOCKS5, and HTTP CONNECT. |
| **Scripts Editor** | **Alt+R** opens an editor for `.mrc` and `.py` files in the `Scripts` folder: syntax colours, a syntax check that marks the lines (`F8` goes to the next problem), completion, search and replace (`Ctrl+F`), and folding. Saving makes a backup and detects external changes. Scripts you load are loaded again at the next start (listed in `loaded-scripts.txt` in the `Scripts` folder). The `.mrc` interpreter runs a subset of aliases and events; not every command is supported. The `.mrc` check reports what keeps a script from loading; a `.py` script is compiled by the Python that runs it. |
| **Python scripts** | `.py` scripts run in a Python runtime. Ferric uses a `python` folder next to `ferric-app.exe` if it exists, otherwise the Python found on your `PATH`. |
| **Server manager** | **Tools → Server manager…** is the one place for your servers: add, edit, reorder, name, enable, disable, or delete them. **Master password…** sets, changes, or removes the master password. A save is refused when the list changed since it was opened. |
| **RSS ticker** | Optional headline ticker in the toolbar: a fixed set of headlines (default, three at a time) or a scrolling ticker. Feeds go through your proxy settings. |
| **Languages** | English and German built in; English is the default. **Options → Display → Language** picks a language or **System default**, imports a language file (JSON) after checking it, exports an English template for translators, and removes an imported language. The picker shows how much of each language is translated; missing texts fall back to English. |
| **Interface** | Per-area fonts (**View → Font…**), an optional nick list, a Switchbar toggle, a virtualized message log with automatic log reload on open, a notes window, and minimize to tray. |

<details>
<summary><b>Commands</b></summary>

| Command | Effect |
|---|---|
| `/join #chan` (`/j`) | Join a channel. A missing `#` is added. |
| `/part [#chan]` (`/p`) | Leave the given or the active channel. |
| `/query nick [message]` (`/q`) | Open a private conversation, optionally with a first message. |
| `/close [target]` | Close the given or the active window. |
| `/clear` | Clear the active window. |
| `/server [-switches] [host[:port[:password]]]` | Connect to a server. `/server` alone reconnects, `/server N` connects to entry N of the server list. |
| `/raw line` | Send a raw IRC line. |
| `/scriptload file` | Load a `.mrc` or `.py` file from the `Scripts` folder for this session. Invoke a loaded `.mrc` alias with `/name arguments`. Requires an active network and buffer. |
| `/scriptunload file` | Unload a script loaded from that file in this session. |
| `/connectd` (`/load`) | Connect the servers of the server list (imports a new `connectd.mrc` first). |
| `/fish [target] key` (`/key`, `/keys`, `/blowfish`) | Store a FiSH key. Without arguments, opens the key manager. |
| `/delkey [target]` | Delete a FiSH key. |

Any other line that starts with `/` is sent to the server as a raw IRC command.

</details>

---

## Scripting

Ferric runs `.mrc` scripts in its own Rust interpreter and `.py` scripts in Python. Load them with **Alt+R** or `/scriptload`; loaded scripts come back at the next start.

| Area | What a `.mrc` script can use |
|---|---|
| **Structure** | `alias`, `on` events (text, join, part, kick, nick, op, ban, connect, start, …), `menu` popups, `if`/`elseif`/`while`, `goto`, `%variables`, `[ ]` evaluation, and a variable as a command (`%cmd`). |
| **IRC** | `msg`, `notice`, `me`, `describe`, `join`, `part`, `kick`, `ban`, `mode`, `topic`, `query`, `raw`, `amsg`, `ame`, and `scon -a <command>` for every network. |
| **Timers** | `/timer` with names, repetitions, intervals in seconds or milliseconds, and offline timers (`-o`). |
| **Custom windows** | `/window` (`-c` to close, `-h` hidden), `/aline`, `echo @window`, `/clearall`, `$window`, and `$line`. A shown window appears in the server tree. |
| **Files** | `/write` (`-c -i -d -a -l -s -w`), `/remove`, `/loadbuf`, `$read` with `$readn`, `$readini`, `$isfile`, and `$envvar`. |
| **Play text files** | `/play [-aescpbnx q# m# f# rl# t#] [alias] [target|stop] <file> [delay]`. It queues a text file and plays it line by line to a channel or a nick, one request after the other (default delay 1000 ms; a blank line is a pause). `/play` with no parameters, or `/playctrl`, opens **Play Central** with the queue (Pause, Up, Down, Add, Stop, and `+`/`-` for the delay) and the **Add Play** dialog. Switches: `-n` notice, `-c` lines are commands, `-s` commands in the status window (works offline), `-a <alias>` lines go to `alias <target> <line>`, `-e` echo, `-p` priority, `-b` clipboard, `-r` random line, `-l#` only line #, `-f#` from line #, `-t<topic>` lines under `[topic]`, `-x` first line is text; `-q#` and `-m#` are read and ignored. `/play stop` clears the queue. Not supported: `=nick` (DCC chat) and `@windows` as targets. `$pnick` works in command lines. |
| **Filter** | `/filter` from a window (channel, query, status or `@window`) or a file, to a window, a file, or an alias (`-k`); `-x` excludes matches. |
| **Data** | Hash tables (`hmake`, `hadd`, `$hget`, …), regular expressions (`$regex`, `$regsub`, …), tokens, text, math, and time identifiers. |

Anything the interpreter does not know stops the script with a clear message in the status window, instead of guessing. DLL calls are not supported.

> [!NOTE]
> Like any script host, `/write`, `/remove` and `$read` work on any path your user account can reach. Only load scripts you trust.
> `/play -c`, `-s` and `-a` run the lines of the file as commands. Play only files you trust.

---

## Quick start

> [!TIP]
> Ready-made builds for Windows (MSI installer, `setup.exe`, and `.zip`) and Linux (`.tar.gz`) are attached to tagged releases, and **File → Check for updates…** checks for newer versions. Build from source as below if you want the latest `main`.

### Windows

Prerequisites (check them with `.\build-exe.ps1 -Check`):
- **Node.js & npm**: `winget install OpenJS.NodeJS.LTS`
- **Rust & Cargo**: `winget install Rustlang.Rustup` (default toolchain: `stable-x86_64-pc-windows-msvc`)
- **Microsoft C++ Build Tools**: `winget install Microsoft.VisualStudio.2022.BuildTools --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"`
- **WebView2 Runtime**: `winget install Microsoft.EdgeWebView2Runtime` (usually pre-installed on Windows 11)

```powershell
.\build-exe.ps1                      # build the UI, then the release executable
.\target\release\ferric-app.exe      # start Ferric
```

More options:
```powershell
.\build-exe.ps1 -Check               # check Windows prerequisites only (no build)
.\build-exe.ps1 -Debug               # debug build instead of release
.\build-exe.ps1 -Test                # run 'cargo test --workspace' before building
.\build-exe.ps1 -Clean               # clean previous build artifacts
.\build-exe.ps1 -Reinstall           # force clean install of npm dependencies
.\build-exe.ps1 -Run                 # start Ferric directly after a successful build
```

### Linux

Prerequisites: **Rust and Cargo**, **Node.js and npm**, and the Tauri development libraries:
- **Debian/Ubuntu**: `sudo apt-get install -y libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev pkg-config build-essential`
- **Fedora**: `sudo dnf install -y webkit2gtk4.1-devel libappindicator-gtk3-devel librsvg2-devel openssl-devel`
- **Arch**: `sudo pacman -S --needed webkit2gtk-4.1 libayatana-appindicator librsvg openssl`

```bash
chmod +x build-linux.sh
./build-linux.sh                     # build the UI, then the release binary
./target/release/ferric-app          # start Ferric
```

More options:
```bash
./build-linux.sh --debug             # debug build instead of release
./build-linux.sh --test              # run 'cargo test --workspace' before building
./build-linux.sh --clean             # clean previous build artifacts
./build-linux.sh --reinstall         # force clean install of npm dependencies
./build-linux.sh --run               # start Ferric directly after a successful build
```

<details>
<summary><b>Manual build and core tests</b></summary>

```bash
cd ui
npm ci
npm run build
cd ..
cargo build --release -p ferric-app
cargo test -p ferric-core
```

| Output | Content |
|---|---|
| `ui/dist/` | The built interface that the app loads (`frontendDist` in `tauri.conf.json`). |
| `target/release/ferric-app.exe` | The Windows executable (or `ferric-app` on Linux). |

</details>

<details>
<summary><b>Try the interface without a backend</b></summary>

The interface starts in a demo mode when it runs in a normal browser instead of the app shell. It shows the screenshots' fake conversation and needs no server:

```bash
cd ui
npm ci
npm run dev
```

Then open the address Vite prints. Connecting, scripts and the key manager need the real app.

</details>

---

## Configuration

Ferric keeps your servers and FiSH keys in one file:

| File | Contents |
|---|---|
| `Scripts\ferric.db` | Servers, order, network names, start flags, server passwords, and FiSH keys. A SQLite database, written by the Server manager and the FiSH key manager. |

`ferric.db` sits next to where `connectd.mrc` used to be. An old `blow.ini` is looked up in these places, in this order, and the first match is imported:

1. The folder in the `FERRIC_CONFIG_DIR` environment variable, if set.
2. The Ferric project folder: the folder of `ferric-app.exe`, or two levels up when the executable runs from `target\release` (the repository root).
3. The app configuration folder of your Windows user account.

Ferric never searches the working directory or parent folders. `ferric.db` is created in `Scripts\` of the project folder on the first start.

Imported languages live in the `languages` folder next to `ferric-app.exe`, one `<code>.json` file each.

Next to `ferric.db` Ferric keeps two small files: `ferric-tls-pins.txt` (pinned certificate fingerprints) and `loaded-scripts.txt` (scripts to load at start).

### Passwords, FiSH keys and the master password

| | Without a master password | With a master password |
|---|---|---|
| Storage | Server passwords and FiSH keys are stored in `ferric.db` as they are. | Each server password and FiSH key is encrypted with AES-256-GCM. The key is derived from your master password with Argon2id and stays in memory unless you opt into automatic unlock. |
| Start | Nothing to type. | Ferric asks for the master password before it connects or opens the Server manager or the FiSH key manager. |
| Forgotten | — | **Forgot master password…** in the Server manager removes it together with the stored server passwords and FiSH keys. The servers stay; enter their passwords and keys again. |

Set, change, or remove it in **Tools → Server manager… → Master password…**. Removing it decrypts the passwords and keys and stores them as they are again.

**Automatic unlock** is optional. Tick the checkbox when entering your master password. Windows protects the derived key with user-scoped DPAPI. Linux uses an unlocked Secret Service keyring to protect it. Keep your master password for other devices or a locked or unavailable keyring. Programs with access to your unlocked account and keyring may also unlock the database.

Choose **Disable automatic unlock** in Server manager to remove the wrapped key for this platform. Changing or resetting the master password clears both platforms’ saved unlock settings.

### Moving from connectd.mrc

Put a `connectd.mrc` into the `Scripts` folder and start Ferric or open the Server manager. Every `server -m` line is imported into `ferric.db`, with the order and names from an old `ferric-servers.txt`. When all lines are in the database, `connectd.mrc` and `ferric-servers.txt` are deleted, so no password stays behind in plain text. Servers that are in the list already are skipped.

### Moving from blow.ini

Ferric's own `blow.ini` (found as described above) is imported on the next start or when the FiSH key manager opens: new keys go into `ferric.db`, and the file is deleted once every key of it is stored. A key marked as CBC, with a `cbc:` prefix or a `cbc=1` line, stays CBC.

To bring in keys from another `blow.ini`, use **Import blow.ini…** in the FiSH key manager. It first shows how many keys are new, already stored, or different, and how many are CBC and ECB. You then choose whether differing keys replace the stored ones and whether the file is deleted afterwards.

> [!IMPORTANT]
> These files can hold passwords and keys. Keep them out of the repository and never share them.

### Example files

The `examples` folder has templates for both files. Copy them to the locations above and remove the `.example` ending; Ferric imports them on the next start:

- `examples\connectd.mrc.example` becomes `Scripts\connectd.mrc`
- `examples\blow.ini.example` becomes `blow.ini`

Then edit the copies with your own servers and keys.

---

## Security

- **Certificates.** With **Allow self-signed certificates** on, a self-signed certificate is trusted on the first connect and its fingerprint is stored in `ferric-tls-pins.txt`. If that certificate changes later, the connect is refused until you remove the old pin. With **Reject invalid certificates** on, self-signed certificates are refused.
- **Only keyed targets are encrypted.** A message is encrypted only when a FiSH key is stored for its target; everything else is plain IRC text.
- **A failed encryption sends nothing.** If FiSH encryption fails, Ferric reports `FiSH encryption failed; message was not sent`.
- **Server passwords and FiSH keys.** With a master password they are encrypted in `ferric.db` (Argon2id and AES-256-GCM); without one they are stored as they are. An imported `connectd.mrc` or `blow.ini` is deleted after the import, so no key stays behind in plain text. See [Configuration](#configuration).
- **Your files stay private.** `ferric.db` and `ferric-tls-pins.txt` are local to your machine.

---

## How it fits together

```mermaid
flowchart LR
    subgraph files["Config and script files"]
        blow["blow.ini<br/>imported once"]
        conn["Scripts/ferric.db<br/>servers and FiSH keys"]
        scripts["Scripts/*.mrc, *.py<br/>scripts"]
    end
    ui["ui/<br/>JavaScript + Vite"]
    app["ferric-app<br/>Tauri 2 shell"]
    core["ferric-core<br/>IRC, TLS, FiSH,<br/>config file parsing"]
    net(("IRC servers"))

    ui <-->|Tauri commands| app
    app --> core
    app -->|resolve paths| files
    core -->|import once| blow
    core -->|read and write| conn
    core -->|Scripts Editor| scripts
    core <-->|TCP or TLS| net
```

| Part | Role |
|---|---|
| `crates/ferric-core` | Connections, IRC protocol and formatting, TLS, FiSH, the database for servers and FiSH keys, `blow.ini` import, script files. No Tauri dependency. |
| `crates/ferric-app` | The Tauri 2 desktop shell: finds the config files, runs the Python scripts, and exposes the core to the UI. |
| `ui/` | The JavaScript interface, built with Vite. |

### Repository map

- `crates/` — `ferric-app` (Tauri shell) and `ferric-core` (protocol, TLS, parsing, FiSH).
- `ui/` — Vite and JavaScript interface.
- `Scripts/` — example scripts; the server list `ferric.db` is created here.
- `examples/` — templates for the local configuration files.
- `assets/screenshots/` — the images in this README (demo data only).
- [`index.md`](index.md) — repository entry point.

---

## Project status

**Early development.** Features and behavior may change.

- The Windows build via `build-exe.ps1` and the Linux build via `build-linux.sh` are available.
- Display, Mouse, Logging, Identd, and Proxy pages in Options are functional.
- The `.mrc` interpreter covers a large part of the classic script language; see [Scripting](#scripting).

## License

Ferric is released under the [MIT License](LICENSE).
