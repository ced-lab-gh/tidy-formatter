# Settings

[Back to the README](../README.md)

Every `tidy.*` setting, as declared by the extension.

## Which settings take a language block

Tidy exposes **32** js-beautify options and **12** AST-safe Prettier stylistic options: 44 style settings in all. That is a curated subset of js-beautify, which declares 47 options across its core, CSS, HTML and JavaScript modules; keys such as `end_with_newline` and `templating` are **not** exposed today as settings.

**Per-language overrides.** The 44 **style** settings, from `tidy.indent` through `tidy.prettier.experimentalOperatorPosition`, can be set inside a `[language]` block:

```jsonc
{
  "tidy.brace_style": "collapse",
  "[javascript]": { "tidy.brace_style": "expand" },
  "[typescript]": { "tidy.prettier.singleQuote": true }
}
```

The others cannot: `tidy.<lang>.enable` is per language by name, and `tidy.maxFileSizeKB`, `tidy.json.maxFileSizeKB`, `tidy.editorconfig`, `tidy.prettier.respectProjectConfig`, `tidy.soukformatrc`, `tidy.respectSoukformatignore`, `tidy.jsbeautifyrc`, `tidy.vue.formatScript`, `tidy.templates.enable`, `tidy.deferToOtherFormatters` and `tidy.statusBar.enable` are behaviour switches. `tidy.editorconfig`, `tidy.prettier.respectProjectConfig`, `tidy.soukformatrc`, `tidy.respectSoukformatignore`, `tidy.jsbeautifyrc`, `tidy.vue.formatScript` and `tidy.templates.enable` are declared `resource`-scoped, so each folder of a multi-root workspace can carry its own value. The rest are window-scoped: one value for the whole window.

## General & Safety

| Setting | Default | What it does |
|---|---|---|
| `tidy.css.enable` | `true` | Enable Tidy as a formatting provider for CSS. |
| `tidy.scss.enable` | `true` | Enable Tidy as a formatting provider for SCSS. |
| `tidy.less.enable` | `true` | Enable Tidy as a formatting provider for LESS. |
| `tidy.html.enable` | `true` | Enable Tidy as a formatting provider for HTML. |
| `tidy.json.enable` | `true` | Enable Tidy as a formatting provider for JSON. |
| `tidy.jsonc.enable` | `true` | Enable Tidy as a formatting provider for JSON with comments. |
| `tidy.javascript.enable` | `true` | Enable Tidy as a formatting provider for JavaScript. |
| `tidy.typescript.enable` | `true` | Enable Tidy as a formatting provider for TypeScript. |
| `tidy.typescriptreact.enable` | `true` | Enable Tidy as a formatting provider for TSX (TypeScript React). |
| `tidy.javascriptreact.enable` | `true` | Enable Tidy as a formatting provider for JSX (JavaScript React). |
| `tidy.vue.enable` | `true` | Enable Tidy as a formatting provider for Vue single-file components (template, style and script blocks). |
| `tidy.vue.formatScript` | `true` | Format the `<script>` and `<script setup>` blocks of .vue files with the JavaScript and TypeScript engines. Turn it off to keep script blocks byte for byte. A script with a src attribute or an unsupported lang is always kept as it is. |
| `tidy.templates.enable` | `false` | Format HTML templates with Tidy: Handlebars, Django, Jinja (.html.j2, .html.jinja), Twig, Nunjucks, EJS, ERB and Liquid. Off by default. Template tags and comments are kept byte for byte, only whole documents are formatted, and a file that does not look like balanced HTML is left as it is. The html options apply. |
| `tidy.maxFileSizeKB` | `5120` | Skip formatting (with a notification) for documents larger than this size in KB. 0 disables the size guard. For JSON and JSONC documents, tidy.json.maxFileSizeKB takes precedence over this value. |
| `tidy.json.maxFileSizeKB` | `10240` | Size cap in KB for JSON and JSONC documents only, taking precedence over tidy.maxFileSizeKB for these two languages. JSON gets a higher default because Tidy formats it on a fast linear path and verifies it with a cheap value-equality check, so large files such as package-lock.json format instead of being skipped. 0 disables the cap for JSON/JSONC. When this setting is unset, an explicitly configured tidy.maxFileSizeKB still applies to JSON. |

## Indentation & Line Endings

| Setting | Default | What it does |
|---|---|---|
| `tidy.indent` | `4` | Indentation size in spaces. When you set it, it overrides the editor tab size. A project config (.jsbeautifyrc, .editorconfig, .prettierrc, .soukformatrc) still wins over it. Spaces versus tabs stays governed by editor.insertSpaces. |
| `tidy.end_of_line` | `lf` | Line-ending style applied to formatted output when no editor/project setting governs (lf or crlf). Values: `lf`, `crlf`. |
| `tidy.preserve_newlines` | `true` | Keep existing blank lines between statements/rules (js-beautify preserve_newlines). Applies to CSS, SCSS, LESS, HTML and JavaScript; it has no effect on JSON, or on files Prettier prints (TypeScript, TSX, JSX, and JavaScript that contains JSX). |
| `tidy.max_preserve_newlines` | `10` | Maximum number of consecutive blank lines to keep (js-beautify max_preserve_newlines). Applies to CSS, SCSS, LESS, HTML and JavaScript; it has no effect on JSON, or on files Prettier prints (TypeScript, TSX, JSX, and JavaScript that contains JSX). |
| `tidy.indent_empty_lines` | `false` | Keep indentation on otherwise-empty lines (js-beautify indent_empty_lines). Applies to CSS, SCSS, LESS, HTML and JavaScript; it has no effect on JSON, or on files Prettier prints (TypeScript, TSX, JSX, and JavaScript that contains JSX). |
| `tidy.wrap_line_length` | `0` | Maximum characters per line before wrapping; 0 disables wrapping. Used for HTML and JavaScript (js-beautify wrap_line_length) and, as the print width, for TypeScript, TSX and JSX (Prettier). It has no effect on JSON, and js-beautify does not wrap CSS, SCSS or LESS by width. For the Prettier languages an unset value keeps Prettier's default of 80. It shares one value with tidy.prettier.printWidth: whichever is set in the higher layer wins. |

## JavaScript (js-beautify)

| Setting | Default | What it does |
|---|---|---|
| `tidy.brace_style` | `collapse` | Brace placement style for JavaScript files printed by js-beautify (js-beautify brace_style). It has no effect on CSS, HTML or JSON, nor on TypeScript, TSX, JSX or a JavaScript file that contains JSX: Prettier prints those with its own brace placement. Values: `collapse`, `expand`, `end-expand`, `none`, `collapse-preserve-inline`. |
| `tidy.space_after_anon_function` | `false` | Add a space after an anonymous function keyword (js-beautify space_after_anon_function). |
| `tidy.space_in_paren` | `false` | Add padding spaces inside parentheses, e.g. f( a ) (js-beautify space_in_paren). |
| `tidy.space_in_empty_paren` | `false` | Keep a space inside an empty parentheses pair, e.g. f( ) (js-beautify space_in_empty_paren). |
| `tidy.break_chained_methods` | `false` | Break chained method calls across lines (js-beautify break_chained_methods). |
| `tidy.unindent_chained_methods` | `false` | Do not indent the lines of a broken method chain (js-beautify unindent_chained_methods). It has an effect only when tidy.break_chained_methods is on. |
| `tidy.keep_array_indentation` | `false` | Preserve array element indentation as authored (js-beautify keep_array_indentation). |
| `tidy.comma_first` | `false` | Put commas at the start of the next line rather than the end (js-beautify comma_first). |
| `tidy.operator_position` | `before-newline` | Where line-breaking operators are placed relative to the newline (js-beautify operator_position). Values: `before-newline`, `after-newline`, `preserve-newline`. |
| `tidy.space_before_conditional` | `true` | Put a space between if, for, while or switch and its opening parenthesis: if (a) when on, if(a) when off (js-beautify space_before_conditional). It has no effect on CSS, HTML or JSON, nor on TypeScript, TSX, JSX or a JavaScript file that contains JSX: Prettier always prints if (a). |
| `tidy.jslint_happy` | `false` | JSLint-style output for JavaScript (js-beautify jslint_happy): a space after the function keyword of an anonymous function, and case labels level with their switch instead of indented under it. It has no effect on CSS, HTML or JSON, nor on TypeScript, TSX, JSX or a JavaScript file that contains JSX: Prettier prints those with its own style. |

## CSS, SCSS & LESS

| Setting | Default | What it does |
|---|---|---|
| `tidy.selector_separator_newline` | `true` | Put each selector in a comma-separated group on its own line (js-beautify selector_separator_newline). |
| `tidy.newline_between_rules` | `true` | Insert a blank line between CSS rules (js-beautify newline_between_rules). |
| `tidy.space_around_combinator` | `false` | Put spaces around selector combinators, e.g. a > b (js-beautify space_around_combinator). |
| `tidy.css.brace_style` | `collapse` | Where the opening brace of a CSS, SCSS, LESS or Vue `<style>` rule goes: collapse keeps it on the selector line, expand puts it on its own line (js-beautify brace_style). It is separate from tidy.brace_style, which is for JavaScript. Values: `collapse`, `expand`. |

## HTML

| Setting | Default | What it does |
|---|---|---|
| `tidy.wrap_attributes` | `auto` | How HTML attributes are wrapped (js-beautify wrap_attributes). Values: `auto`, `force`, `force-aligned`, `force-expand-multiline`, `aligned-multiple`, `preserve`, `preserve-aligned`. |
| `tidy.wrap_attributes_indent_size` | `4` | Indent size for wrapped HTML attributes (js-beautify wrap_attributes_indent_size). |
| `tidy.wrap_attributes_min_attrs` | `2` | Minimum number of attributes before a tag is wrapped (js-beautify wrap_attributes_min_attrs). It applies only to the force wrap modes of tidy.wrap_attributes (force, force-aligned, force-expand-multiline); a value below 1 is not used. |
| `tidy.indent_inner_html` | `false` | Indent `<head>` and `<body>` sections inside `<html>` (js-beautify indent_inner_html). |
| `tidy.indent_head_inner_html` | `true` | Indent the content of `<head>` when tidy.indent_inner_html is on (js-beautify indent_head_inner_html). With indent_inner_html off it has no effect. |
| `tidy.indent_body_inner_html` | `true` | Indent the content of `<body>` when tidy.indent_inner_html is on (js-beautify indent_body_inner_html). With indent_inner_html off it has no effect. |
| `tidy.indent_scripts` | `normal` | How `<script>`/`<style>` contents are indented inside HTML (js-beautify indent_scripts). Values: `keep`, `separate`, `normal`. |
| `tidy.content_unformatted` | `[]` | Extra HTML tag names whose content is left exactly as written, for example ["code", "my-snippet"] (js-beautify content_unformatted). They are added to the tags that are always preserved (pre, textarea, xmp, listing, plaintext), which stay whatever you write. Tag names only: letters, digits, hyphens and underscores. Invalid entries are ignored and listed in Show Effective Configuration. |
| `tidy.inline_elements` | `[]` | Extra HTML tag names printed inline, like span: no line break is added before them, for example ["my_badge"] (js-beautify inline). They are added to the built-in inline elements, which always stay. Tag names only: letters, digits, hyphens and underscores. Invalid entries are ignored and listed in Show Effective Configuration. |
| `tidy.void_elements` | `[]` | Extra HTML tag names printed as void elements, like br and img: tags that never have a closing tag, for example ["my-icon"] (js-beautify void_elements). They are added to the standard HTML void elements, which always stay. Tag names only: letters, digits, hyphens and underscores; elements whose text must stay as written (pre, textarea, xmp, listing, plaintext, script, style) are refused. Invalid entries are ignored and listed in Show Effective Configuration. |
| `tidy.extra_liners` | `["head","body","/html"]` | Tags that get a blank line before them (js-beautify extra_liners). This list REPLACES the default head, body, /html; an empty list means no forced blank lines. Tag names only, with a leading slash allowed for a closing tag such as "/html". Invalid entries are ignored and listed in Show Effective Configuration. |

## TypeScript & JSX (Prettier)

| Setting | Default | What it does |
|---|---|---|
| `tidy.prettier.printWidth` | `80` | Target line width before Prettier wraps TS/JSX code (Prettier printWidth). Stylistic only. It shares one value with tidy.wrap_line_length: whichever is set in the higher layer wins. |
| `tidy.prettier.semi` | `true` | Print semicolons at the end of statements (Prettier semi). Stylistic only; does not change the AST. |
| `tidy.prettier.singleQuote` | `false` | Use single quotes instead of double quotes (Prettier singleQuote). Stylistic only. |
| `tidy.prettier.jsxSingleQuote` | `false` | Use single quotes in JSX attributes (Prettier jsxSingleQuote). Stylistic only. |
| `tidy.prettier.trailingComma` | `all` | Where trailing commas are printed (Prettier trailingComma). Stylistic only. Values: `none`, `es5`, `all`. |
| `tidy.prettier.bracketSpacing` | `true` | Print spaces inside object braces, e.g. { a } (Prettier bracketSpacing). Stylistic only. |
| `tidy.prettier.bracketSameLine` | `false` | Put the > of a multi-line element on the last attribute line (Prettier bracketSameLine). Stylistic only. |
| `tidy.prettier.arrowParens` | `always` | Include parentheses around a sole arrow-function parameter (Prettier arrowParens). Stylistic only. Values: `always`, `avoid`. |
| `tidy.prettier.singleAttributePerLine` | `false` | Put every JSX attribute on its own line as soon as an element has more than one (Prettier singleAttributePerLine). Applies to TSX, JSX and a JavaScript file that contains JSX; it has no effect on plain TypeScript, which has no JSX, nor on JavaScript that js-beautify prints. Stylistic only; does not change the AST. |
| `tidy.prettier.objectWrap` | `preserve` | How an object literal written with a line break after its opening brace is printed: 'preserve' keeps it expanded, 'collapse' joins it onto one line when it fits (Prettier objectWrap). Applies to TypeScript, TSX, JSX and a JavaScript file that contains JSX; it has no effect on JavaScript that js-beautify prints. Stylistic only; does not change the AST. Values: `preserve`, `collapse`. |
| `tidy.prettier.experimentalTernaries` | `false` | Print ternaries in Prettier experimental style (experimentalTernaries): the condition and the branches are laid out on separate lines in a different shape. Applies to TypeScript, TSX, JSX and a JavaScript file that contains JSX; it has no effect on JavaScript that js-beautify prints. Stylistic only; does not change the AST. Prettier flags this option as experimental, so its layout may change between Prettier releases. |
| `tidy.prettier.experimentalOperatorPosition` | `end` | Where a binary operator goes when a long expression breaks across lines: 'end' keeps it at the end of the line, 'start' moves it to the beginning of the next line (Prettier experimentalOperatorPosition). Applies to TypeScript, TSX, JSX and a JavaScript file that contains JSX; it has no effect on JavaScript that js-beautify prints. Stylistic only; does not change the AST. Values: `start`, `end`. |

## Project & Coexistence

| Setting | Default | What it does |
|---|---|---|
| `tidy.editorconfig` | `true` | Read the project's .editorconfig cascade (honouring root=true) and let it override plain VS Code settings. Disable to ignore .editorconfig entirely. Workspace .editorconfig is always ignored in Restricted Mode. |
| `tidy.prettier.respectProjectConfig` | `true` | Read the project's Prettier config (.prettierrc, .prettierrc.json/.json5/.yaml/.yml/.toml, or the "prettier" key in package.json) as a data-only layer for the files Prettier prints (TypeScript, TSX, JSX, and a plain .js file that turns out to contain JSX, and the scripts of a .vue file), layered between .editorconfig and .soukformatrc. Only AST-safe stylistic keys are honoured; .prettierrc.js and other code-based configs are never executed. Always ignored in Restricted Mode. |
| `tidy.soukformatrc` | `true` | Read the project's .soukformatrc file (JSONC) for per-language formatting options and glob overrides, layered above .editorconfig. Disable to ignore .soukformatrc entirely. A workspace .soukformatrc is always ignored in Restricted Mode. |
| `tidy.respectSoukformatignore` | `true` | Skip formatting files matched by the project's .soukformatignore (gitignore syntax), so Tidy leaves them byte-identical. Disable to format every file regardless. A workspace .soukformatignore is always ignored in Restricted Mode. |
| `tidy.deferToOtherFormatters` | `notify` | How Tidy reacts when another formatter or fixer (Prettier, Biome, dprint, ESLint) is already configured in the workspace. Tidy NEVER changes editor.defaultFormatter or disables itself automatically; this only controls a one-time, informational notification. Values: `notify`, `silent-defer`, `off`. |
| `tidy.statusBar.enable` | `true` | Show the Tidy status bar item: the passive state of the active file plus a short transient result after each format attempt. Purely observational; disabling it changes no formatting behavior. |
| `tidy.jsbeautifyrc` | `true` | Read the project's .jsbeautifyrc (JSONC) for the files js-beautify prints: CSS, SCSS, LESS, HTML, Vue and JavaScript without JSX. It wins over VS Code settings, tidy.indent included, and loses to .editorconfig, .prettierrc and .soukformatrc. A workspace .jsbeautifyrc is always ignored in Restricted Mode. |
