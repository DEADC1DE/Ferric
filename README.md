<p align="center">
  <img src="assets/screenshots/ferric-skyline.png" width="100%" alt="Ferric — a pixel skyline at sunset">
</p>

<h1 align="center">IRC for people who never /quit</h1>

<p align="center">
  <a href="https://github.com/DEADC1DE/Ferric/actions/workflows/ui-tests.yml"><img src="https://github.com/DEADC1DE/Ferric/actions/workflows/ui-tests.yml/badge.svg" alt="UI tests"></a>
  <a href="https://github.com/DEADC1DE/Ferric/releases"><img src="https://img.shields.io/github/v/release/DEADC1DE/Ferric?display_name=tag&sort=semver" alt="Latest release"></a>
  <a href="https://github.com/DEADC1DE/Ferric/releases"><img src="https://img.shields.io/github/downloads/DEADC1DE/Ferric/total" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/DEADC1DE/Ferric" alt="MIT License"></a>
</p>

<p align="center">
  Ferric brings your networks, FiSH keys and scripts together in one desktop client for <strong>Windows and Linux</strong>.<br>
  <strong><a href="https://github.com/DEADC1DE/Ferric/releases">Download Ferric</a></strong> &nbsp; · &nbsp;
  <a href="#quick-start">Quick start</a> &nbsp; · &nbsp;
  <a href="#build-from-source">Build from source</a> &nbsp; · &nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

![Nachtglas: dark glass panes over a night mountain picture, with a news ticker in the title bar, two networks, unread messages and a nick list with IRC rank prefixes](assets/screenshots/nachtglas.png)

**[Ferric v0.6.9](CHANGELOG.md)** lets the news ticker scroll again on Linux without a GPU and draws new chat lines there more than twice as fast. Version 0.6.8 runs much more smoothly on Linux without a GPU (virtual machines, xrdp), makes the Nachtglas blur slider work on Linux, and opens large channels faster. Version 0.6.7 turns on "Cancel away on activity" by default, clears server-reported away status on activity after restarts or from other clients, and keeps multiline drafts intact when using arrow keys. Version 0.6.6 fixes status colors and contrast across all 7 themes, keeps message arrival order on window switch, and fixes an IRCv3 dialog reopen race. Version 0.6.5 shows networks that went offline and keeps retrying them, and fixes many smaller faults, above all on Linux. Version 0.6.4 can set you away automatically when idle and adds a search to Options. Version 0.6.3 turned most **Nachtglas** backgrounds into photos and added your own picture with blur and darkness sliders. Since 0.6.1 your settings and the address book are kept in `ferric.db`, so they travel with a copy of it. Version 0.6 brought **Nachtglas**, a dark glass theme with nine built-in night backgrounds, made the **compact view** the default with close chat lines in both views, put the version in the header with a mark for a newer release, and fixed see-through bouncer, profile and search dialogs in Classic and Fluent. The screenshots use fictional networks, nicks, headlines and conversations.

## Two networks. One ping with your name on it.

You’re halfway up the scrollback in `#Demo` when a friend sends you a private message. The unread banner at the top of the sidebar tells you right away. Finish reading first—Ferric keeps your place as new lines arrive.

- **Jump straight to a conversation.** Queries with unread messages appear at the top of the sidebar until you open them, and you can pin channels or nicks to **Favorites** via right-click.
- **Navigate fast.** Use **Ctrl+P** in the Modern Fluent bar to jump to any channel, nick, or message, and step back or forward through windows you visited.
- **Spot an op at a glance.** The nick list sorts people by rank and keeps the familiar `~ & @ % +` prefixes. Double-click a nick to start a query.
- **Find that one line.** Press **Ctrl+F**, type the fragment you remember and hit **F3** to step through matches, or press **Ctrl+Shift+F** (`/search`) to search across all saved logs.

## Same channel, different moods

Pick dark glass with **Nachtglas**, the calm **Modern Fluent** workspace, or bring back the server tree with **Fluent** or **Classic**. Ferric starts in compact view; in Modern Fluent and Nachtglas the normal view adds rank headings, and Modern Fluent also gives each channel its own pixel skyline.

<table>
<tr>
<td width="50%"><img src="assets/screenshots/workspace.png" alt="Modern Fluent in dark mode, compact view, with favorites, two networks, unread messages and a nick list with IRC rank prefixes"></td>
<td width="50%"><img src="assets/screenshots/nachtglas-forest.png" alt="Nachtglas with the misty forest background"></td>
</tr>
<tr>
<td align="center"><b>Modern Fluent</b></td>
<td align="center"><b>Nachtglas · Misty forest</b></td>
</tr>
<tr>
<td width="50%"><img src="assets/screenshots/fluent-day.png" alt="Fluent Light with a network tree and a white chat background"></td>
<td width="50%"><img src="assets/screenshots/classic-night.png" alt="Classic Dark with compact IRC lines and a black chat background"></td>
</tr>
<tr>
<td align="center"><b>Fluent Light</b></td>
<td align="center"><b>Classic Dark</b></td>
</tr>
</table>

Press **Alt+O** and open **Themes** to pick a layout and choose light, dark or system colors. The Nachtglas background is chosen under **Options → Interface**. Use **Alt+K** to fine-tune the chat palette.

## Quick start

**Already have servers and FiSH keys?** Back up `connectd.mrc` and `blow.ini` before your first launch. Ferric [imports them automatically](#configuration) and removes the originals after a successful import.

1. **Get Ferric.** Choose the Windows x64 ZIP or Linux x64 tar.gz from [Releases](https://github.com/DEADC1DE/Ferric/releases). Extract it into a writable folder and run `ferric-app.exe` or `./ferric-app`. On Linux, [install a few packages](#linux-requirements) first.
2. **Pick a nick.** Open **Tools → Server manager**, enter the server address, TLS port and your nickname, then check the [certificate settings](#security) before connecting.
3. **Join your first channel.** Type `/join #channel`, replacing `#channel` with its name. To address someone, type the first few letters of their nick and press **Tab**.

<a id="linux-requirements"></a>
<details>
<summary><b>Linux: required packages, tray and a blank window</b></summary>

The Linux archive needs glibc 2.36, so Debian 12, Ubuntu 24.04 or anything newer.

- **Debian/Ubuntu**: `sudo apt-get install libwebkit2gtk-4.1-0 libayatana-appindicator3-1 gnome-keyring xdg-utils fonts-noto-color-emoji`
- **Fedora**: `sudo dnf install webkit2gtk4.1 libayatana-appindicator-gtk3 gnome-keyring xdg-utils google-noto-color-emoji-fonts`
- **Arch**: `sudo pacman -S --needed webkit2gtk-4.1 libayatana-appindicator gnome-keyring xdg-utils noto-fonts-emoji`

Only WebKitGTK is needed to start. The AppIndicator library is for the tray, the keyring for [automatic unlock](#configuration) (any Secret Service works, such as KWallet), `xdg-utils` for opening links and the font for colored emojis.

**Minimize to system tray** needs an X11 session and a desktop that shows tray icons. GNOME needs an AppIndicator extension for that.

**Blank window or "Error 71" with an NVIDIA card?** Under Wayland, Ferric already sets `__NV_DISABLE_EXPLICIT_SYNC=1` for NVIDIA. If that is not enough, start it with `WEBKIT_DISABLE_DMABUF_RENDERER=1 ./ferric-app`.

</details>

## Features

| What you’re doing | How Ferric helps |
| --- | --- |
| Catching up after a disconnect | Automatically loads `CHATHISTORY` on join/query with `Load more` paging, syncs your unread divider via `draft/read-marker`, and supports `/history 50`, **Tools → ZNC Control Center**, and `/bouncer` (`soju.im/bouncer-networks`). |
| Following a fast conversation | Reply directly to a line, react or unreact with an emoji, delete messages via `draft/message-redaction` (`/redact`), use `/monitor +nick` to track friends, and enable opt-in link, image, or YouTube previews. |
| Customizing your IRCv3 profile | Share and view `draft/metadata-2` fields (`display-name`, `status`, `pronouns`, `color`, `avatar`), set `draft/pre-away` before login, or register an account with `/register` and `/verify`. |
| Running a channel | Double-click the topic bar to open **Channel Central**. Revisit old topics, change modes and manage bans, exceptions and invites. |
| Bringing your FiSH keys along | Import `blow.ini` in **Tools → FiSH key manager**. Keep ECB and CBC keys side by side or exchange a new key over DH1080 in a query. An offer never replaces a key you already have: type `/keyx nick` to change it. |
| Shortening a daily routine | Turn a sequence of commands into an alias, add a right-click action or write a Python script in the [Scripts Editor](#scripting). |
| Administering UnrealIRCd | Open **Tools → UnrealIRCd Admin** to inspect users, channels and server bans with your JSON-RPC endpoint and admin credentials. |
| Using your own language | Start with English or German. Export a translation template from **Options → Language** to add another language. |

IRCv3 features such as history, replies and reactions depend on support from your network and the clients involved.

<details>
<summary><b>Avatars and network icons in Modern Fluent and Nachtglas</b></summary>

The colored initials in the screenshot come from each nick. They work even on a plain IRC server. Pick your own picture in **Tools → My avatar**, click someone’s initials to choose a local image for them, or right-click a network icon to change it.

On networks that offer IRCv3 Metadata, you can opt in to sharing a preset or a public HTTPS image URL for that network. Local file uploads stay on your device. Other clients decide what to display. A nickname or picture does not establish identity.

Remote pictures load only when you request a preview. The image host sees your IP address. Ferric disables direct previews when an IRC proxy is configured. Remote images must be PNG or JPEG, at most 1 MiB and 2048 × 2048 pixels.

</details>

<details>
<summary><b>Keyboard shortcuts and everyday tools</b></summary>

| Shortcut | Action |
| --- | --- |
| **Alt+O** / **Alt+K** / **Alt+B** | Options / Colors / Address Book |
| **Alt+M** / **Alt+R** | Toggle the menu bar / Open the Scripts Editor |
| **Ctrl+B** / **Ctrl+I** / **Ctrl+U** | Bold / italic / underline |
| **Ctrl+K** / **Ctrl+O** | Pick an IRC color / reset formatting |
| **Ctrl+P** | Quick finder for channels, nicks, and text (Modern Fluent) |
| **Ctrl+F** / **F3** | Search open window / next match |
| **Ctrl+Shift+F** | Search across all saved logs (`/search`) |

Select text to copy it. Hold **Ctrl** while selecting to preserve IRC formatting. **View** controls fonts, the nick list and the switchbar. Options include log reload, an RSS ticker, tray behavior and SOCKS4, SOCKS5 or HTTP CONNECT proxies.

</details>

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
| `/history [count]` | Fetch recent channel or query history (`CHATHISTORY` / `HISTORY`). |
| `/search` | Open global search across all saved logs (**Ctrl+Shift+F**). |
| `/redact <msgid> [reason]` | Delete a message via IRCv3 `draft/message-redaction` (`REDACT`). |
| `/rename <new-channel> [reason]` | Rename the active channel via IRCv3 `draft/channel-rename`. |
| `/monitor +nick \| -nick` | Watch when nicks come online or go offline (`MONITOR`). |
| `/setname <realname>` | Update your realname live (`SETNAME`). |
| `/setdisplay`, `/setstatus`, `/setpronouns`, `/setcolor` | Update your `draft/metadata-2` profile fields. |
| `/register` / `/verify` | Register and verify an account via `draft/account-registration`. |
| `/bouncer [subcommand]` | Open the `soju.im/bouncer-networks` manager or send a `BOUNCER` command. |

Unknown slash commands may be forwarded to the server. Keep passwords and keys out of raw commands.

</details>

## How Ferric compares

Ferric is aimed at people who liked the classic mIRC and HexChat workflow but want an actively developed, native client that keeps up with modern IRCv3.

| | Ferric | mIRC | HexChat | WeeChat | Halloy |
| --- | --- | --- | --- | --- | --- |
| Interface | Native desktop (Rust + Tauri) | Native desktop | Native desktop (GTK) | Terminal | Native desktop (Rust + iced) |
| Platforms | Windows, Linux | Windows | Windows, Unix-like | Linux, macOS, BSD | Windows, macOS, Linux |
| License | Free, MIT | Commercial (30-day trial) | Free, discontinued | Free, GPL-3.0 | Free, GPL-3.0 |
| Built-in FiSH | ECB, CBC, DH1080 | Via script or DLL | Via plugin | Via plugin or script | Not built in |
| Scripting | `.mrc` scripts and aliases, Python | mIRC scripting | Scripting plugins | Plugins in many languages | Not built in |

HexChat 2.16.2 was its final release. WeeChat and Irssi are terminal clients; Halloy is a newer native desktop client. The table reflects publicly documented features as of December 2026 — corrections are welcome via an issue.

## Scripting

What time was the pixel jam again? Turn the channel topic from the screenshot into a one-word command.

Press **Alt+R** to open the Scripts Editor. Save this as `jam.mrc` in the `Scripts` folder, load it and type `/jam` in a connected window. Only you see the reminder.

```text
alias jam {
  echo -a Pixel jam at 20:00 UTC. 64 x 64 pixels. Bring eight colors.
}
```

Ferric interprets a subset of `.mrc` in Rust. For `.py` files it looks for Python beside the executable in a `python` folder, then on your `PATH`. The editor includes completion, folding, search and syntax checks. Press **F8** to jump to the next problem.

Only load scripts you trust. They can access files under your account, and loaded scripts can run again at startup. The `-c`, `-s` and `-a` modes of `/play` can execute file contents as commands.

<details>
<summary><b>Script language reference</b></summary>

| Area | What a `.mrc` script can use |
|---|---|
| **Structure** | `alias`, `on` events (text, join, part, kick, nick, op, ban, connect, start, …), `menu` popups, `if`/`elseif`/`while`, `goto`, `%variables`, `[ ]` evaluation, and a variable as a command (`%cmd`). |
| **IRC** | `msg`, `notice`, `me`, `describe`, `join`, `part`, `kick`, `ban`, `mode`, `topic`, `query`, `raw`, `amsg`, `ame`, and `scon -a <command>` for every network. |
| **Timers** | `/timer` with names, repetitions, intervals in seconds or milliseconds, and offline timers (`-o`). |
| **Custom windows** | `/window` (`-c` to close, `-h` hidden), `/aline`, `echo @window`, `/clearall`, `$window`, and `$line`. A shown window appears in the server tree. |
| **Files** | `/write` (`-c -i -d -a -l -s -w`), `/remove`, `/loadbuf`, `$read` with `$readn`, `$readini`, `$isfile`, and `$envvar`. |
| **Play text files** | `/play [-aescpbnx q# m# f# rl# t#] [alias] [target\|stop] <file> [delay]`. It queues a text file and plays it line by line to a channel or a nick, one request after the other (default delay 1000 ms. A blank line is a pause). `/play` with no parameters, or `/playctrl`, opens **Play Central** with the queue (Pause, Up, Down, Add, Stop, and `+`/`-` for the delay) and the **Add Play** dialog. Switches: `-n` notice, `-c` lines are commands, `-s` commands in the status window (works offline), `-a <alias>` lines go to `alias <target> <line>`, `-e` echo, `-p` priority, `-b` clipboard, `-r` random line, `-l#` only line #, `-f#` from line #, `-t<topic>` lines under `[topic]`, `-x` first line is text. `-q#` and `-m#` are read and ignored. `/play stop` clears the queue. Not supported: `=nick` (DCC chat) and `@windows` as targets. `$pnick` works in command lines. |
| **Filter** | `/filter` from a window (channel, query, status or `@window`) or a file, to a window, a file, or an alias (`-k`). `-x` excludes matches. |
| **Data** | Hash tables (`hmake`, `hadd`, `$hget`, …), regular expressions (`$regex`, `$regsub`, …), tokens, text, math, and time identifiers. |

</details>

## Security

- **Connection.** Use TLS before sending credentials; Ferric warns in the status window when a password goes out without it. A certificate that passes the public authority check is required again on later connects. A self-signed one is pinned by its fingerprint on first sight, without any check, and saved in `ferric-tls-pins.txt`; delete the line for a server to let Ferric pin its new certificate. To refuse self-signed certificates altogether, enable **Reject invalid certificates** under **Options → Connect**. For a manually pinned server, verify the SHA-256 fingerprint with its operator through a separate channel.
- **Messages.** FiSH encrypts messages for targets with a configured key when outgoing encryption is enabled. Check the FiSH indicator and confirm key changes with the other person. By default, `+p` followed by a space sends plaintext. Notices, actions and topics have separate encryption settings. FiSH does not hide channel membership or protect local chat logs.
- **Local storage.** Set a master password to encrypt saved server passwords and FiSH keys. Without one, Ferric stores them in plaintext. Keep the database, logs, scripts and configuration files private.
- **Updates.** At start and every six hours Ferric asks GitHub for the latest release, and only marks a newer one in the header; it downloads and installs nothing by itself. With an IRC proxy configured it checks only when you choose **Check for updates…**.
- **Administration.** For remote UnrealIRCd administration, use HTTPS with certificate checking enabled. Keep the option to allow self-signed certificates off for public endpoints.

## Configuration

Ferric normally creates `Scripts/ferric.db` beside the application. This SQLite database holds the server list, connection order, passwords, FiSH keys, your settings and the address book, so copying `ferric.db` into the `Scripts` folder of another Ferric folder takes them along. Scripts, chat logs, notes and imported languages are separate files. **Tools → Server manager → Master password** controls encryption.

**Automatic unlock** is optional. Windows uses DPAPI for your account. Linux uses an unlocked Secret Service keyring. Keep your master password for other devices or a locked keyring. Programs with access to your unlocked account may also be able to unlock the database.

<details>
<summary><b>Passwords, storage paths and importing an existing setup</b></summary>

An old `blow.ini` is looked up in these places, in this order, and the first match is imported:

1. The folder in the `FERRIC_CONFIG_DIR` environment variable, if set.
2. The Ferric project folder: the folder of `ferric-app.exe`, or two levels up when the executable runs from `target\release` (the repository root).
3. Your user account’s app configuration folder.

Ferric never searches the working directory or parent folders. `ferric.db` is created in `Scripts\` of the project folder on the first start.

Imported languages live in the `languages` folder next to `ferric-app.exe`, one `<code>.json` file each.

Next to `ferric.db` Ferric keeps two small files: `ferric-tls-pins.txt` (pinned certificate fingerprints) and `loaded-scripts.txt` (scripts to load at start). `ferric.db` holds a copy of both and writes them back where they are missing.

Settings and the address book, including your notes on nicks, are stored in `ferric.db` without encryption, also with a master password, because Ferric needs them before you unlock it. The proxy password is never stored.

### Passwords, FiSH keys and the master password

| | Without a master password | With a master password |
|---|---|---|
| Storage | Server passwords and FiSH keys are stored in `ferric.db` as they are. | Each server password and FiSH key is encrypted with AES-256-GCM. Ferric derives the key with Argon2id. |
| Start | Nothing to type. | Enter the master password at startup or opt into automatic unlock. |
| Forgotten | — | **Forgot master password…** in the Server manager removes it together with the stored server passwords and FiSH keys. The servers stay. Enter their passwords and keys again. |

Set, change, or remove it in **Tools → Server manager… → Master password…**. Removing it decrypts the passwords and keys and stores them as they are again.

Choose **Disable automatic unlock** in Server manager to remove the wrapped key for this platform. Changing or resetting the master password clears both platforms’ saved unlock settings.

### Moving from connectd.mrc

Put a `connectd.mrc` into the `Scripts` folder and start Ferric or open the Server manager. Every `server -m` line is imported into `ferric.db`, with the order and names from an old `ferric-servers.txt`. When all lines are in the database, `connectd.mrc` and `ferric-servers.txt` are deleted. Servers that are in the list already are skipped.

### Moving from blow.ini

Ferric's own `blow.ini` (found as described above) is imported on the next start or when the FiSH key manager opens: new keys go into `ferric.db`, and the file is deleted once every key of it is stored. A key marked as CBC, with a `cbc:` prefix or a `cbc=1` line, stays CBC.

To bring in keys from another `blow.ini`, use **Import blow.ini…** in the FiSH key manager. It first shows how many keys are new, already stored, or different, and how many are CBC and ECB. You then choose whether differing keys replace the stored ones and whether the file is deleted afterwards.

> These files can hold passwords and keys. Keep them out of the repository and never share them.

### Example files

The `examples` folder has templates for both files. Copy them to the locations above and remove the `.example` ending. Ferric imports them on the next start.

- `examples\connectd.mrc.example` becomes `Scripts\connectd.mrc`
- `examples\blow.ini.example` becomes `blow.ini`

Then edit the copies with your own servers and keys.

</details>

## Build from source

Run these commands from the repository root with Rust stable, Node.js and npm installed.

### Windows

```powershell
.\build-exe.ps1 -Check
.\build-exe.ps1 -Run
```

<details>
<summary><b>Windows prerequisites and build flags</b></summary>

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

</details>

### Linux

```bash
./build-linux.sh --run
```

<details>
<summary><b>Linux packages and build flags</b></summary>

Prerequisites: **Rust and Cargo**, **Node.js and npm**, and the Tauri development libraries:
- **Debian/Ubuntu**: `sudo apt-get install -y libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev pkg-config build-essential curl`
- **Fedora**: `sudo dnf install -y webkit2gtk4.1-devel libayatana-appindicator-gtk3-devel librsvg2-devel openssl-devel pkgconf-pkg-config gcc gcc-c++ make curl`
- **Arch**: `sudo pacman -S --needed webkit2gtk-4.1 libayatana-appindicator librsvg openssl pkgconf base-devel curl`

The interface needs Node.js 18, 20, 22 or newer. If your distribution has an older one, take it from [nodejs.org](https://nodejs.org).

```bash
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
./build-linux.sh --install           # install Ferric for your account, with a menu entry
```

`--install` puts the program into `~/.local/share/ferric` (or `$XDG_DATA_HOME/ferric`), with a link in `~/.local/bin`. Your data stays in that folder too: `Scripts/ferric.db`, logs and languages. Data of an earlier install in `~/.local/bin` is moved over; nothing is overwritten.

</details>

<details>
<summary><b>Windows packages built on Linux</b></summary>

`./build-windows.sh` builds the Windows zip and `setup.exe` into `target/windows-dist/`. An MSI needs a Windows machine.

```bash
sudo apt-get install -y nsis clang lld llvm nasm zip
rustup target add x86_64-pc-windows-msvc
cargo install --locked cargo-xwin
./build-windows.sh
```

`cargo-xwin` downloads the Windows SDK; using it accepts [Microsoft's license](https://go.microsoft.com/fwlink/?LinkId=2086102).

</details>

<details>
<summary><b>Manual build and core tests</b></summary>

```bash
cd ui
npm ci --workspaces=false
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

The interface starts in a demo mode when it runs in a normal browser instead of the app shell. It uses a built-in sample conversation and needs no IRC server.

```bash
cd ui
npm ci --workspaces=false
npm run dev
```

Then open the address Vite prints. Connecting, scripts and the key manager need the real app.

</details>

## How it fits together

Rust handles IRC connections, TLS, FiSH and storage. Tauri 2 connects the desktop app to a JavaScript interface built with Vite.

<details>
<summary><b>Architecture and crate responsibilities</b></summary>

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

</details>

## License

Ferric is in active development and is available under the [MIT License](LICENSE).
