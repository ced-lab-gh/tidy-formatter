# Project config

[Back to the README](../README.md)

## Which value wins

From the weakest to the strongest:

1. VS Code settings, then the editor's tab size and spaces, then an explicit `tidy.indent`.
2. `.jsbeautifyrc` (files js-beautify prints).
3. `.editorconfig`.
4. `.prettierrc` (files Prettier prints).
5. `.soukformatrc`, its `overrides` last.

No project file is read in Restricted Mode. **Tidy: Show Effective Configuration** lists every option of the active file and where its value comes from.

## `.editorconfig`

Tidy reads the cascade (honouring `root = true`) and maps `indent_style`, `indent_size`, `tab_width`, `end_of_line`, `insert_final_newline`, `trim_trailing_whitespace` and `max_line_length` (`off` means no limit). Turn it off with `tidy.editorconfig`.

## `.prettierrc`

For the files Prettier prints (TypeScript, TSX, JSX, a plain `.js` file that turns out to contain JSX, and the scripts of a `.vue` file), Tidy reads the data forms of the Prettier config: `.prettierrc`, `.prettierrc.json`/`.json5`/`.yaml`/`.yml`/`.toml`, or the `prettier` key of `package.json`. The file is found in Prettier's own search order, never above the workspace folder.

Only fourteen AST-safe stylistic keys are read (`printWidth`, `tabWidth`, `useTabs`, `semi`, `singleQuote`, `jsxSingleQuote`, `trailingComma`, `bracketSpacing`, `bracketSameLine`, `arrowParens`, `singleAttributePerLine`, `objectWrap`, `experimentalTernaries`, `experimentalOperatorPosition`). Anything else, including `parser`, `plugins` and `overrides`, is ignored with a note in *Show Effective Configuration*. A shareable config name is not resolved. Code configs (`.prettierrc.js`, `prettier.config.mjs`) are **never executed**: when one is the nearest config, the layer is skipped. Turn it off with `tidy.prettier.respectProjectConfig`.

## Line width

**Line width follows the layer order too.** For the files Prettier prints, `tidy.wrap_line_length` (also where `.editorconfig`'s `max_line_length` and a `.soukformatrc` `wrap_line_length` land) and `tidy.prettier.printWidth` are two spellings of one value: Tidy takes the width from the highest layer that sets either, whichever key spelled it. Inside a single layer, `tidy.prettier.printWidth` wins over `wrap_line_length`, and a `[lang]` value beats a global one. A width of `0` means no limit; a width nobody set is Prettier's default of 80.

## `.jsbeautifyrc`

If your project already has one (JSONC), Tidy reads it for what js-beautify prints: CSS, SCSS, LESS, HTML, Vue and JavaScript without JSX (not JSON, TypeScript, TSX or JSX). The nearest file inside the workspace folder is used, and its `css`, `html` and `js` sections override its top-level keys. It wins over VS Code settings, `tidy.indent` included.

Every js-beautify option that has a `tidy.*` setting is honoured, as well as `indent_with_tabs`, `indent_char`, `end_with_newline` and `eol`. `content_unformatted` and `void_elements` are added to Tidy's lists and never replace them. Anything else is ignored and listed in *Show Effective Configuration* and the output channel. The file is read as data, never executed. Turn it off with `tidy.jsbeautifyrc`.

Limits: the `overrides` key of the Beautify extension is not supported. For a Vue file only the top-level keys and the `html` section are read. Inside HTML, the `css` and `js` sections are not applied to embedded `<style>` and `<script>`.

## `.soukformatrc`

A JSONC file for style per language and per glob, shared by the team:

```jsonc
{
  // per-language sections (without the "tidy." prefix)
  "css": { "indent": 2, "newline_between_rules": false },
  "typescript": { "singleQuote": true, "semi": false },
  // optional ordered glob overrides (most specific wins)
  "overrides": [
    { "files": "src/**/*.css", "options": { "indent": 8 } }
  ]
}
```

**Tidy: Create Project Config** generates it from your VS Code settings: one section per language found in the folder, without what `.editorconfig`, `.prettierrc` or `.jsbeautifyrc` already provide. It shows the content, writes only after you confirm, and never overwrites a file unless you press **Replace File**. It resolves settings at the folder root, so check the preview if an `.editorconfig` section only matches some files.

The editor offers completion and validation for this file. A malformed `.soukformatrc` never breaks formatting: Tidy ignores it, falls back to the lower layers, and says so (a notification once per session, and the output channel). Unknown keys and invalid values are listed there too. If its `overrides` are too costly to evaluate, Tidy does not format the file and says why.

The `files` globs follow the same git rules as [`.soukformatignore`](ignore-and-coexistence.md#soukformatignore), with these differences: matching is **case-sensitive on every OS**, as in Prettier and EditorConfig, a leading `!` or `#` is an ordinary character, and trailing spaces are kept.

Turn it off with `tidy.soukformatrc`.
