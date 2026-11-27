import { escapeHtml } from "./utils/ircColors.js";
import { EditorState, Prec, Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { indentUnit } from "@codemirror/language";
import { indentMore, indentLess, undo, redo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { closeLintPanel, forEachDiagnostic, forceLinting, lintGutter, linter, openLintPanel } from "@codemirror/lint";
import { mrcSupport, pythonSupport, scriptHighlight } from "./scriptLang.js";
import { t, has, applyI18n, onLanguageChange, translateBackend } from "./i18n/index.js";

// Script editor window: file list, text editor, toolbar and status line. This file
// owns the documents, saving and the dialogs; the editor owns the text and the caret.
// Languages and syntax colours live in scriptLang.js. All listeners that are not the
// editor's own are delegated on the root.

const LAST_FILE_KEY = "ferric-script-last";
const LINE_NUMBERS_KEY = "ferric-script-line-numbers";
const BACKUP_KEY = "ferric-script-backup";

// ---------------------------------------------------------------------------
// In-memory backend for the browser (outside Tauri)

const DEMO_EVENTS = `; demo-events.mrc - sample script, edits stay in memory
#greeter on
on *:JOIN:#sandbox:{
  if ($nick != $me) {
    set %greet.last $nick
    msg $chan Welcome, $nick $+ !
  }
  elseif ($nick == $me) { halt }
}
raw 001:*:{ echo -s Connected as $me }
ctcp *:VERSION:*:{ ctcpreply $nick VERSION sample 1.0 }
#greeter end

/*
  A block comment is shown as one comment,
  also when it covers several lines.
*/
menu channel,nicklist {
  Say hello: msg $chan hello $1
  -
  Query: /query $1
}
`;

const DEMO_ALIASES = `; demo-aliases.mrc - sample aliases, indented with tabs
alias -l countdown {
	var %i = $1
	while (%i > 0) {
		echo -a %i
		dec %i
	}
	return done
}

alias greet {
	if ($0 < 1) { echo -a Usage: /greet <nick> | return }
	/msg $1 Hello $1, this is $me $+ .
	goto end
	:end
}
`;

// The words the browser demo offers. The app asks the interpreter for its lists.
const DEMO_WORDS = {
  commands: [
    "echo", "msg", "notice", "me", "join", "part", "quit", "mode", "kick", "topic", "query", "say",
    "invite", "ban", "timer", "set", "unset", "var", "inc", "dec", "ctcpreply", "away", "raw",
  ],
  identifiers: [
    "me", "nick", "chan", "channel", "network", "time", "date", "duration", "len", "upper", "lower",
    "left", "right", "mid", "strip", "replace", "calc", "rand", "address", "host", "version",
    "ticks", "eval", "iif", "1", "2",
  ],
};

function createDemoBackend() {
  let clock = Date.now();
  const tick = () => ++clock;
  const files = new Map();
  const nameOk = (name) =>
    typeof name === "string" && name.length > 0 && name.length <= 128 &&
    /\.(mrc|py)$/i.test(name) && name.length > 3 && !/[\\/:*?"<>|\u0000-\u001f]/.test(name) && !name.includes("..");
  const fail = (code, message) => Object.assign(new Error(message), { code });
  const needName = (name) => {
    if (!nameOk(name)) throw fail("invalid_name", "Use a plain file name ending in .mrc or .py.");
  };
  files.set("demo-events.mrc", { content: DEMO_EVENTS, mtime: tick() });
  files.set("demo-aliases.mrc", { content: DEMO_ALIASES, mtime: tick() });

  const api = {
    async list() {
      return [...files.entries()]
        .map(([name, f]) => ({ name, size: f.content.length, mtime: f.mtime }))
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    },
    async read(name) {
      needName(name);
      const f = files.get(name);
      if (!f) throw fail("not_found", `${name} does not exist.`);
      return {
        name, content: f.content, mtime: f.mtime, size: f.content.length,
        encoding: "utf-8", eol: "crlf", mixedEol: false,
      };
    },
    async write(name, content, expectedMtime) {
      needName(name);
      const f = files.get(name);
      const current = f ? f.mtime : null;
      const expected = expectedMtime === undefined ? null : expectedMtime;
      if (expected !== current) throw fail("conflict", "The file changed on disk after it was opened.");
      if (!f) throw fail("conflict", "The file was deleted or renamed after it was opened.");
      if (content.length > 5 * 1024 * 1024) throw fail("too_large", "The text is larger than the 5 MB limit and was not saved.");
      f.content = content;
      f.mtime = tick();
      return f.mtime;
    },
    async create(name) {
      needName(name);
      if (files.has(name)) throw fail("exists", `${name} already exists.`);
      const f = { content: "", mtime: tick() };
      files.set(name, f);
      return { name, size: 0, mtime: f.mtime };
    },
    // The browser has no interpreter, so the demo does not check scripts.
    async check() {
      return [];
    },
    async words() {
      return DEMO_WORDS;
    },
  };

  // Test hook for the browser preview: simulate another program writing a file.
  window.__ferricScriptDemo = {
    add(name, content) { files.set(name, { content, mtime: tick() }); },
    touch(name, content) {
      const f = files.get(name);
      if (f) { f.content = content; f.mtime = tick(); }
    },
    text(name) { return files.has(name) ? files.get(name).content : null; },
  };
  return api;
}

// ---------------------------------------------------------------------------
// Editor

// The backend reports errors as an English message plus a code, and one code covers many
// messages. The patterns below map each message to a translation; anything unknown (such as an
// operating system error) is shown as it came.
const ERROR_PATTERNS = [
  [/^Enter a file name\.$/, "nameEmpty"],
  [/^The file name is too long\.$/, "nameLong"],
  [/^The file name must not start or end with a space\.$/, "nameSpace"],
  [/^The file name must not contain "\.\."\.$/, "nameDots"],
  [/^The file name contains a control character\.$/, "nameControl"],
  [/^Use a plain file name without folders\.$/, "nameFolders"],
  [/^Drive letters and stream names \(":"\) are not allowed\.$/, "nameDrive"],
  [/^The file name contains a character that is not allowed\.$/, "nameChar"],
  [/^Only \.mrc and \.py script files can be used\.$/, "nameExt"],
  [/^Enter a name before the extension\.$/, "nameBase"],
  [/^The name must not end with a dot or a space\.$/, "nameEnd"],
  [/^This name is reserved by the operating system\.$/, "nameReserved"],
  [/^Use a plain file name ending in \.mrc or \.py\.$/, "nameDemo"],
  [/^The file is outside the script folder\.$/, "outside"],
  [/^Links are not followed; the file must be a regular file in the script folder\.$/, "links"],
  [/^The name does not point to a file\.$/, "notFile"],
  [/^The file changed on disk after it was opened\.$/, "changed"],
  [/^The file was deleted or renamed after it was opened\.$/, "deleted"],
  [/^The file already exists on disk\.$/, "existsDisk"],
  [/^This file is stored as Windows-1252 and cannot hold the character U\+([0-9A-F]+) \(line (\d+)\)\. Remove it to save\.$/, "encoding", ["code", "line"]],
  [/^(.+) is stored as UTF-16, which the editor does not support\.$/, "utf16", ["name"]],
  [/^(.+) contains binary data and cannot be opened as text\.$/, "binary", ["name"]],
  [/^(.+) is larger than the 5 MB limit and was not backed up or saved\.$/, "largeBackup", ["name"]],
  [/^(.+) is larger than the 5 MB limit\.$/, "largeFile", ["name"]],
  [/^The text is larger than the 5 MB limit and was not saved\.$/, "largeText"],
  [/^The backup name is occupied by something that is not a regular file\.$/, "backupBusy"],
  [/^(.+) already exists\.$/, "exists", ["name"]],
];

function errorText(message) {
  const text = String(message ?? "");
  for (const [pattern, key, names] of ERROR_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const params = {};
    (names || []).forEach((name, i) => { params[name] = match[i + 1]; });
    return t(`se.err.${key}`, params);
  }
  return translateBackend(text);
}

function normalizeError(err) {
  if (err && typeof err === "object" && typeof err.message === "string") {
    return { code: err.code || "io", message: err.message };
  }
  return { code: "io", message: String(err || "Unknown error") };
}

function detectIndent(text, name = "") {
  let tabs = 0;
  let spaces = 0;
  let pos = 0;
  const isPy = /\.py$/i.test(name);
  for (let n = 0; n < 1000 && pos < text.length; n++) {
    const c = text.charCodeAt(pos);
    if (c === 9) tabs++;
    else if (c === 32 && text.charCodeAt(pos + 1) === 32) spaces++;
    const nl = text.indexOf("\n", pos);
    if (nl === -1) break;
    pos = nl + 1;
  }
  if (tabs === 0 && spaces === 0) {
    return isPy ? "    " : "\t";
  }
  return spaces > tabs ? (isPy ? "    " : "  ") : "\t";
}

function encodingLabel(enc) {
  if (enc === "utf-8-bom") return "UTF-8 BOM";
  if (enc === "windows-1252") return "Windows-1252";
  return "UTF-8";
}

function formatKb(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

/** The files the syntax check reads. `connectd.mrc` is the server list, not a script. */
function isScript(name) {
  return /\.(mrc|py)$/i.test(name) && name.toLowerCase() !== "connectd.mrc";
}

/** One answer of the check as the editor shows it. `content` is the text the answer was made for. */
export function diagnostic(d, content) {
  if (!(d.line >= 1) || d.line > content.lines) return null;
  const line = content.line(d.line);
  if (!d.col) return { from: line.from, to: line.to, severity: d.severity, message: d.message };
  const last = content.line(Math.min(Math.max(d.end_line || d.line, 1), content.lines));
  const from = Math.min(line.from + d.col - 1, line.to);
  const to = Math.max(from, Math.min(last.from + (d.end_col || d.col + 1) - 1, last.to));
  return { from, to, severity: d.severity, message: d.message };
}

export function createScriptEditor({ isTauri, onStatus = null }) {
  // Messages about loading and unloading go to the main window's status when a callback is given.
  const reportStatus = (text) => {
    // The editor's own status line, then the main window's status (behind the editor).
    setMessage(text);
    if (typeof onStatus === "function") onStatus(text);
    else window.alert(text);
  };
  let api = null;
  let root = null;
  let els = null;
  let view = null;
  let isOpen = false;
  let appWasInert = false;
  let returnFocus = null;

  let files = [];
  let treeCollapsed = false;
  let treeSig = null;
  let listError = "";

  // Open document. `text` mirrors the editor so only input events refresh it.
  let doc = null; // { name, saved, mtime, encoding, eol, mixed, indent }
  let text = "";
  let dirty = false;
  let loadToken = 0;
  let busy = false;
  let checkNote = ""; // why the syntax check is off, or ""

  let dialogState = null;

  const getApi = () => {
    if (api) return api;
    if (isTauri) {
      const call = async (cmd, args) => {
        const { invoke } = await import("@tauri-apps/api/core");
        return invoke(cmd, args);
      };
      api = {
        list: () => call("list_script_files"),
        read: (name) => call("read_script_file", { name }),
        write: (name, content, expectedMtime) =>
          call("write_script_file", { name, content, expectedMtime, backup: backupOnSave }),
        create: (name) => call("create_script_file", { name }),
        check: (name, content) => call("check_script_text", { name, content }),
        words: () => call("script_words"),
      };
    } else {
      api = createDemoBackend();
    }
    return api;
  };

  let words = null;
  // The interpreter's built-in command and identifier names, asked for once.
  const getWords = () =>
    (words ||= getApi().words().catch(() => ({ commands: [], identifiers: [] })));

  // ---- DOM ---------------------------------------------------------------

  function buildDom() {
    root = document.createElement("div");
    root.id = "script-editor-root";
    root.className = "se-overlay";
    root.dataset.seRoot = "";
    root.hidden = true;
    root.innerHTML = `
      <div class="se-window" role="dialog" aria-modal="true" aria-labelledby="se-title" tabindex="-1">
        <div class="se-titlebar">
          <span id="se-title" class="se-title" data-i18n="se.title">Ferric Scripts Editor</span>
          <span id="se-title-file" class="se-title-file"></span>
          <button type="button" class="se-close" data-se-action="close" aria-label="Close script editor" title="Close (Esc)" data-i18n-aria-label="se.closeAria" data-i18n-title="se.closeTitle">✕</button>
        </div>

        <div class="se-menubar" role="menubar" aria-label="Script editor menu" data-i18n-aria-label="se.menuAria">
          <details class="menu-dropdown">
            <summary role="menuitem" data-i18n="se.file">File</summary>
            <div class="menu-popover" role="menu">
              <button type="button" role="menuitem" class="has-key" data-se-action="new"><span data-i18n="se.new">New…</span></button>
              <button type="button" role="menuitem" class="has-key" data-se-action="save"><span data-i18n="se.save">Save</span><kbd class="menu-key">Ctrl+S</kbd></button>
              <button type="button" role="menuitem" class="has-key" data-se-action="reload"><span data-i18n="se.reloadDisk">Reload from disk</span></button>
              <div class="menu-separator" role="separator"></div>
              <button type="button" role="menuitem" class="has-key" data-se-action="close"><span data-i18n="se.close">Close</span><kbd class="menu-key">Esc</kbd></button>
            </div>
          </details>
          <details class="menu-dropdown">
            <summary role="menuitem" data-i18n="se.edit">Edit</summary>
            <div class="menu-popover" role="menu">
              <button type="button" role="menuitem" class="has-key" data-se-action="find"><span data-i18n="se.find">Find…</span><kbd class="menu-key">Ctrl+F</kbd></button>
              <button type="button" role="menuitem" class="has-key" data-se-action="goto"><span data-i18n="se.goto">Go to line…</span><kbd class="menu-key">Ctrl+G</kbd></button>
              <button type="button" role="menuitem" class="has-key" data-se-action="problems"><span data-i18n="se.problems">Problems</span><kbd class="menu-key">Ctrl+Shift+M</kbd></button>
            </div>
          </details>
          <details class="menu-dropdown">
            <summary role="menuitem" data-i18n="se.options">Options</summary>
            <div class="menu-popover" role="menu">
              <button type="button" role="menuitemcheckbox" aria-checked="true" data-se-action="toggle-line-numbers" data-i18n="se.lineNumbers">Line Numbers</button>
              <button type="button" role="menuitemcheckbox" aria-checked="true" data-se-action="toggle-backup" data-i18n="se.backup">Backup File on Save</button>
            </div>
          </details>
        </div>

        <div class="app-toolbar se-toolbar" role="toolbar" aria-label="Script editor actions" data-i18n-aria-label="se.toolbarAria">
          <div class="toolbar-group">
            <button type="button" class="toolbar-button" data-se-action="new" data-i18n="se.tbNew">New</button>
            <button type="button" id="se-btn-save" class="toolbar-button" data-se-action="save" disabled data-i18n="se.save">Save</button>
            <button type="button" id="se-btn-reload" class="toolbar-button" data-se-action="reload" disabled data-i18n="se.tbReload">Reload</button>
            <button type="button" id="se-btn-load" class="toolbar-button" data-se-action="load-script" disabled title="Load the saved script into the interpreter (like /scriptload)" data-i18n-title="se.loadTitle" data-i18n="se.tbLoad">Load</button>
            <button type="button" id="se-btn-unload" class="toolbar-button" data-se-action="unload-script" disabled title="Unload this script's aliases (like /scriptunload)" data-i18n-title="se.unloadTitle" data-i18n="se.tbUnload">Unload</button>
          </div>
          <span class="toolbar-divider" aria-hidden="true"></span>
          <div class="toolbar-group">
            <button type="button" class="toolbar-button" data-se-action="undo" data-i18n="se.undo">Undo</button>
            <button type="button" class="toolbar-button" data-se-action="redo" data-i18n="se.redo">Redo</button>
          </div>
          <span class="toolbar-divider" aria-hidden="true"></span>
          <div class="toolbar-group">
            <button type="button" class="toolbar-button" data-se-action="find" data-i18n="se.tbFind">Find</button>
            <button type="button" class="toolbar-button" data-se-action="goto" data-i18n="se.tbGoto">Go to line</button>
            <button type="button" class="toolbar-button" data-se-action="problems" title="Problems of the syntax check (Ctrl+Shift+M)" data-i18n="se.tbProblems" data-i18n-title="se.tbProblemsTitle">Problems</button>
          </div>
        </div>

        <div class="se-body">
          <nav class="se-tree" aria-label="Script files" data-i18n-aria-label="se.treeAria">
            <div id="se-tree" class="se-tree-list" role="tree"></div>
          </nav>
          <section class="se-main">
            <div id="se-editor" class="se-editor" hidden></div>
            <div id="se-placeholder" class="se-placeholder"></div>
          </section>
        </div>

        <footer class="se-status">
          <span id="se-st-pos" class="se-st-pos">Ln 1, Col 1</span>
          <span id="se-st-lint" class="se-st-lint" role="button" tabindex="0" data-se-action="problems" hidden></span>
          <span id="se-st-enc">UTF-8</span>
          <span id="se-st-eol">CRLF</span>
          <span id="se-st-mod" class="se-st-mod" data-i18n="se.modified">Modified</span>
          <span id="se-st-msg" class="se-st-msg" role="status" aria-live="polite"></span>
        </footer>

        <div id="se-dialog-layer" class="se-dialog-layer" hidden></div>
      </div>
    `;
    document.body.appendChild(root);
    applyI18n(root);
    onLanguageChange(() => {
      applyI18n(root);
      if (isOpen) {
        refreshList();
        if (doc) updateStatus();
      }
    });

    const q = (id) => root.querySelector(`#${id}`);
    els = {
      window: root.querySelector(".se-window"),
      titleFile: q("se-title-file"),
      saveBtn: q("se-btn-save"),
      reloadBtn: q("se-btn-reload"),
      loadBtn: q("se-btn-load"),
      unloadBtn: q("se-btn-unload"),
      tree: q("se-tree"),
      editor: q("se-editor"),
      placeholder: q("se-placeholder"),
      stPos: q("se-st-pos"),
      stLint: q("se-st-lint"),
      stEnc: q("se-st-enc"),
      stEol: q("se-st-eol"),
      stMod: q("se-st-mod"),
      stMsg: q("se-st-msg"),
      dialogLayer: q("se-dialog-layer"),
    };

    attachEvents();
    applyLineNumbers();
    applyBackupOption();
  }

  // ---- Text editor --------------------------------------------------------

  // Tab inserts the indent unit at the caret. With a selection it indents the selected
  // lines, like Shift+Tab indents them less.
  function tabKey(v) {
    const { state } = v;
    if (state.selection.ranges.some((r) => !r.empty)) return indentMore(v);
    v.dispatch({ ...state.replaceSelection(state.facet(indentUnit)[0]), scrollIntoView: true, userEvent: "input.type" });
    return true;
  }

  // The keys the editor handles itself while it has the caret. The root listener handles
  // the same keys for the rest of the window, and Esc.
  const editorKeys = Prec.high(keymap.of([
    { key: "Mod-s", run: () => { save(); return true; } },
    { key: "Mod-g", run: () => { gotoLine(); return true; } },
    { key: "Tab", run: tabKey, shift: indentLess },
  ]));

  const lineNumbersComp = new Compartment();

  // Checks the open script after a pause. The editor drops an answer that comes late.
  const syntaxCheck = linter(async (v) => {
    if (!doc || !isScript(doc.name)) return [];
    const content = v.state.doc;
    try {
      const found = await getApi().check(doc.name, content.toString());
      setCheckNote("");
      return found.map((d) => diagnostic(d, content)).filter(Boolean);
    } catch (err) {
      setCheckNote(normalizeError(err).message);
      return [];
    }
  }, { delay: 500 });

  const editorExtensions = () => [
    basicSetup,
    scriptHighlight,
    lintGutter(),
    lineNumbersComp.of(showLineNumbers ? lineNumbers() : []),
    syntaxCheck,
    editorKeys,
    EditorView.updateListener.of(onEditorUpdate),
  ];

  function documentState(content, name) {
    return EditorState.create({
      doc: content,
      extensions: editorExtensions().concat([
        /\.py$/i.test(name) ? pythonSupport() : mrcSupport(getWords()),
        indentUnit.of(doc.indent),
      ]),
    });
  }

  function ensureView() {
    if (view) return;
    view = new EditorView({ parent: els.editor, state: EditorState.create({ extensions: editorExtensions() }) });
  }

  function focusEditor() {
    if (view) view.focus();
  }

  function onEditorUpdate(update) {
    if (update.docChanged) {
      text = update.state.doc.toString();
      checkDirty();
    }
    if (update.selectionSet) updateStatus();
    if (update.docChanged || update.diagnosticsChanged) updateLintStatus(update.state);
  }

  function updateStatus() {
    if (!doc || !view) return;
    const { from, to } = view.state.selection.main;
    const line = view.state.doc.lineAt(from);
    let label = t("se.pos", { line: line.number, col: from - line.from + 1 });
    if (to > from) label += t("se.selected", { count: to - from });
    if (els.stPos.textContent !== label) els.stPos.textContent = label;
  }

  function setCheckNote(note) {
    if (note === checkNote) return;
    checkNote = note;
    if (note) setMessage(`Syntax check off: ${note}`, "error");
  }

  function updateLintStatus(state) {
    if (!doc) return;
    const checked = isScript(doc.name);
    let errors = 0;
    let warnings = 0;
    forEachDiagnostic(state, (d) => { if (d.severity === "error") errors++; else warnings++; });
    const label = checkNote ? "Syntax check off"
      : !checked ? ""
        : errors || warnings ? `${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}`
          : "No problems";
    els.stLint.hidden = !label;
    if (els.stLint.textContent !== label) els.stLint.textContent = label;
    els.stLint.title = checkNote || (checked ? "Problems (Ctrl+Shift+M). F8 goes to the next one." : "");
    els.stLint.classList.toggle("has-errors", errors > 0);
    els.stLint.classList.toggle("has-warnings", errors === 0 && warnings > 0);
  }

  function toggleProblems() {
    if (!doc || !view) return;
    if (view.dom.querySelector(".cm-lintPanel")) closeLintPanel(view);
    else openLintPanel(view);
  }

  // ---- Document state ---------------------------------------------------

  function setMessage(message, kind = "") {
    els.stMsg.textContent = message;
    els.stMsg.className = `se-st-msg${kind ? ` is-${kind}` : ""}`;
  }

  // Loads the saved file into the interpreter, like /scriptload. connectd.mrc is the server list, not a script.
  async function loadIntoInterpreter() {
    if (!doc) return;
    if (doc.name.toLowerCase() === "connectd.mrc") {
      reportStatus("connectd.mrc is the server list, not a script.");
      return;
    }
    if (dirty) {
      reportStatus(t("se.saveFirst"));
      return;
    }
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const notices = await invoke("load_script_aliases", { name: doc.name });
      reportStatus(notices.length ? `${doc.name} loaded with ${notices.length} problem(s).` : `${doc.name} loaded.`);
      for (const notice of notices) reportStatus(notice);
    } catch (e) {
      reportStatus(t("se.loadFailed", { error: errorText(e?.message || e) }));
    }
  }

  async function unloadFromInterpreter() {
    if (!doc) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const unloaded = await invoke("unload_script_aliases", { name: doc.name });
      reportStatus(unloaded ? `${doc.name} unloaded.` : `${doc.name} was not loaded.`);
    } catch (e) {
      reportStatus(t("se.unloadFailed", { error: errorText(e?.message || e) }));
    }
  }

  function applyDirtyUI() {
    els.stMod.classList.toggle("is-on", dirty);
    els.saveBtn.disabled = !doc || !dirty;
    if (els.loadBtn) els.loadBtn.disabled = !doc || dirty;
    if (els.unloadBtn) els.unloadBtn.disabled = !doc;
    els.titleFile.textContent = doc ? `– ${doc.name}${dirty ? " *" : ""}` : "";
    const cur = els.tree.querySelector(".se-file.is-current");
    if (cur) cur.classList.toggle("is-dirty", dirty);
    reportDirty();
  }

  let reportedDirty = false;
  function reportDirty() {
    if (reportedDirty === dirty) return;
    reportedDirty = dirty;
    if (isTauri) {
      import("@tauri-apps/api/core")
        .then(({ invoke }) => invoke("set_scripts_dirty", { dirty }))
        .catch(() => { });
    }
  }

  function checkDirty() {
    const now = Boolean(doc) && text !== doc.saved;
    if (now === dirty) return;
    dirty = now;
    if (dirty && els.stMsg.classList.contains("is-ok")) setMessage("");
    applyDirtyUI();
  }

  function showDocument(next) {
    doc = next;
    text = next.saved;
    ensureView();
    els.editor.hidden = false;
    view.setState(documentState(text, next.name));
    els.placeholder.hidden = true;
    els.stEnc.textContent = encodingLabel(next.encoding);
    els.stEol.textContent = `${next.eol === "lf" ? "LF" : "CRLF"}${next.mixed ? t("se.mixed") : ""}`;
    els.stEol.title = next.mixed
      ? t("se.mixedEol")
      : "";
    els.reloadBtn.disabled = false;
    dirty = false;
    setCheckNote("");
    updateStatus();
    updateLintStatus(view.state);
    applyDirtyUI();
    forceLinting(view);
    try { localStorage.setItem(LAST_FILE_KEY, next.name); } catch { }
  }

  function showNoDocument(message) {
    doc = null;
    text = "";
    dirty = false;
    els.editor.hidden = true;
    els.placeholder.hidden = false;
    els.placeholder.textContent = message;
    els.reloadBtn.disabled = true;
    els.stPos.textContent = "";
    els.stLint.hidden = true;
    els.stEnc.textContent = "";
    els.stEol.textContent = "";
    applyDirtyUI();
  }

  // ---- File list and tree -----------------------------------------------

  async function refreshList() {
    try {
      const list = await getApi().list();
      files = Array.isArray(list) ? list : [];
      listError = "";
    } catch (err) {
      files = [];
      listError = normalizeError(err).message;
    }
    renderTree(true);
  }

  function renderTree(force = false) {
    const currentName = doc ? doc.name : "";
    const items = files.map((f) => `
      <div class="se-file${f.name === currentName ? " is-current" : ""}${f.name === currentName && dirty ? " is-dirty" : ""}" role="treeitem" tabindex="0" aria-selected="${f.name === currentName}" data-file="${escapeHtml(f.name)}" title="${escapeHtml(f.name)} (${formatKb(f.size)})">
        <span class="se-file-label"><span class="se-file-icon" aria-hidden="true"></span><span class="se-file-name">${escapeHtml(f.name)}</span></span>
        <span class="se-file-dirty" aria-hidden="true"></span>
      </div>`).join("");
    const empty = listError
      ? `<div class="se-tree-empty is-error">${escapeHtml(errorText(listError))}</div>`
      : (files.length === 0 ? `<div class="se-tree-empty">${escapeHtml(t("se.noFiles"))}</div>` : "");
    const html = `
      <div class="se-tree-node${treeCollapsed ? "" : " is-open"}">
        <button type="button" class="tree-box" data-se-action="toggle-tree" aria-expanded="${!treeCollapsed}" aria-label="${escapeHtml(treeCollapsed ? t("se.expandList") : t("se.collapseList"))}"></button>
        <span class="se-tree-root-name">${escapeHtml(t("se.scripts"))}</span>
        <span class="se-tree-count">${files.length}</span>
      </div>
      <div class="se-tree-children" role="group"${treeCollapsed ? " hidden" : ""}>${items}${empty}</div>`;
    const sig = `${currentName}|${dirty}|${html}`;
    if (!force && sig === treeSig) return;
    treeSig = sig;
    const hadFocus = els.tree.contains(document.activeElement) ? document.activeElement.dataset.file : null;
    els.tree.innerHTML = html;
    if (hadFocus) {
      for (const el of els.tree.querySelectorAll(".se-file")) {
        if (el.dataset.file === hadFocus) { el.focus({ preventScroll: true }); break; }
      }
    }
  }

  // ---- Dialogs ----------------------------------------------------------

  function showDialog({ title, message, label, value, buttons, cancelId, validate }) {
    return new Promise((resolve) => {
      const hasInput = label !== undefined;
      const defaultBtn = buttons.find((b) => b.primary) || buttons[0];
      dialogState = { resolve, buttons, cancelId, hasInput, validate, defaultId: defaultBtn.id, opener: document.activeElement };
      els.dialogLayer.innerHTML = `
        <div class="se-dialog" role="alertdialog" aria-modal="true" aria-labelledby="se-dlg-title" aria-describedby="se-dlg-msg">
          <div id="se-dlg-title" class="se-dialog-title">${escapeHtml(title)}</div>
          <div class="se-dialog-body">
            <p id="se-dlg-msg" class="se-dialog-msg">${escapeHtml(message || "")}</p>
            ${hasInput ? `<label class="form-label" for="se-dlg-input">${escapeHtml(label)}</label><input id="se-dlg-input" class="form-input" autocomplete="off" spellcheck="false" value="${escapeHtml(value || "")}" />` : ""}
            <div id="se-dlg-error" class="form-error" role="alert" hidden></div>
          </div>
          <div class="se-dialog-buttons">
            ${buttons.map((b) => `<button type="button" class="btn${b.primary ? " btn-primary" : ""}" data-se-dlg="${escapeHtml(b.id)}">${escapeHtml(b.label)}</button>`).join("")}
          </div>
        </div>`;
      els.dialogLayer.hidden = false;
      const input = els.dialogLayer.querySelector("#se-dlg-input");
      if (input) {
        input.focus();
        input.select();
      } else {
        els.dialogLayer.querySelector(`[data-se-dlg="${CSS.escape(defaultBtn.id)}"]`).focus();
      }
    });
  }

  function dialogError(message) {
    const box = els.dialogLayer.querySelector("#se-dlg-error");
    if (!box) return;
    box.textContent = message;
    box.hidden = !message;
  }

  function finishDialog(id) {
    const d = dialogState;
    if (!d) return;
    const input = els.dialogLayer.querySelector("#se-dlg-input");
    const value = input ? input.value : undefined;
    if (id !== d.cancelId && d.validate) {
      const problem = d.validate(id, value);
      if (problem) {
        dialogError(problem);
        if (input) input.focus();
        return;
      }
    }
    dialogState = null;
    els.dialogLayer.hidden = true;
    els.dialogLayer.innerHTML = "";
    if (d.opener && d.opener.isConnected && root.contains(d.opener)) d.opener.focus();
    else if (doc) focusEditor();
    d.resolve({ id, value });
  }

  function handleDialogKey(e) {
    const d = dialogState;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finishDialog(d.cancelId);
    } else if (e.key === "Enter" && e.target.tagName === "INPUT") {
      e.preventDefault();
      finishDialog(d.defaultId);
    } else if (e.key === "Tab") {
      const focusable = [...els.dialogLayer.querySelectorAll("input, button")];
      if (!focusable.length) return;
      const idx = focusable.indexOf(document.activeElement);
      const next = e.shiftKey ? (idx <= 0 ? focusable.length - 1 : idx - 1) : (idx + 1) % focusable.length;
      e.preventDefault();
      focusable[next].focus();
    }
  }

  function notice(title, message) {
    return showDialog({ title, message, buttons: [{ id: "ok", label: t("common.ok"), primary: true }], cancelId: "ok" });
  }

  // ---- Saving, loading, guarding ----------------------------------------

  async function loadFile(name) {
    const token = ++loadToken;
    try {
      const r = await getApi().read(name);
      if (token !== loadToken) return false;
      showDocument({
        name: r.name || name,
        saved: r.content,
        mtime: r.mtime,
        encoding: r.encoding,
        eol: r.eol,
        mixed: Boolean(r.mixedEol),
        indent: detectIndent(r.content, r.name || name),
      });
      renderTree(true);
      setMessage("");
      return true;
    } catch (err) {
      if (token !== loadToken) return false;
      console.error(`Cannot open ${name}:`, err);
      const e = normalizeError(err);
      setMessage(errorText(e.message), "error");
      await notice(t("se.cannotOpen"), errorText(e.message));
      return false;
    }
  }

  async function save() {
    if (!doc || busy) return false;
    if (!dirty) {
      setMessage(t("se.noChanges"));
      return true;
    }
    const savingDoc = doc;
    busy = true;
    try {
      const content = view ? view.state.doc.toString() : text;
      try {
        const mtime = await getApi().write(savingDoc.name, content, savingDoc.mtime);
        if (!isOpen || doc !== savingDoc) return false;
        return await afterSave(content, mtime);
      } catch (err) {
        if (!isOpen || doc !== savingDoc) return false;
        const e = normalizeError(err);
        if (e.code === "conflict") return await resolveConflict(content, errorText(e.message));
        setMessage(errorText(e.message), "error");
        await notice(t("se.cannotSave"), errorText(e.message));
        return false;
      }
    } finally {
      busy = false;
    }
  }

  async function afterSave(content, mtime) {
    doc.saved = content;
    doc.mtime = mtime;
    checkDirty();
    const now = new Date();
    setMessage(t("se.saved", { time: `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}` }), "ok");
    refreshList();
    return true;
  }

  async function resolveConflict(content, detail) {
    const choice = await showDialog({
      title: t("se.changedTitle"),
      message: t("se.changedMsg", { name: doc.name, detail }),
      buttons: [
        { id: "reload", label: t("se.reloadTitle") },
        { id: "overwrite", label: t("se.overwrite") },
        { id: "cancel", label: t("common.cancel"), primary: true },
      ],
      cancelId: "cancel",
    });
    if (choice.id === "reload") {
      await refreshList();
      return (await loadFile(doc.name)) && false;
    }
    if (choice.id !== "overwrite") {
      setMessage(t("se.notSaved"), "error");
      return false;
    }
    try {
      // Take the modification time that is on disk now and retry once.
      const list = await getApi().list();
      files = Array.isArray(list) ? list : files;
      const current = files.find((f) => f.name === doc.name);
      const mtime = await getApi().write(doc.name, content, current ? current.mtime : null);
      return await afterSave(content, mtime);
    } catch (err) {
      const e = normalizeError(err);
      setMessage(errorText(e.message), "error");
      await notice(t("se.cannotSave"), errorText(e.message));
      return false;
    }
  }

  /** Resolves true when the caller may leave the current document. */
  async function guardUnsaved() {
    if (!doc || !dirty) return true;
    const choice = await showDialog({
      title: t("se.unsavedTitle"),
      message: t("se.unsavedMsg", { name: doc.name }),
      buttons: [
        { id: "save", label: t("se.save"), primary: true },
        { id: "discard", label: t("se.discard") },
        { id: "cancel", label: t("common.cancel") },
      ],
      cancelId: "cancel",
    });
    if (choice.id === "save") return save();
    return choice.id === "discard";
  }

  async function selectFile(name) {
    if (doc && doc.name === name) {
      focusEditor();
      return;
    }
    if (!(await guardUnsaved())) return;
    await loadFile(name);
    if (doc) focusEditor();
  }

  async function reloadFromDisk() {
    if (!doc) return;
    if (dirty) {
      const choice = await showDialog({
        title: t("se.reloadTitle"),
        message: t("se.reloadMsg", { name: doc.name }),
        buttons: [
          { id: "reload", label: t("se.tbReload"), primary: true },
          { id: "cancel", label: t("common.cancel") },
        ],
        cancelId: "cancel",
      });
      if (choice.id !== "reload") return;
    }
    const name = doc.name;
    await refreshList();
    if (await loadFile(name)) setMessage(t("se.reloaded"), "ok");
  }

  async function newFile() {
    if (!(await guardUnsaved())) return;
    let value = "";
    for (;;) {
      const choice = await showDialog({
        title: t("se.newTitle"),
        message: t("se.newMsg"),
        label: t("se.fileName"),
        value,
        buttons: [
          { id: "create", label: t("se.create"), primary: true },
          { id: "cancel", label: t("common.cancel") },
        ],
        cancelId: "cancel",
        validate: (_id, v) => (v && v.trim() ? null : t("se.enterName")),
      });
      if (choice.id !== "create") return;
      let name = (choice.value || "").trim();
      if (!/\.(mrc|py)$/i.test(name)) name += ".mrc";
      try {
        const info = await getApi().create(name);
        await refreshList();
        await loadFile(info.name || name);
        if (doc) focusEditor();
        return;
      } catch (err) {
        const e = normalizeError(err);
        value = name;
        setMessage(errorText(e.message), "error");
        await notice(t("se.cannotCreate"), errorText(e.message));
      }
    }
  }

  async function requestClose() {
    if (!isOpen || dialogState) return;
    if (!(await guardUnsaved())) return;
    closeNow();
  }

  function closeNow() {
    isOpen = false;
    loadToken++;
    root.hidden = true;
    const app = document.getElementById("app");
    if (app) app.inert = appWasInert;
    showNoDocument("");
    if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
  }

  async function open() {
    if (!root) buildDom();
    if (isOpen) {
      if (doc && !dialogState) focusEditor();
      return;
    }
    returnFocus = document.activeElement;
    isOpen = true;
    const app = document.getElementById("app");
    appWasInert = app ? app.inert : false;
    if (app) app.inert = true;
    root.hidden = false;
    if (view) view.requestMeasure();
    for (const menu of root.querySelectorAll("details[open]")) menu.open = false;
    setMessage("");
    showNoDocument(t("se.loading"));
    await refreshList();
    if (!isOpen) return;

    let last = "";
    try { last = localStorage.getItem(LAST_FILE_KEY) || ""; } catch { }
    const target = files.find((f) => f.name === last) || files[0];
    if (target) {
      await loadFile(target.name);
      if (doc) focusEditor();
    } else {
      showNoDocument(listError ? t("se.folderUnreadable") : t("se.noFilesYet"));
      root.querySelector(".se-window").focus();
    }
  }

  // ---- Editing commands -------------------------------------------------

  function openFind() {
    if (!doc || !view) return;
    view.focus();
    openSearchPanel(view);
  }

  async function gotoLine() {
    if (!doc || !view) return;
    const total = view.state.doc.lines;
    const choice = await showDialog({
      title: t("se.gotoTitle"),
      message: t("se.gotoMsg", { total }),
      label: t("se.lineNumber"),
      value: String(view.state.doc.lineAt(view.state.selection.main.head).number),
      buttons: [
        { id: "go", label: t("se.go"), primary: true },
        { id: "cancel", label: t("common.cancel") },
      ],
      cancelId: "cancel",
      validate: (_id, v) => {
        const n = Number(String(v).trim());
        return Number.isInteger(n) && n >= 1 && n <= total ? null : t("se.enterNumber", { total });
      },
    });
    if (choice.id !== "go") return;
    const n = Number(String(choice.value).trim());
    const pos = view.state.doc.line(Math.min(n, view.state.doc.lines)).from;
    view.focus();
    view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
  }

  // ---- Events (delegated on the root) -----------------------------------

  function readLineNumbers() {
    try {
      return localStorage.getItem(LINE_NUMBERS_KEY) !== "off";
    } catch { }
    return true;
  }

  let showLineNumbers = readLineNumbers();

  function readBackupOnSave() {
    try {
      return localStorage.getItem(BACKUP_KEY) !== "off";
    } catch { }
    return true;
  }

  let backupOnSave = readBackupOnSave();

  function applyLineNumbers() {
    if (view) view.dispatch({ effects: lineNumbersComp.reconfigure(showLineNumbers ? lineNumbers() : []) });
    root.querySelector('[data-se-action="toggle-line-numbers"]')?.setAttribute("aria-checked", String(showLineNumbers));
  }

  function applyBackupOption() {
    root.querySelector('[data-se-action="toggle-backup"]')?.setAttribute("aria-checked", String(backupOnSave));
  }

  function runAction(action, target) {
    switch (action) {
      case "close": requestClose(); break;
      case "new": newFile(); break;
      case "save": save(); break;
      case "reload": reloadFromDisk(); break;
      case "load-script": loadIntoInterpreter(); break;
      case "unload-script": unloadFromInterpreter(); break;
      case "undo": if (view) { focusEditor(); undo(view); } break;
      case "redo": if (view) { focusEditor(); redo(view); } break;
      case "find": openFind(); break;
      case "goto": gotoLine(); break;
      case "problems": toggleProblems(); break;
      case "toggle-line-numbers":
        showLineNumbers = !showLineNumbers;
        try {
          localStorage.setItem(LINE_NUMBERS_KEY, showLineNumbers ? "on" : "off");
        } catch { }
        applyLineNumbers();
        break;
      case "toggle-backup":
        backupOnSave = !backupOnSave;
        try {
          localStorage.setItem(BACKUP_KEY, backupOnSave ? "on" : "off");
        } catch { }
        applyBackupOption();
        break;
      case "toggle-tree":
        treeCollapsed = !treeCollapsed;
        renderTree(true);
        break;
      default: break;
    }
    void target;
  }

  function attachEvents() {
    root.addEventListener("click", (e) => {
      const dlg = e.target.closest("[data-se-dlg]");
      if (dlg) {
        finishDialog(dlg.dataset.seDlg);
        return;
      }
      if (dialogState) return;

      const actionEl = e.target.closest("[data-se-action]");
      if (actionEl) {
        const menu = actionEl.closest("details");
        if (menu) menu.open = false;
        runAction(actionEl.dataset.seAction, actionEl);
        return;
      }
      const file = e.target.closest(".se-file");
      if (file) {
        selectFile(file.dataset.file);
        return;
      }
      // The scrim does not close the editor; an accidental click must not lose work.
      if (e.target === root) focusEditor();
    });

    // Keep the caret in the text when a toolbar button is pressed.
    root.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      const btn = e.target.closest(".se-toolbar [data-se-action]");
      if (btn) e.preventDefault();
    });

    root.addEventListener("keydown", onKeyDown);
  }

  function onKeyDown(e) {
    if (dialogState) {
      handleDialogKey(e);
      return;
    }
    // The editor handled the key (a search panel, a completion, a selection); it is not ours.
    if (e.defaultPrevented) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key;
    const lower = key.length === 1 ? key.toLowerCase() : key;

    if (key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      const openMenu = root.querySelector("details[open]");
      if (openMenu) {
        openMenu.open = false;
        return;
      }
      requestClose();
      return;
    }

    if (e.altKey && !ctrl && e.code === "KeyR") {
      e.preventDefault();
      return;
    }
    if (ctrl && !e.altKey && lower === "s") {
      e.preventDefault();
      save();
      return;
    }
    if (ctrl && !e.altKey && lower === "f") {
      e.preventDefault();
      openFind();
      return;
    }
    if (ctrl && !e.altKey && lower === "g") {
      e.preventDefault();
      gotoLine();
      return;
    }
    if (e.target === els.stLint && (key === "Enter" || key === " ")) {
      e.preventDefault();
      toggleProblems();
      return;
    }

    const item = e.target.closest ? e.target.closest(".se-file") : null;
    if (item) {
      const all = [...els.tree.querySelectorAll(".se-file")];
      const idx = all.indexOf(item);
      if (key === "ArrowDown" && idx < all.length - 1) { e.preventDefault(); all[idx + 1].focus(); }
      else if (key === "ArrowUp" && idx > 0) { e.preventDefault(); all[idx - 1].focus(); }
      else if (key === "Home") { e.preventDefault(); all[0].focus(); }
      else if (key === "End") { e.preventDefault(); all[all.length - 1].focus(); }
      else if (key === "Enter" || key === " ") { e.preventDefault(); selectFile(item.dataset.file); }
    }
  }

  // ---- Leaving the app with unsaved changes -----------------------------

  window.addEventListener("beforeunload", (e) => {
    if (isOpen && dirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  async function exitApp() {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("exit_after_script_prompt");
    } catch { }
  }

  async function onAppCloseRequested() {
    if (!isOpen || !dirty || dialogState) {
      if (!dialogState) await exitApp();
      return;
    }
    const choice = await showDialog({
      title: t("se.unsavedTitle"),
      message: t("se.closeMsg", { name: doc.name }),
      buttons: [
        { id: "save", label: t("se.save"), primary: true },
        { id: "discard", label: t("se.dontSave") },
        { id: "cancel", label: t("common.cancel") },
      ],
      cancelId: "cancel",
    });
    if (choice.id === "discard") await exitApp();
    else if (choice.id === "save" && (await save())) await exitApp();
  }

  if (isTauri) {
    import("@tauri-apps/api/event")
      .then(({ listen }) => listen("script-close-requested", () => { onAppCloseRequested(); }))
      .catch(() => { });
  }

  if (!isTauri) getApi();

  return {
    open,
    close: requestClose,
    isOpen: () => isOpen,
    isDirty: () => dirty,
  };
}
