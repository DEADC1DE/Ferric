# Findings (Ferric)

Keep this current. Newest state wins; delete what turns out wrong. Max 100 lines; delete closed items.

## Repos, release, deploy (2026-12-12)
- Current release: `v0.2.9` on both GitLab (`C:\dev\ferric-gitlab`) and GitHub (`C:\dev\ferric-github`, `DEADC1DE/Ferric`); older `v0.2.0`–`v0.2.8` tags/releases removed.
- Deployed EXE: `C:\Apps\Ferric\ferric-app.exe` (`SHA256=4D190584CC5F43613D0247D349F7BF10766E80712B984928A197557E3C1DC745`).
- Deploy procedure: `npm run build` in `ui`, `cargo build --release -p ferric-app`, stop `C:\Apps\Ferric\ferric-app.exe`, copy `target\release\ferric-app.exe`, compare SHA256, `git checkout -- crates/ferric-app/gen/schemas` if changed. Deploy only on user approval (ends the IRC session); user starts the EXE directly from desktop/explorer.
- Release installers: `@tauri-apps/cli` in `ui/package.json` must stay pinned to the `tauri` crate version in `Cargo.lock` (`2.12.6`). Untested: NSIS/MSI upgrade over existing install.

## Shipped decisions & telemetry (2026-12-08)
- Render window (`ui/src/utils/logWindow.js`): spacers in `#messages-log`, `heightBySig` capped at 4000, `overscan = max(300px, viewport)`, `overflow-anchor: none`, `scrollbar-gutter: stable`. Live 2026-12-08 (198k syncs, 477 switches): heap 14.9 MB flat, switch last 19.3 ms / worst 104.5 ms, backend `get_state` avg 0.31 ms.
- `2026-12-09` scrolled-up text flicker/distortion (real root cause found after `3e1ffd1` failed live): (1) `* { scrollbar-width: thin; scrollbar-color: … }` overrode `::-webkit-scrollbar` and forced Edge/WebView2's accelerated thin scrollbar layer, colliding with `.messages-log`/`.nav-section`/`.nicklist-users` (`position: relative; z-index: 0; background-attachment: local; ::after`) into 4 `Overlaps other composited content` GPU layers that invalidated scrolling backgrounds on every height update; replaced with `::-webkit-scrollbar` base styling + `contain: content`. (2) When scrolled up with non-18px/fractional rows (`13px` etc.), `syncLogWindow` lacked `onLogScroll`'s half-overscan hysteresis and used unrounded fractional spacers + offset diffs, shifting visible rows (`0.4px`) when new messages arrived; locked `lo` via half-overscan hysteresis, rounded spacer heights, and anchored via `getBoundingClientRect().top` delta.
- `2026-12-12` Modern Fluent (`modern-fluent`) performance audit fixes (`ui/src/main.js`, `ui/src/modern.js`, `ui/src/modern.css`):
  1. Chat avatars are optional and off by default. When enabled, avatar changes invalidate the log caches (see review below).
  2. Restored `contain: content` + `::-webkit-scrollbar` isolation in `modern.css` by removing `scrollbar-width: thin` on `.nicklist-users` / `.messages-log` and replacing `box-shadow` animation in `m-dm-pulse` with compositor-only `opacity`.
  3. Eliminated `#m-rail` DOM/image churn on background unread ticks (`modern.js`): cached `ferric.serverIcons` in RAM (`serverIconsVersion`) instead of per-render `JSON.parse(localStorage)`, split `#m-rail` into structural rebuilds vs in-place badge/state updates (no longer destroys/re-decodes base64 server `<img>` icons when unread counts change), deduplicated `listedBuffers(n)` into a single pass, and removed per-render `JSON.stringify` + `localStorage.getItem` (`sceneKey`, `accountKey`, `toolbarSig`).
  4. Prevented forced synchronous layout & per-render work (`modern.js`, `main.js`): `draw()` now short-circuits on unchanged `(sceneKey, look)` so `canvas.clientWidth`/`clientHeight` are not read inside `render()` (resizes still repaint in `ResizeObserver`), `updateMonitorList` uses a single delegated `dblclick` listener on `#monitor-users` instead of re-attaching listeners on every `render()`, and `updateTypingIndicator` writes via `setText()` only when changed.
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

## Review 2026-12-12 — Performance und Sicherheit

### Messungen
- Stand 5e50309 plus lokale Änderungen. Installierte EXE und target/release identisch (SHA256 CFB92324…); ältere Hashes sind historisch. Keine Änderung an der Installation.
- Messung perf.log (UTC, 12:03:48–12:07:48, erste 5 Minuten): 1.787 get_state, 1.607 Snapshots, kumulatives Snapshot-Mittel 0,50 ms, get_state-Maximum inkl. Noop 60,50 ms, Lock max. 0,05 ms. Zeitmessung beginnt nach Lock-Erwerb (main.rs:2136). Rust-Zeit enthält keine WebView-Darstellung.
- Vergleich perf.1.log + perf.log: zusammenhängendes älteres Fenster 11.12. 12:59–12.12. 03:14 UTC, 203.312 Abrufe, 171.028 Snapshots, am Ende Ø 0,51 ms, max. 38,86 ms. Andere Version/Last möglich, kein direkter A/B-Test.
- PID 8396 + sechs WebView2-Prozesse. Private Bytes sind weder JS-Heap noch summierte Working Sets.
- 13:06:15 → 13:07:52 → 13:08:49 lokal, gleiche 7 Prozesse: 227,1 → 257,6 → 207,4 MiB privat. Renderer 131,8 → 158,7 → 108,7 MiB, Ferric selbst 14,7 → 15,8 → 16,7 MiB. Kein Nachweis eines Dauerlecks oder einer stabilen Langzeitgrenze.
- In den 154 s zusammen 48,7 CPU-Sekunden (Ø 31,6 % eines logischen Kerns), davon GPU-Prozess 20,4 s und Renderer 18,0 s. Das ist CPU-Zeit, keine GPU-Auslastung. Reale, unkontrollierte Nutzung. Profiling für Rendern, Animationen und Nickliste priorisieren.

### Performance und Datenkonsistenz
- P1 UI: main.js:3911–3922/3832–3840 zählt selbst bei gleicher Nutzerliste alle Keys und durchläuft alle Nick-DOM-Knoten pro Render. Referenz zuerst prüfen, Auswahl nur bei Änderungen aktualisieren.
- P1 UI: main.js:8550/1127 invalidiert bei Avatar-Änderungen auch anderer Netze die aktive Nickliste. Optional bei Chat-Avataren zusätzlich alle Zeilen/Höhen. Nach Netz/Nick filtern, gezielt aktualisieren. Chat-Avatare sind wieder optional (Standard aus).
- P2 Dauerlast: state/manager.rs:174/261 schiebt bei vollem Vec für jede neue Zeile 2.000 Einträge. Ringpuffer erst gegen vollen Verlauf messen. main.js:3171–3177/3584 baut Signaturen, Filter und Offsets für bis zu 2.000 Zeilen trotz DOM-Fenster neu. Append/Verdrängung inkrementell behandeln.
- P2 Hintergrund: main.js:8546/1127/2670 verarbeitet Avatarereignisse vor der Sichtbarkeitssperre. 120-ms-Fallback kann bei minimiertem Fenster rendern. Daten übernehmen und einmal beim Einblenden aktualisieren.
- P2 Modern: modern.js:357/441–444 zählt alle Buffer und vergleicht das eigene Avatarbild als Teil einer Zeichenkette pro Render. Zähler bei Änderungen pflegen, Bildversion vergleichen. Icon-DOM wird bereits wiederverwendet.
- P2 Avatarcache: avatars.js:68/88 löscht bei 4.096 Einträgen den ganzen Cache. Bei wiederholten großen Listen drohen erneute SVG-Erzeugung und synchrone Speicherzugriffe. Älteste Einträge schrittweise entfernen, sichtbare Nicks bevorzugen.
- P2 Bildimport: imageCropModal.js:191–203 liest Dateien komplett vor der Größenprüfung. GIF bis 512 KiB überspringt Zuschnitt, avatars.js:210/235 speichert dieselben Daten zweimal. Einmal speichern, Eingabebytes und Bildmaße vor Verarbeitung beschränken.

### Sicherheit und Datenschutz
- P1 TLS: ui/src/main.js:6122/6418/7550, ferric-app/src/main.rs:1480–1506, core connection/client.rs:284–294/366. Automatisches Erstvertrauen im Standardmodus prüft nur Fingerabdruck statt der in der UI zugesagten Host-/Zeitprüfung. Zuerst PKI prüfen, Ausnahmen bestätigen lassen, bestehende manuelle Pins erhalten.
- P1 IRC: connection/client.rs:701/1261/1405 ermöglicht PASS bzw. SASL PLAIN bei unverschlüsseltem Transport. Zugangsdaten nur auf gesichertem Transport freigeben. Keine Aussage zu tatsächlich benutzten Zugangsdaten.
- P1 FiSH: ferric-app/src/main.rs:1788–1849 speichert bei eingehendem DH1080_INIT nach Ratenlimit vor Antwortversand auch über bestehende Schlüssel. CBC→ECB blockiert, Identitätswechsel unter gleichem Nick bleibt offen. Austausch bestätigen und alten Schlüssel bis zum Erfolg bewahren.
- P1 Admin: unrealAdminModal.js:23/94/235 übernimmt standardmäßig unsichere TLS-Prüfung bei URL-Wechsel. ferric-app/src/main.rs:3511–3536 erlaubt HTTP mit Basic Auth und liest Antworten unbegrenzt. Für entfernte Ziele geprüftes HTTPS erzwingen, Ausnahmen hostgebunden machen, Antwortbytes begrenzen.
- P2 FiSH-Speicherung: ferric-app/src/main.rs:1601–1639 ändert RAM vor Datenbankerfolg und lädt danach alle Schlüssel je Verbindung neu. Erst persistieren, dann nur die Änderung verteilen.
- P2 Ignore: main.js:173–182/8554 nutzt Nick ohne Netzwerk für den Host-Fallback. Gleichnamige Nutzer verschiedener Netze können falsche Filtertreffer erzeugen. Netz mitführen, beim Trennen bereinigen.
- P2 RSS: ferric-app/src/main.rs:3435–3453/3584 prüft bei direktem Abruf DNS-Adressen nur beim Startziel. Weiterleitungen prüfen den Hosttext, beim Proxy entfällt lokales DNS-Pinning. Zielprüfung pro Sprung und am Proxy absichern. Keine internen Abrufe getestet.
- P3 Updates: ferric-app/src/main.rs:3707 prüft 1 MB erst nach vollständigem Einlesen. Wie beim RSS-Abruf während des Lesens abbrechen.

### Bestehende Maßnahmen und offene Prüfungen
- Schutz erhalten: Logfenster, 4.000er HTML-/Höhen-Caches, Delta-Sync, reduzierte Hintergrundhistorie, Grenzen für Channels/Queries, Logrotation und begrenzte Log-Rücklesewege. Kein pauschales Abschalten der Caches.
- Schutz erhalten: Hauptfenster-Capabilities und CSP, Avatarvorschau nach Klick mit HTTPS, DNS-Bindung, ohne Redirect, 1 MiB, 8 s, PNG/JPEG-Neukodierung (avatar.rs). Netzwerkfreigabe optional.
- Speicher/Skripte: server_store.rs:4–8/541/568 schützt Serverpasswörter mit Master über Argon2id und AES-GCM, Windows-Entsperrung über DPAPI. Ohne Master Klartext. script_files.rs:130 Pfadprüfung, python_runtime.rs:331/503/869 Zeit- und Ausgabelimits. Nur vertrauenswürdige lokale Skripte laden.
- Prüfplan: identische lokale Testdaten für Classic und Modern, 100/1.000/5.000 Nutzer, voller Verlauf, Avataroptionen einzeln, mit/ohne ungelesene DMs, Hintergrund und Rückkehr. Über 8–24 h p50/p95/p99 für Rendern und Wechsel, Heap nach Ruhe, DOM, Handles und CPU vergleichen. Scrollanker, Auswahl, Filtern und alte Nachrichten prüfen.
- Sicherheitstests isoliert mit Testdaten: abgelaufenes/falsches Zertifikat, ungültiges Admin-TLS, Klartextverbindung mit Testkonto, Schlüsselwechsel/Schreibfehler, Tippstatus aus, Reaktionsgrenzen. Keine realen Zugangsdaten verwenden.
- run_status: incomplete — Quellenreview plus passive Betriebsdaten. Keine isolierte OS-Testumgebung mit Netz-/Ressourcenlimits verfügbar. Kein aktiver Sicherheitstest, kein Langzeitlauf des aktuellen Builds, keine vollständige Abhängigkeits- oder Installerprüfung. Prioritäten sind Bearbeitungsreihenfolge, keine gemessenen Schadensfälle.

## Performance-Patch 2026-12-12
- Ringpuffer mit 2.000 Zeilen, unveränderte Nicklisten überspringen, Avataränderungen sichtbarer Nicks bündeln und im Hintergrund aufschieben. Chat-Höhen bleiben erhalten. Begrenzte Avatar-Caches mit Einzelverdrängung, lokale Bilder einfach gespeichert, Zeilensignaturen nach Objekt zwischengespeichert.
- 570 Rust-, 91 UI- und 72 Browser-Tests bestanden. Lokaler Chromium-Vergleich mit vorherigem dist, 2.000 Zeilen und gleicher Nickliste, je 30 Statusänderungen nach 6 Aufwärmrunden. Median vor → nach: 100 Nutzer 1,5 → 1,3 ms, 1.000 Nutzer 2,1 → 1,2 ms, 5.000 Nutzer 5,4 → 0,4 ms. Bei 5.000 p95 8,6 → 0,6 ms. Messung bis DOM-Änderung, ohne Paint, parallel zu anderen Aufgaben.
- 734 Tests inkl. gesondertem Test mit 21 Avatar-Ereignissen im Hintergrund, 2.000 Zeilen und erhaltener Nickauswahl bestanden. Lint, Übersetzungen, Diff und Release-Build erfolgreich. Bestehende join_lines-Warnung bleibt.
- 13:18 lokal produktiv installiert, SHA256 DDDBB85BF4AFC963E60A47673ABC5CA468202F988A6868AE4E137B66412D0AC8 geprüft, sauber neu gestartet als PID 11320. Backup C:/dev/Ferric-Perf-20261212/ferric-before-perf.exe.
- Messzeitraum 12.12. 13:18:02 – 13.12. 13:18:02 MEZ. C:/dev/Ferric-Perf-20261212/process.csv pro Minute nach Rolle, CPU-Zeit, Private Bytes, Handles; dazu perf.log UTC. Auswertung eingerichtet. Kein automatischer Neustart des Sammlers bei Windows-Neustart. Kein JS-Heap oder Frame-Timing in der CSV.
- 12.12. README: v0.2.5-Badge veraltet, letzter lokaler Tag beider Repos v0.2.7. Modern laut CHANGELOG unveröffentlicht. Bilder ausschließlich aus isolierter Demo mit synthetischen Daten.
- 12.12. README und vier PNG in beiden lokalen Repos bytegleich. Skyline und Demo mit Monogrammen, drei Layouts, keine Produktivdaten. Lokale Vorschau C:/dev/Ferric-Modern-Preview/README.html bei 375/980 px geprüft. Noch nicht veröffentlicht.
- 12.12. v0.2.8: identische 24 Release-Dateien auf main und Tag gepusht. GitHub 2f79a20, GitLab e3108f9. CI gestartet.
- 12.12. GitHub v0.2.8 als Latest über releases/latest bestätigt. Fünf hochgeladene Downloads (Linux tar.gz und Windows EXE, ZIP, MSI, Setup).
- 12.12. Zwischenstand 13:18–13:45 MEZ, 28 Messpunkte, maximal 61 s Abstand. Privat gesamt 186,5 → 218,1 MiB, Spitze 280,1; Renderer 81,4 → 120,2, App 13,8 → 18,1. CPU Ø 9,5 % eines Kerns, letzte 5 Minuten 8,6 %. 4.958 Abrufe bis 13:45:58, 3.835 Snapshots Ø 0,54 ms, get_state max. 114,96 ms, Lock max. 0,14 ms. Noch keine belastbare Langzeitaussage.
- 2026-12-12 Repro mit 350 Zeilen und überlappendem append (100): Beim Hochscrollen um 230 px steigt scrollTop von 6608 auf 8178, scrollHeight wächst ohne neue Nachricht um 1800 px. Doppelte IDs stören den Zeilenabgleich.
- 2026-12-12 Zweiter Repro: Umsortierter Verlauf erzeugte 67 DOM-Zeilen für 55 IDs. Abgleich prüft Reihenfolge und Lücken, Verlauf und erste Live-Differenz filtern gemeinsame IDs. Scrollfenster startet am oberen Rand der letzten Ansicht. CSS-Versuch entfernt.
- 2026-12-12 Regressionstest scrollte vor Fix bei 690 px aufwärts um 1800 px abwärts. Nach Fix beide Repros grün, 57 Tauri-Browsertests und 91 UI-Unit-Tests bestanden.
- 2026-12-12 Mehrere Nutzer melden Classic-Flackern. Neuer Test zeigt zusätzlich 18 px Abstand nach Dichtewechsel in Classic und 493 px nach Schriftwechsel in Modern. Zeilenhöhen und Endposition für alle Stile gemeinsam aktualisieren.
- 2026-12-12 Aufnahme 19:05:50: Classic flackert weiter. Nach Rückwechsel ca. 20,77 s gleicher Channel, bei 21,29–21,33 s kurz neuerer Ausschnitt, ab 21,36 s wieder älterer. Acht Frames ab Wechsel decken das nicht ab. DOM-Position im Video nicht messbar.
- 2026-12-12 Live-WebView2 bei Nutzermeldung: prefers-reduced-motion aktiv. Classic animiert alle Eigenschaften 0,01 ms, Fluent und Modern setzen transition:none. Spacer 0/1038 px und scrollTop 1040/2078 wechseln im selben Channel alle ~32 ms ohne Radbewegung.
- 2026-12-12 Übergänge live auf none gesetzt. Ab 222,183 s über 14 s keine Scrollereignisse, scrollTop 1040 konstant trotz Verlaufshöhe 4280 bis 5690. Danach bewusst zum Ende gescrollt.
- 2026-12-12 Vor Fix 283 Scrollereignisse/9,5 s. Nach Live-Fix 120 Messpunkte in 43,5 s am Ende, Abstand immer 0 px. Zwei Rückwechsel stabil bei 9045/10071 px. Neuer Test vor Fix rot nur in Classic hell und dunkel.
- 2026-12-12 Gemeinsames transition:none bei reduzierter Bewegung. 42 Scrolltests grün. Produktiv 2D9AADBA25E8B29A5011F0B765C644E925BAA1856946757B94C8AB7373EA27A9 PID 2708, Diagnoseport geschlossen. Backup C:\dev\Ferric-Modern-Preview\ferric-before-reduced-motion-20261212.exe.
- 2026-12-12 Nach Neustart mit dem Fix für reduzierte Bewegung meldet der Nutzer, dass Classic bislang sauber läuft. Kein erneutes Flackern gemeldet.
- 2026-12-12 v0.3.0 mit identischen 14 Release-Dateien auf GitLab und GitHub gepusht. GitLab bleibt intern, GitHub öffentlich. Lokale Messdaten ausgeschlossen.
- 2026-12-12 GitHub v0.3.0 als Latest veröffentlicht. Beide Testworkflows und Release erfolgreich. Fünf Assets mit SHA256. GitLab main grün, Tag-Pipeline 648 läuft.
- 2026-12-12 GitLab Pipeline 648 erfolgreich, v0.3.0 auf beiden Plattformen neuestes Release. Alle 5 GitHub- und 4 GitLab-Downloads SHA256 geprüft. Beide Windows-EXEs melden 0.3.0. Lokale Installation unverändert.
- 2026-12-12 Lokal: Antworten und Multiline über FiSH im Backend, verschlüsselt je Zeile. CBC/ECB und volle Queue im Core getestet, 511 Tests grün. Öffentliche v0.3.0 noch ohne Fix.
- 2026-12-12 Tippstatus bei Abwahl gesperrt, Timer abgeräumt. Multiline behält Entwurf bei Fehler und begrenzt Verlauf auf 200. FiSH-Cache nur Modus, 256 Einträge, 30 Sekunden.
- 2026-12-12 Reaktionen und Echo-IDs als Zeilendeltas. Pro Nachricht 16 Symbole, 64 Nicks je Symbol, 128 Zuordnungen und 4096 Textbytes. Sechs gezielte UI-Tests bestanden.
- 2026-12-12 Offen aus früherem Review: Listenwechsel, Offset-Berechnung, Netzwerkzähler und Digest für Typing/Caps/Monitor.
- 2026-12-12 Endstand 574 Rust-, 91 UI- und 122 Browsertests grün, Lint und UI-Build bestanden. Backup C:\dev\Ferric-Modern-Preview\ferric-before-fish-20261212.exe.
- 2026-12-12 Produktiv lokal 0.3.0 mit FiSH-Fixes PID 11744, SHA256 780337D767708475C1D21958EDF48A7EAEE42AB5B96239BD709A6CD4479C16B0. Kein Push oder Release.
- 2026-12-12 Fixes nach Tests auf GitLab main 8e378d2 und GitHub main 6f06f76 gepusht. Kein neues Release.
