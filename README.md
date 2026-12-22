# Tidy: JS/CSS/HTML Formatter & Beautifier

**Format & beautify JavaScript, TypeScript, JSX/TSX, CSS, SCSS, LESS, HTML, JSON & Vue, safely. Tidy respects your VS Code config and never auto-formats or hijacks your files unless you ask.**

[![Version](https://img.shields.io/visual-studio-marketplace/v/ced-lab.tidy-formatter?label=Marketplace&color=168F7D)](https://marketplace.visualstudio.com/items?itemName=ced-lab.tidy-formatter)
[![Installs](https://img.shields.io/visual-studio-marketplace/i/ced-lab.tidy-formatter?label=installs&color=168F7D)](https://marketplace.visualstudio.com/items?itemName=ced-lab.tidy-formatter)
[![Rating](https://img.shields.io/visual-studio-marketplace/r/ced-lab.tidy-formatter?label=rating&color=168F7D)](https://marketplace.visualstudio.com/items?itemName=ced-lab.tidy-formatter&ssr=false#review-details)
[![License: MIT](https://img.shields.io/badge/License-MIT-168F7D.svg)](./LICENSE)

Tidy is a formatter and beautifier you can configure. It formats a file when you ask it to, and writes nothing unless a check proves that the result means the same as your code.

## Quick start

1. **Install** Tidy: open the Extensions view (`Ctrl+Shift+X`), search for *Tidy Formatter* and select **Install**.
2. **Format** a file: open it and run **Format Document** (`Shift+Alt+F`, or `Shift+Option+F` on macOS). If VS Code asks which formatter to use, pick Tidy.
3. **Optional:** run **Tidy: Use Tidy as My Formatter** to choose the languages Tidy handles by default, and whether to turn on format on save. It shows the exact settings and writes them only after you confirm.

## Before and after

![HTML before and after: glued attributes get their spaces back, the folded `<ul>` becomes one item per line, and the script is spaced and indented.](media/before-after/html.png)

![CSS before and after: collapsed, comma-jammed rules become readable blocks while the `>` combinator and `calc(100% - 20px)` survive intact.](media/before-after/css.png)

![TSX before and after: minified React reflowed by a real parser, `<div className="card" … />` stays valid JSX and `n?.toString() ?? "none"` keeps both its `?.` and `??` operators.](media/before-after/tsx.png)

## Supported languages

| Language | Engine | Safety check |
|---|---|---|
| CSS, SCSS, LESS | js-beautify | PostCSS tree compare |
| HTML | js-beautify | parse5 tree compare, template tags kept |
| JSON, JSONC | jsonc-parser (**not** js-beautify) | parsed value compare |
| JavaScript | js-beautify (Prettier if the file contains JSX) | syntax tree compare (`@babel/parser`) |
| TypeScript | Prettier | syntax tree compare |
| JSX and TSX (React) | Prettier | syntax tree compare and JSX tag boundaries |
| Vue single-file components | one engine per block | each block, then the whole file |
| HTML templates (opt-in): Handlebars, Django, Jinja, Twig, Nunjucks, EJS, ERB, Liquid | js-beautify | as HTML, template tags kept |

Vue needs a Vue language extension such as Volar. Templates need `tidy.templates.enable`, which is off by default. Indented `.sass` and Astro are not supported. [Details per language](docs/languages.md).

## Safety

- **Checked before writing.** Tidy compares its output with your code. If they differ in meaning, or the check cannot run, the file is left as it was and you are told.
- **On demand only.** No save hook and no file watcher. Format on save happens only if you turn on VS Code's `editor.formatOnSave`.
- **Your settings stay yours.** Tidy writes a VS Code setting only after you confirm it.
- **Local.** No network calls and no telemetry.
- **Preview first** with **Tidy: Preview Format (Diff)**, then apply in one undo step.

[What the check covers, and what it does not](docs/safety.md).

## What's new in 1.1

- Format or check several files at once: a folder, the whole workspace, or the files changed in Git.
- Vue `<script>` and `<script setup>` blocks are now formatted.
- HTML templates (Handlebars, Django, Jinja, Twig, Nunjucks, EJS, ERB, Liquid), once you turn on `tidy.templates.enable`.
- Tidy reads `.jsbeautifyrc` (the output can change in a project that has one), and can create a `.soukformatrc` from your settings.
- New layout settings, from CSS braces to attribute wrapping and inline elements.
- Stricter checks: `@ts-ignore` and `eslint-disable` line comments stay on their code, and no space appears or disappears between inline HTML elements.
- Format Selection keeps your indentation, and several valid LESS, SCSS, HTML and TypeScript files are no longer refused.

Full list in the [changelog](CHANGELOG.md).

## Key settings

Indentation follows your editor (`editor.tabSize`, `editor.insertSpaces`). Project files (`.editorconfig`, `.prettierrc`, `.jsbeautifyrc`, `.soukformatrc`) win over VS Code settings.

| Setting | Default | What it does |
|---|---|---|
| `tidy.indent` | `4` | Indent size in spaces. When you set it, it overrides the editor tab size. |
| `tidy.end_of_line` | `lf` | Line endings when no editor or project setting decides. |
| `tidy.wrap_line_length` | `0` | Maximum line width, `0` for no limit (unset keeps Prettier's 80). |
| `tidy.wrap_attributes` | `auto` | How HTML attributes wrap. |
| `tidy.brace_style` | `collapse` | Brace placement in JavaScript printed by js-beautify. |
| `tidy.css.brace_style` | `collapse` | Brace placement in CSS, SCSS and LESS. |
| `tidy.prettier.singleQuote` | `false` | Single quotes in TypeScript, TSX and JSX. |
| `tidy.prettier.semi` | `true` | Semicolons in TypeScript, TSX and JSX. |
| `tidy.vue.formatScript` | `true` | Format the script blocks of `.vue` files. |
| `tidy.templates.enable` | `false` | Format HTML templates such as Handlebars, Twig, EJS or Liquid. |
| `tidy.<lang>.enable` | `true` | Turn Tidy off for one language, e.g. `tidy.json.enable`. |
| `tidy.editorconfig` | `true` | Read `.editorconfig`. |
| `tidy.prettier.respectProjectConfig` | `true` | Read the project's Prettier config for the files Prettier prints. |
| `tidy.jsbeautifyrc` | `true` | Read `.jsbeautifyrc` for the files js-beautify prints. |

[All settings](docs/settings.md) and [project config files](docs/project-config.md).

## Commands

All twelve palette commands of Tidy live in the Command Palette (`Ctrl+Shift+P`) under the **Tidy**
category, but three of them are **gated on the active language** and are listed only while a
file Tidy supports is focused: *Show Effective Configuration*, *Preview Format (Diff)* and
*Explain Last Format* carry `"enablement": "editorLangId in tidy.supportedLanguages"` in
the manifest. The other nine are always listed.

| Title | What it does |
|---|---|
| Tidy: Use Tidy as My Formatter | Make Tidy the default formatter for the languages you pick, then optionally turn on format on save. |
| Tidy: Preview Format (Diff) | Show a read-only diff, then apply it if you want. |
| Tidy: Format Files... | Format the whole workspace, a folder, or the files changed in Git, after you confirm. |
| Tidy: Check Formatting... | List the files that need formatting. Writes nothing. |
| Tidy: Explain Last Format | Say what the last format did on this file, or why it did nothing. |
| Tidy: Who Formats This File? | Report which formatter VS Code would use and what happens on save. |
| Tidy: Show Effective Configuration | List every option and where its value comes from. |
| Tidy: Create Project Config | Preview a `.soukformatrc` built from your settings, then write it. |
| Tidy: Show Format History | List the 50 most recent attempts of this session. |
| Tidy: Migrate from JS-CSS-HTML Formatter | Import your old settings, after you confirm. |
| Tidy: Open Playground | Open two messy scratch files to try Tidy on. |
| Tidy: Report an Issue | Open a GitHub issue with your versions filled in. |

In the Explorer, right-click files or folders for **Format with Tidy** and **Check Formatting with Tidy**. [How a run over several files works](docs/several-files.md).

## Ignore & coexistence

Keep code as written with a `.soukformatignore` file (gitignore syntax), `tidy-ignore-start` and `tidy-ignore-end` comments, or `// prettier-ignore`.

Tidy is built to sit next to Prettier. It never contributes `editor.defaultFormatter` in its manifest and never writes it without an explicit confirmation from you, so a common setup is Prettier for JavaScript and TypeScript and Tidy for CSS, HTML and JSON.

### Deference behavior (coexisting with other formatters)

When a workspace already configures Prettier, Biome, dprint or ESLint, Tidy says so once and changes nothing. `tidy.deferToOtherFormatters` controls this notice.

[Ignore rules and coexistence in detail](docs/ignore-and-coexistence.md).

## FAQ

**Will Tidy format my files on save?**
Only if you enable `editor.formatOnSave` with Tidy as the formatter for that language, by hand or through **Tidy: Use Tidy as My Formatter**.

**Nothing happens when I save. Is it broken?**
No, that is the default. If a format you asked for did nothing, run **Tidy: Explain Last Format**.

**Will it break my JSX or modern JavaScript?**
A result that changes the syntax tree or a JSX tag boundary is discarded, and you get zero edits.

**Does it read my Prettier and EditorConfig files?**
Yes. It reads `.editorconfig`, and `.prettierrc` for the files Prettier prints. See [project config](docs/project-config.md).

**How do I stop Tidy from formatting a file or a language?**
Add the file to `.soukformatignore`, or set `tidy.<lang>.enable` to `false`.

**Does it send my code anywhere?**
No. Tidy makes no network calls.

[More questions](docs/faq.md).

## Coming from JS-CSS-HTML Formatter?

JS-CSS-HTML Formatter has not been updated since 2017. Follow the [migration guide](docs/migrating-from-js-css-html-formatter.md).

## Feedback and contributing

Found a bug, or a file Tidy got wrong? Run **Tidy: Report an Issue** and paste the smallest snippet that reproduces it. To contribute, read [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately as described in [SECURITY.md](SECURITY.md).

If Tidy is useful to you, you can [leave a review](https://marketplace.visualstudio.com/items?itemName=ced-lab.tidy-formatter&ssr=false#review-details).

## License

[MIT](./LICENSE)
