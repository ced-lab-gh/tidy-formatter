# Ignore rules and coexistence

[Back to the README](../README.md)

Protected spans are restored as written, and the equivalence check still runs on the whole result.

## In-source ignore comments

```css
/* tidy-ignore-start */
.keep   {  color : red ;  }   /* kept byte for byte */
/* tidy-ignore-end */

.rest { color: blue; }        /* formatted */
```

- **Whole file**: a first comment containing `tidy-ignore-file`, `tidy-ignore` or `prettier-ignore` leaves the document untouched. Exception: a head comment that carries `tidy-ignore-start` or `tidy-ignore-end` is read as a **region** marker, never as a file-ignore.
- **A region**: everything from `tidy-ignore-start` to `tidy-ignore-end` is kept, markers included. An unterminated region runs to the end of the file.
- **The next node**: a lone `// tidy-ignore` or `// prettier-ignore` comment protects what follows (a conservative line heuristic outside Prettier).

**Which engine does what.** On TypeScript, TSX and JSX, Prettier itself honours `// prettier-ignore` on a node. On CSS, SCSS, LESS, HTML, JSON, JSONC and `javascript`, where the printers are js-beautify and jsonc-parser for JSON/JSONC, Tidy protects `tidy-ignore-*` regions itself. That list is a list of **language ids**, not of engines: a `.js` file that contains JSX is routed to Prettier and is still region-masked by Tidy.

In a `.vue` file, regions work inside `<template>`, `<style>` and `<script>` blocks and around whole blocks. A region that starts in one block and ends in another is reported, and part of it may be formatted. In a TypeScript, TSX or JSX script block, a single-node `tidy-ignore` comment keeps the whole block; use `prettier-ignore` or a region.

## `.soukformatignore`

Put a `.soukformatignore` in your project to exclude files, with gitignore syntax:

```gitignore
# vendored or generated, never reformat
*.min.css
dist/
vendor/**/*.js

# but keep this one tidy
!vendor/keep.js
```

- `*`, `?`, `**`, a trailing `/` (folders only) and character classes (`[abc]`, `[!a]`, `[a-z]`) work as in git. A pattern without a `/` applies at any depth. A byte-order mark and CRLF line endings are accepted, and leading spaces are part of the pattern.
- The last matching pattern wins. As in git, **a folder that is excluded cannot be re-included file by file**: exclude `dist/*` rather than `dist/`, then re-include the file.
- On every OS, exclusion patterns ignore case (`DIST/` excludes `dist/`), while `!` re-inclusions respect it.
- The lookup walks up from the file, as far as the root of the drive, and stops at the **first** `.soukformatignore` it finds. A file further up is **not** merged into it.
- It is read only in trusted workspaces. If the file cannot be read at all, Tidy formats normally.
- If Tidy can read it but cannot evaluate it, it leaves the files it governs alone and says why. A file larger than 1 MiB, or too costly to evaluate, excludes its whole folder. A line that cannot be evaluated (for example over 1 024 characters) does too, except files a later valid `!` line re-includes.
- `tidy.respectSoukformatignore` turns it off.

## Alongside Prettier and other formatters

Tidy never contributes `editor.defaultFormatter` in its manifest and never writes it without an explicit confirmation from you. The one command that writes it is **Tidy: Use Tidy as My Formatter**, and before writing anything it shows you a **modal recap** of the exact `"[lang]": { "editor.defaultFormatter": "ced-lab.tidy-formatter" }` keys, the scope, and any formatter each one would replace; a language already pointing at Tidy is listed as such and is not rewritten.

For TypeScript, JSX and TSX, Tidy runs Prettier and adds its own check.

## Deference notice

Tidy looks for Prettier (`.prettierrc*` or a `prettier` key in `package.json`), Biome (`biome.json`), dprint (`dprint.json`) and ESLint (`.eslintrc*` / `eslint.config.*` or an `eslintConfig` key). ESLint does not compete for the formatter slot, and the notice says so. `tidy.deferToOtherFormatters` sets the behaviour:

| Value | Behaviour |
|---|---|
| `notify` (default) | A one-time notice per workspace naming the formatters and fixers it found (Prettier, Biome, dprint, ESLint). |
| `silent-defer` | No notice. Tidy does not scan the workspace for a competitor at activation in this mode. |
| `off` | Detection is ignored. |

The notice never changes `editor.defaultFormatter`, never disables Tidy and never writes a setting. A `.prettierignore` alone does not trigger it, and `.eslintignore` is excluded for the same reason. Detection reads files only in trusted workspaces.
