# Internals

[Back to the README](../README.md)

## Activation

Tidy declares activation on its eleven languages and on the ten template languages; since VS Code 1.74 an extension is additionally activated when one of its contributed commands is invoked, which you start from the Command Palette or the status bar menu.

## Startup

The Prettier printer and the three parsers used by the safety check live in separate chunks, loaded the first time a format needs them. The one thing that can evaluate a chunk without a format is the idle preloader.

Five seconds after activation, a one-shot timer reads the languages of the editors visible at that instant (`window.visibleTextEditors`: a file
sitting in a background tab is not among them) and loads only what they can use:

| Visible editor | What is preloaded |
|---|---|
| CSS, SCSS, LESS | the PostCSS verifier |
| HTML | parse5; an embedded `<script>` or `<style>` loads its verifier on first use |
| JSON, JSONC | nothing |
| JavaScript | the Babel verifier |
| TypeScript, TSX, JSX | the Prettier printer and the Babel verifier |
| Vue | parse5 and the PostCSS verifier; script blocks load what they need on first use |

The chunk with the TypeScript printer is never *preloaded* for a stylesheet-only session. It can still be loaded there by the second-chance
fallback: when the check rejects a js-beautify stylesheet, Tidy tries Prettier's PostCSS printer, which ships in the same chunk.

If a chunk fails to load, the format is aborted and the file is left untouched. A check that could not run is never treated as passed.

## Status bar

For supported files Tidy shows one status bar item: ready, turned off for the language, excluded by `.soukformatignore`, over the size cap, or owned by another default formatter. After a format attempt it briefly shows the result. Clicking it opens a menu: **Explain last format**, **Preview format (diff)**, **Show effective configuration**, **Use Tidy as My Formatter**, **Who Formats This File?** and **Show Format History**. Hide it with `tidy.statusBar.enable`.

The item only observes. It repaints when you switch editor, when a setting in the `tidy` section or `editor.defaultFormatter` changes (a change to any other setting is ignored), or when a format attempt ends. The two editor events Tidy subscribes to are `window.onDidChangeActiveTextEditor` and `workspace.onDidChangeConfiguration`, and no editor event can make Tidy format, edit or write anything. A change to `tidy.templates.enable` also adds or removes the template formatter.

The item and its tooltip carry the language id, the engine id, the status, a timestamp, whether it was a selection, a short sanitized reason and, when relevant, the extension id of the formatter that owns the language instead of Tidy, the size cap in KB, and the name of the setting key involved (`tidy.<lang>.enable`, `tidy.maxFileSizeKB` or `tidy.json.maxFileSizeKB`). Never your file's name and never a line of its content.

## Large documents

Before *Format Document* or *Format Selection* starts on a document larger than 256 KB, Tidy writes one line to its output channel.
