# Translations

Ferric's interface is translated with a small layer in `index.js`. English is the source and
the fallback; a missing key in another language shows the English text.

## Adding a language

1. Copy `locales/en.js` to `locales/<code>.js` (for example `fr.js`) and change `code` and `name`
   (the language's own name, such as `Français`). Add `dir: "rtl"` for a right-to-left language.
2. Translate the values. Keep the `{placeholders}` exactly as they are; they are filled in at
   run time. A partial translation works, but `npm test` expects every language to be complete.
3. Register the file in `LOCALES` at the top of `index.js` (two lines: the `import` and the entry).
4. Run `npm test` and `npm run check:i18n`. The tests pick up every file in `locales/` by themselves
   and fail if a file is not registered or misses keys.

The language picker is in **Options > Display > Language**. "System default" follows the
operating system language.

## Using messages in code

- `t("menu.file")` and `t("msg.join", { nick, channel })` look a message up.
- `tp("sm.count", n)` picks a plural form from `sm.count.one`, `sm.count.other`, and so on.
- Static markup uses `data-i18n="key"`, `data-i18n-title="key"`, `data-i18n-placeholder="key"` or
  `data-i18n-aria-label="key"`; `applyI18n(root)` fills them in.
- Text that goes into `innerHTML` still needs `escapeHtml(t(...))` where it could contain markup.
- Module-level constants must hold keys, not translated text, because the language can change
  while the program runs. `onLanguageChange(callback)` runs after every change.

## Messages from the backend

- **System lines** (join, part, quit, kick, nick, topic, connect, error) arrive with an `event`
  (`kind` and `args`) next to their English `text`. They are shown with `msg.<kind>` and
  `msg.<kind>Reason` or `msg.topicBy`.
- **Error strings** are matched by their English wording against the patterns in
  `backendErrors.js` and shown with `err.<name>`. A message that matches nothing, such as an
  operating system error, is shown unchanged. When a Rust error text changes, update its pattern.

## Not translated on purpose

IRC commands and mode letters, the `/perf` diagnostics, script interpreter and Python worker
error messages (they are for script authors), the demo data, and values that are stored in the
user's files (such as a font style name or the label of a saved rule).

## Checks

- `npm test` runs the unit tests, including that every language has the same keys and
  placeholders as English.
- `npm run check:i18n` finds `t("...")` calls with an unknown key and `${...}` placed inside an
  ordinary quoted string (which is never filled in).
