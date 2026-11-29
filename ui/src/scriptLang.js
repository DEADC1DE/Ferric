// Language support for the Scripts Editor: .mrc highlighting, indentation, folding,
// bracket matching and completion, the Python setup, and the colours of both.
// The .mrc tokenizer keeps to the rules of the interpreter's lexer
// (crates/ferric-core/src/mrc/lexer.rs), so the colours show what the interpreter reads.

import { countColumn } from "@codemirror/state";
import { StreamLanguage, HighlightStyle, syntaxHighlighting, foldService } from "@codemirror/language";
import { Decoration, ViewPlugin } from "@codemirror/view";
import { Tag, tags } from "@lezer/highlight";
import { python } from "@codemirror/lang-python";

export const KEYWORDS = new Set([
  "alias", "on", "raw", "ctcp", "menu", "dialog", "if", "elseif", "else", "while",
  "return", "goto", "var", "set", "halt", "break", "continue", "unset",
]);

const RE_CMD = /\/{1,2}[A-Za-z_.][\w.]*/y;
const RE_ID = /\$\$?(?:\+|\d+-?\d*|[A-Za-z_]\w*(?:\.\w+)*|(?=\())/y;
const RE_VAR = /%{1,2}\.?[A-Za-z_]\w*(?:\.\w+)*/y;
const RE_GROUP = /#[^\s:,()|{}]*/y;
const RE_WORD = /[A-Za-z_]\w*/y;
const RE_BLOCK_OPEN = /^[ \t]*\/\*/;
const RE_VAR_IN_TEXT = /%{1,2}\.?[A-Za-z_]\w*(?:\.\w+)*/g;

// Token classes of .mrc scripts. The tags stand beside the ones the Python parser emits.
const cmd = Tag.define(), id = Tag.define(), ev = Tag.define(), variable = Tag.define(), grp = Tag.define();

/** The text `re` matches at the current stream position; the stream moves past it. */
function take(stream, re) {
  re.lastIndex = stream.pos;
  const m = re.exec(stream.string);
  if (!m || m.index !== stream.pos) return null;
  stream.pos += m[0].length;
  return m[0];
}

/** Column of the first non-blank character of a line, with a tab worth 4. */
function leadColumns(text) {
  return countColumn(/^[ \t]*/.exec(text)[0], 4);
}

/** Ends a token that is not a keyword: a keyword, command or comment cannot follow it. */
function plain(state, style) {
  state.kw = false;
  state.cmt = false;
  state.first = false;
  return style;
}

/**
 * The .mrc stream parser. A keyword or `/command` may only start where a statement
 * starts (line start, after `{`, `}`, `|` or `)`), and a `;` comment only there too.
 * `indents` holds the indentation of the lines whose block is still open.
 */
export const mrcParser = {
  name: "mrc",
  startState: () => ({ block: false, kw: true, cmt: true, ev: -1, first: true, indents: [] }),

  token(stream, state) {
    if (stream.sol()) { state.kw = true; state.cmt = true; state.ev = -1; state.first = true; }

    // A block comment covers whole lines. It ends on a line that starts or ends
    // with `*/`; the next line is code again.
    if (state.block) {
      const t = stream.string.trim();
      if (t.startsWith("*/") || t.endsWith("*/")) state.block = false;
      stream.skipToEnd();
      return "comment";
    }
    if (stream.sol() && RE_BLOCK_OPEN.test(stream.string)) {
      const t = stream.string.trim();
      if (!(t.length >= 4 && t.endsWith("*/"))) state.block = true;
      stream.skipToEnd();
      return "comment";
    }

    // The event name after `on <level>:` and the numeric after `raw` were marked before.
    if (state.ev === stream.pos && take(stream, /[A-Za-z]+|\d+|\*/y)) {
      state.ev = -1;
      state.first = false;
      return "ev";
    }

    if (stream.eatWhile(/[ \t]/)) return null;
    const ch = stream.peek();

    if (ch === ";" && state.cmt) {
      stream.skipToEnd();
      return "comment";
    }

    if (ch === "{" || ch === "}" || ch === "|") {
      stream.next();
      state.kw = true;
      state.cmt = true;
      if (ch === "{" && !stream.string.slice(stream.pos).trim()) state.indents.push(leadColumns(stream.string));
      if (ch === "}" && state.first) state.indents.pop();
      state.first = false;
      return null;
    }
    if (ch === ")") {
      stream.next();
      state.kw = true;
      state.cmt = false;
      return null;
    }

    if (ch === "/" && state.kw && take(stream, RE_CMD)) return plain(state, "cmd");
    if (ch === "$" && take(stream, RE_ID)) return plain(state, "id");
    if (ch === "%" && take(stream, RE_VAR)) return plain(state, "var");

    if (ch === "#") {
      const prev = stream.pos === 0 ? 32 : stream.string.charCodeAt(stream.pos - 1);
      if ((prev === 32 || prev === 9 || prev === 58 || prev === 44 || prev === 40) && take(stream, RE_GROUP)) {
        return plain(state, "grp");
      }
    }

    const word = take(stream, RE_WORD);
    if (word) {
      const lower = word.toLowerCase();
      if (state.kw && KEYWORDS.has(lower)) {
        const rest = stream.string.slice(stream.pos);
        if (lower === "on") {
          const lvl = /\s+[^\s:]*:/.exec(rest);
          const name = lvl && /^[A-Za-z]+/.exec(rest.slice(lvl[0].length));
          if (name) state.ev = stream.pos + lvl[0].length;
        } else if (lower === "raw") {
          const num = /^\s+(?:\d+|\*)/.exec(rest);
          if (num) state.ev = stream.pos + num[0].length - num[0].trimStart().length;
        }
        state.kw = lower === "else";
        state.cmt = false;
        state.first = false;
        return "keyword";
      }
      return plain(state, null);
    }

    stream.next();
    return plain(state, null);
  },

  // A line that opens a block indents the next line by one unit; a line that
  // starts with `}` takes the indentation of the line that opened its block.
  // The result is a column count.
  indent: (state, textAfter, context) => {
    if (/^}/.test(textAfter)) return state.indents[state.indents.length - 1] ?? 0;
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    return leadColumns(before) + (/\{[ \t]*$/.test(before) ? context.unit : 0);
  },

  tokenTable: { cmd, id, ev, var: variable, grp },

  languageData: {
    commentTokens: { line: ";" },
    indentOnInput: /^[ \t]*\}/,
    // Quotes are text in .mrc scripts, so they are not closed automatically.
    closeBrackets: { brackets: ["(", "[", "{"] },
  },
};

const mrc = StreamLanguage.define(mrcParser);

/** Offsets of the braces that stand on their own, the braces the lexer counts. */
function braceOffsets(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== 123 && c !== 125) continue;
    const before = i === 0 || (c === 123 ? " \t(){}" : " \t{}").includes(text[i - 1]);
    const after = i + 1 === text.length || " \t{}|".includes(text[i + 1]);
    if (before && after) out.push(i);
  }
  return out;
}

/** Folds from a `{` at the end of a line to the end of the line that closes its block. */
export const foldMrc = (state, lineStart) => {
  const doc = state.doc;
  const first = doc.lineAt(lineStart);
  const open = first.text.search(/\{[ \t]*$/);
  if (open < 0) return null;
  // ponytail: scans up to the end of the file for the closing brace; cap it if folding slows down huge files
  let depth = 0;
  for (let no = first.number; no <= doc.lines; no++) {
    const line = doc.line(no);
    const text = no === first.number ? line.text.slice(open) : line.text;
    for (const off of braceOffsets(text)) depth += text[off] === "{" ? 1 : -1;
    if (depth <= 0) return no > first.number ? { from: lineStart + open, to: line.to } : null;
  }
  return null;
};

/** The positions of the brace at (or before) the caret and of its partner, in document
 *  order, or null. */
export function matchBrace(state) {
  const main = state.selection.main;
  if (!main.empty || main.head === 0) return null;
  const at = (p) => state.sliceDoc(p, p + 1);
  let pos = main.head;
  if (at(pos) !== "{" && at(pos) !== "}") pos--;
  const ch = at(pos);
  if (ch !== "{" && ch !== "}") return null;
  const forward = ch === "{";
  let depth = 0;
  // ponytail: scans the whole file up to the partner brace; fine for script sizes
  for (let no = state.doc.lineAt(pos).number; no >= 1 && no <= state.doc.lines; no += forward ? 1 : -1) {
    const line = state.doc.line(no);
    const offsets = braceOffsets(line.text);
    if (!forward) offsets.reverse();
    for (const off of offsets) {
      const p = line.from + off;
      if (forward ? p < pos : p > pos) continue;
      depth += line.text[off] === ch ? 1 : -1;
      if (depth === 0) return p === pos ? null : [Math.min(pos, p), Math.max(pos, p)];
    }
  }
  return null;
}

const braceMark = Decoration.mark({ class: "se-brace-match" });
const braceMatcher = ViewPlugin.fromClass(class {
  constructor(view) { this.pair = matchBrace(view.state); }
  update(view) { this.pair = matchBrace(view.state); }
}, {
  decorations: (plugin) => {
    const [a, b] = plugin.pair || [];
    return a === undefined ? Decoration.none : Decoration.set([braceMark.range(a, a + 1), braceMark.range(b, b + 1)]);
  },
});

const asOption = (type) => (label) => ({ label, type });

const variablesOf = new WeakMap(); // document -> the %variable names in it
function variables(doc) {
  let names = variablesOf.get(doc);
  if (!names) {
    names = new Set(doc.toString().match(RE_VAR_IN_TEXT) || []);
    variablesOf.set(doc, names);
  }
  return names;
}

/** Completion for .mrc: commands after `/`, identifiers after `$`, variables after `%`, and
 *  keywords and commands where a statement starts. `words` resolves to the interpreter's
 *  built-in commands and identifiers. */
export function mrcCompletion(words) {
  return async (context) => {
    const { state } = context;
    const line = state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const typed = /[\w.]*$/.exec(before)[0];
    const start = before.length - typed.length;
    const prev = start > 0 ? before[start - 1] : "";
    const builtins = await words;
    let options = null;
    if (prev === "/") options = builtins.commands.map(asOption("function"));
    else if (prev === "$") options = builtins.identifiers.map(asOption("variable"));
    else if (prev === "%") options = [...variables(state.doc)].map(asOption("variable"));
    else if (/(?:^|[{}|])[ \t]*$/.test(before.slice(0, start))) {
      options = [...KEYWORDS].map(asOption("keyword")).concat(builtins.commands.map(asOption("function")));
    }
    return options ? { from: line.from + start, options, validFor: /^[\w.]*$/ } : null;
  };
}

/** Everything the editor needs for a .mrc file. */
export function mrcSupport(words) {
  return [mrc, mrc.data.of({ autocomplete: mrcCompletion(words) }), foldService.of(foldMrc), braceMatcher];
}

/** Everything the editor needs for a .py file: the parser, with its completion of local
 *  names, built-ins and keywords. */
export const pythonSupport = () => python();

// Token classes. Each takes its colour from a theme variable, so it fits both themes.
const COLOURS = [
  [[tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword, tags.operatorKeyword, tags.bool, tags.null], "var(--syn-keyword)"],
  [[tags.comment], "var(--syn-comment)"],
  [[tags.string, id], "var(--syn-id)"],
  [[tags.number, variable], "var(--syn-var)"],
  [[grp, tags.className], "var(--syn-group)"],
  [[ev], "var(--syn-event)"],
  [[cmd, tags.meta], "var(--syn-cmd)"],
];

/** The syntax colours of both languages. Tags without a colour of their own stay plain:
 *  the default colours of the editor library are made for light backgrounds. */
export const scriptHighlightStyle = HighlightStyle.define(
  COLOURS.map(([tag, color]) => ({ tag, color })).concat(
    Object.values(tags)
      .filter((tag) => tag && typeof tag.id === "number" && !COLOURS.some(([list]) => list.includes(tag)))
      .map((tag) => ({ tag, color: "inherit" })),
  ),
);

export const scriptHighlight = syntaxHighlighting(scriptHighlightStyle);
