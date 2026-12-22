# Migrating from JS-CSS-HTML Formatter

[Back to the README](../README.md)

[JS-CSS-HTML Formatter](https://marketplace.visualstudio.com/items?itemName=lonefy.vscode-JS-CSS-HTML-formatter) (`lonefy.vscode-JS-CSS-HTML-formatter`) is a popular beautifier that has not been updated since 2017.

## Three steps

1. **Disable or uninstall** JS-CSS-HTML Formatter (Extensions view, search *JS-CSS-HTML*). This is the most important step: while it is enabled it can keep formatting on save whatever your settings say. Tidy cannot disable another extension for you.
2. **Install Tidy.** It writes no settings at install time and does nothing on save.
3. **Opt in** with **Tidy: Use Tidy as My Formatter**, or set it up by hand:

```jsonc
{
  "[css][scss][less]": {
    "editor.defaultFormatter": "ced-lab.tidy-formatter",
    "editor.formatOnSave": true
  }
}
```

## The guided commands

**Tidy: Use Tidy as My Formatter** asks for languages and a scope (Workspace by default), then writes `editor.defaultFormatter` after a confirmation; cancelling writes nothing. With no folder open, the recap says: *"No workspace folder is open, so a Workspace write is not possible: if you confirm, Tidy will be set as your default formatter in your User settings instead of the workspace."* An optional next step offers format on save: its first and recommended answer is *No, keep formatting manual*. If you enable it, you see the exact keys, confirm, and get a one-click **Revert**.

**Tidy: Migrate from JS-CSS-HTML Formatter** imports your old settings. It reads `.vscode/formatter.json` in your first workspace folder, else the incumbent's global `formatter.json` (while it is installed and enabled), else a `.jsbeautifyrc`, only in a trusted workspace. It shows what it would import and writes only after you confirm, at Workspace scope, except settings from the global file, which are written at User scope and never into a repository's `settings.json`.

If the old extension is detected when Tidy activates, you may see one notice offering to migrate. It appears at most once and has a **Don't ask again** action.

## What gets imported

Each section of the old file becomes language-specific settings:

| Section of the file | Written into |
|---|---|
| `css` | `[css]` and `[scss]` |
| `javascript` | `[javascript]` and `[json]` |
| `html` | `[html]` |

A key is imported only when Tidy has a setting with the same meaning; the others are reported as *not carried over*. The keys that carry over:

| Section | js-beautify keys | Tidy setting |
|---|---|---|
| all three | `indent_size`, `eol` | `tidy.indent`, `tidy.end_of_line` (`"auto"` is not carried over) |
| `javascript` | `brace_style`, `wrap_line_length`, `space_after_anon_function`, `space_before_conditional`, `jslint_happy`, `preserve_newlines`, `max_preserve_newlines`, `space_in_paren`, `space_in_empty_paren`, `break_chained_methods`, `keep_array_indentation`, `comma_first`, `operator_position` | the `tidy.*` setting of the same name |
| `css` | `preserve_newlines`, `selector_separator_newline`, `newline_between_rules`, `space_around_combinator` | the `tidy.*` setting of the same name |
| `html` | `preserve_newlines`, `max_preserve_newlines`, `wrap_line_length`, `wrap_attributes`, `wrap_attributes_indent_size`, `indent_inner_html`, `indent_scripts` | the `tidy.*` setting of the same name |

The `onSave` key is never imported, and the migration never turns on format on save. `tidy.end_of_line` yields to `files.eol` and `.editorconfig`. In most cases there is nothing to import: Tidy reads your VS Code settings directly.

## What users reported

Measured on the Marketplace `extensionquery` API on 2026-09-07: **3,969,079 installs**, a **1.69★ average over 241 ratings**, and a last version (0.2.3) published on **2017-03-31**. We classified every one-star review in our snapshot of that listing (the 100 most recent reviews, retrieved 2026-06-28; 85 of them are one-star and carry text, the most recent dated 2025-02-11). **53 of those 85 are about broken or corrupted output**: mangled JSX, a split `?.`, stray spaces inside class and id names, files that stop parsing. **26 are about a formatter acting without consent**: formatting on save after you turned that off, making itself the default formatter, ignoring your settings, overriding Prettier or ESLint. 10 reviews make both complaints and are counted in both figures, and the remaining 16 are invective with no attributable cause. Broken output is the dominant complaint, so it is the one Tidy answers first. Acting without consent is the second most common complaint in that review corpus (26 of the 85 one-star reviews, behind 53 about broken output), so Tidy will not nag.

Every row below comes from a Marketplace review or a GitHub issue about the incumbent. Everything inside quotation marks is **verbatim**: line breaks and runs of whitespace inside a review are rendered as a single space, a quoted fragment that starts or stops mid-sentence carries an ellipsis at that end (a quote that is one or more whole sentences lifted from a longer review carries none), and no word, spelling or filename is changed. Text outside quotation marks is Tidy's summary of the source.

| Reported about JS-CSS-HTML Formatter | What Tidy does | Source |
|---|---|---|
| Formats on save when it is off, "Does not respect onSave: false." / “Always formats on save regardless of "editor.formatOnSave"”. | No save hook. VS Code owns format on save. | Review "Does not respect onSave: false"; issues [#143](https://github.com/lonefy/vscode-js-css-html-formatter/issues/143), [#131](https://github.com/lonefy/vscode-js-css-html-formatter/issues/131) |
| Overrides other formatters, "Formats code when you save it, regardless of your default formatter." / "Prevents every other formatter from working." | Tidy never contributes `editor.defaultFormatter` in its manifest and never writes it without an explicit confirmation from you. | Two one-star reviews; issue [#57](https://github.com/lonefy/vscode-js-css-html-formatter/issues/57), "plugin ignores all other editor settings" |
| Breaks JSX, "It formats `<App />` to `< App / >`". | JSX and TSX use a real parser, and a mangled tag boundary is rejected. | A one-star review; issues [#64](https://github.com/lonefy/vscode-js-css-html-formatter/issues/64), [#76](https://github.com/lonefy/vscode-js-css-html-formatter/issues/76) |
| Corrupts modern operators, “Changing my valid "?." to "? ." on save”, and big integer literals. | A result whose syntax tree differs is discarded. | Issue [#146](https://github.com/lonefy/vscode-js-css-html-formatter/issues/146); issue [#150](https://github.com/lonefy/vscode-js-css-html-formatter/issues/150), "breaks Null coalescing operator"; a review: "… big integer number like 1n are formatted as 1 n by it, which results in a syntax error" |
| Ignores indent settings, "When saving using 2 spaces instead of tabs, it changes to 4 spaces." / "cannot set to 2 spaces". | Tidy follows `editor.tabSize` and `editor.insertSpaces`. | Issues [#31](https://github.com/lonefy/vscode-js-css-html-formatter/issues/31), [#100](https://github.com/lonefy/vscode-js-css-html-formatter/issues/100), [#73](https://github.com/lonefy/vscode-js-css-html-formatter/issues/73) |
| Adds stray spaces, "… every time I save the file it just randomly add space to some class name or id name." | HTML output whose tree differs is rejected. | Reviews "… randomly add space to some class name or id name …" and "… it would add whitespaces after all of my ids and classes …"; issue [#106](https://github.com/lonefy/vscode-js-css-html-formatter/issues/106), "HTML file auto add unexpected spaces in double quotes string value" |
| Breaks SCSS and CSS, "SASS interpolation breaks CSS `calc()` statement". | CSS, SCSS and LESS output is compared as a PostCSS tree. | Issue [#74](https://github.com/lonefy/vscode-js-css-html-formatter/issues/74); a review about `calc(#{…})` |
| Reformats files you did not ask for, "It keeps re-formatting my packages.json, which is the last file you ever want to re-format." | Tidy formats only the document you ask for. | A one-star review; issue [#134](https://github.com/lonefy/vscode-js-css-html-formatter/issues/134), "Json formatting is set to true by default!" |
| Cross-file corruption, "rewrites another files after copy-paste", "Reproducible bug, copying contents of files on file save". | *Format Document* returns edits for that document only. A run over several files is a separate command, and lists them before you confirm. | Issues [#56](https://github.com/lonefy/vscode-js-css-html-formatter/issues/56), [#29](https://github.com/lonefy/vscode-js-css-html-formatter/issues/29), [#102](https://github.com/lonefy/vscode-js-css-html-formatter/issues/102), [#110](https://github.com/lonefy/vscode-js-css-html-formatter/issues/110) |
