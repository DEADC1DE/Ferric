import { test } from "node:test";
import assert from "node:assert/strict";
import { StringStream } from "@codemirror/streamparser";
import { EditorState } from "@codemirror/state";
import { StreamLanguage, IndentContext, getIndentation, indentUnit, foldService, foldable } from "@codemirror/language";
import { insertNewlineAndIndent } from "@codemirror/commands";
import { highlightCode } from "@lezer/highlight";
import { pythonLanguage } from "@codemirror/lang-python";
import { CompletionContext } from "@codemirror/autocomplete";
import { mrcParser, foldMrc, matchBrace, mrcCompletion, scriptHighlightStyle, KEYWORDS, mrcSupport, pythonSupport } from "./scriptLang.js";

const language = StreamLanguage.define(mrcParser);

/** The coloured pieces of each line as [class, text]. The state moves from line to line. */
function tokens(lines) {
  const state = mrcParser.startState();
  return lines.map((text) => {
    const stream = new StringStream(text, 4);
    const out = [];
    while (!stream.eol()) {
      const start = stream.pos;
      const style = mrcParser.token(stream, state);
      if (stream.pos === start) throw new Error(`the tokenizer did not move at ${start}`);
      if (style) out.push([style, text.slice(start, stream.pos)]);
      stream.start = stream.pos;
    }
    return out;
  });
}

const editor = (doc, unit = "\t") => EditorState.create({ doc, extensions: [language, indentUnit.of(unit)] });

test("keywords, commands, identifiers, variables and groups get their class", () => {
  assert.deepEqual(tokens([
    "on *:JOIN:#sandbox:{ /msg $chan Welcome %greet.last, $nick $+ !",
    "raw 001:*:{ echo -s Connected as $me }",
    "ctcp *:VERSION:*:{ ctcpreply $nick VERSION sample 1.0 }",
    "alias -l countdown {",
    "  elseif ($nick == $me) { halt }",
  ]), [
    [["keyword", "on"], ["ev", "JOIN"], ["grp", "#sandbox"], ["cmd", "/msg"], ["id", "$chan"], ["var", "%greet.last"], ["id", "$nick"], ["id", "$+"]],
    [["keyword", "raw"], ["ev", "001"], ["id", "$me"]],
    [["keyword", "ctcp"], ["id", "$nick"]],
    [["keyword", "alias"]],
    [["keyword", "elseif"], ["id", "$nick"], ["id", "$me"], ["keyword", "halt"]],
  ]);
});

test("a keyword or comment counts only where a statement starts", () => {
  assert.deepEqual(tokens(["echo on", "msg $chan hi ; there"]), [[], [["id", "$chan"]]]);
  assert.deepEqual(tokens(["; full line", "{ ; note }", "echo a | if (x) halt"]), [
    [["comment", "; full line"]],
    [["comment", "; note }"]],
    [["keyword", "if"], ["keyword", "halt"]],
  ]);
});

test("a block comment covers whole lines, as the interpreter reads it", () => {
  assert.deepEqual(tokens(["/* a", "  b", "  */", "msg x", "/* one line */", "msg y", "echo /* x"]), [
    [["comment", "/* a"]],
    [["comment", "  b"]],
    [["comment", "  */"]],
    [],
    [["comment", "/* one line */"]],
    [],
    [],
  ]);
});

test("Enter after an opening brace indents one unit, a closing brace goes back", () => {
  const enter = (state, pos) => {
    let next = state.update({ selection: { anchor: pos } }).state;
    insertNewlineAndIndent({ state: next, dispatch: (tr) => { next = tr.state; } });
    return next.doc.toString();
  };
  assert.equal(enter(editor("alias foo {}"), 11), "alias foo {\n\t\n}");
  assert.equal(enter(editor("\tif (x) {"), 9), "\tif (x) {\n\t\t");
  assert.equal(enter(editor("  if (x) {", "  "), 10), "  if (x) {\n    ");
  assert.equal(enter(editor("alias foo {\n\techo hi"), 20), "alias foo {\n\techo hi\n\t");

  const nested = editor("alias a {\n\tif (x) {\n\t\techo\n\t\t}");
  assert.equal(getIndentation(new IndentContext(nested), nested.doc.line(4).from), 4);
  const outer = editor("alias a {\n\t}");
  assert.equal(getIndentation(new IndentContext(outer), outer.doc.line(2).from), 0);
});

test("a block folds from its opening brace to the closing line", () => {
  const state = EditorState.create({ doc: "alias a {\n\techo\n}\nmenu * {\n.\nsub {\n.\n}\n}\na { b }", extensions: [language, foldService.of(foldMrc)] });
  const fold = (n) => { const line = state.doc.line(n); return foldable(state, line.from, line.to); };
  assert.deepEqual(fold(1), { from: 8, to: 17 });
  assert.deepEqual(fold(4), { from: 25, to: 40 });
  assert.deepEqual(fold(6), { from: 33, to: 38 });
  assert.equal(fold(2), null);
  assert.equal(fold(10), null);
});

test("the partner of a brace is found in both directions", () => {
  const state = editor("alias a {\n\tif (x) {\n\t}\n}");
  const at = (pos) => matchBrace(state.update({ selection: { anchor: pos } }).state);
  assert.deepEqual(at(9), [8, 23]);
  assert.deepEqual(at(19), [18, 21]);
  // The caret on the closing brace gives the same pair, in document order.
  assert.deepEqual(at(22), [18, 21]);
  assert.deepEqual(at(24), [8, 23]);
  assert.equal(at(10), null);
});

test("completion offers the words that fit the place, also on later lines", async () => {
  // Line 2 is "\tset %greet.last $ni" and line 3 "\t/msg x".
  const state = editor("alias a {\n\tset %greet.last $ni\n\t/msg x\n}");
  const source = mrcCompletion(Promise.resolve({ commands: ["echo", "msg"], identifiers: ["nick", "me"] }));
  const at = async (pos) => {
    const r = await source({ state: state.update({ selection: { anchor: pos } }).state, pos, explicit: true });
    return r && [r.from, r.options.map((o) => o.label)];
  };
  assert.deepEqual(await at(30), [28, ["nick", "me"]]); // after "$ni"
  assert.deepEqual(await at(16), [16, ["%greet.last"]]); // after "%"
  assert.deepEqual(await at(33), [33, ["echo", "msg"]]); // after "/"
  assert.deepEqual(await at(32), [32, [...KEYWORDS, "echo", "msg"]]); // where a statement starts
  assert.equal(await at(38), null); // inside the arguments of a command
});

test("both language setups build an editor state whose completion sources run", async () => {
  // This is what the editor does when it opens a file and asks for completion at the end.
  const open = async (name, text) => {
    const extensions = name.endsWith(".py") ? pythonSupport() : mrcSupport(Promise.resolve({ commands: ["echo"], identifiers: ["nick"] }));
    const state = EditorState.create({ doc: text, extensions });
    const sources = state.languageDataAt("autocomplete", state.doc.length);
    const results = await Promise.all(sources.map((source) => source(new CompletionContext(state, state.doc.length, true))));
    for (const r of results) if (r) assert.ok(Array.isArray(r.options) && r.from <= state.doc.length);
    return results.map((r) => (r ? r.options.length : null));
  };
  assert.deepEqual(await open("sample.mrc", "alias a {\n\t/ec"), [1]);
  const python = await open("sample.py", "import ferric\n\n\ndef hello():\n    ferric.ec\n");
  assert.equal(python.length, 2); // local names, then built-ins and keywords
  assert.ok(python.some((n) => n !== null));
});

test("the classes reach the editor for both languages", async () => {
  const classes = async (code, tree) => {
    const seen = new Map();
    await highlightCode(code, tree, scriptHighlightStyle, (text, cls) => seen.set(text, cls || ""), () => {});
    return seen;
  };
  const mrc = await classes("on *:JOIN:{\n/msg $chan\n", language.parser.parse("on *:JOIN:{\n/msg $chan\n"));
  assert.ok(mrc.get("on") && mrc.get("JOIN") && mrc.get("/msg"));
  assert.notEqual(mrc.get("on"), mrc.get("JOIN"));

  const py = 'def f():\n    """doc\n    lines"""\n    return 1\n';
  const python = await classes(py, pythonLanguage.parser.parse(py));
  assert.ok(python.get('"""doc'));
  const middleLine = [...python].find(([text]) => text.includes("lines"));
  assert.equal(middleLine[1], python.get('"""doc'));
  assert.ok(python.get("return"));
});
