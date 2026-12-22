# Safety

[Back to the README](../README.md)

Tidy does not write a file that fails its equivalence check against your original. When the check fails, or cannot run, you get zero edits.

## What is compared

- **JavaScript, TypeScript, JSX, TSX.** Input and output are parsed and their syntax trees compared, ignoring whitespace and style. A dedicated check also compares JSX tag boundaries, so a mangled `< Foo bar = {x} />` is rejected even though it still parses as TSX.
- **CSS, SCSS, LESS.** PostCSS trees.
- **HTML.** parse5 trees. Embedded `<style>` bodies are compared as PostCSS trees, JavaScript `<script>` bodies as syntax trees plus their comment list, JSON bodies as parsed values. A body whose declared language cannot be parsed is compared byte for byte.
- **JSON, JSONC.** The parsed value must be unchanged.
- **Vue.** Each block, then the structure of the whole file. See [Vue](languages.md#vue-single-file-components).

For HTML, Tidy also checks the spaces a browser would draw: if a format would add or remove white space between two inline items, nothing is written. This is decided from the element names and their own `style` attribute, not from your stylesheets, so a `div` or `li` turned inline by a stylesheet still gets a line break between siblings.

## Drawn whitespace in HTML

`<pre>`, `<textarea>`, `<xmp>`, `<listing>` and `<plaintext>` are compared byte for byte. `xml:space="preserve"` (SVG) and an inline CSS `white-space` value that preserves whitespace are read from the element and inherited by its subtree. When an embedded `<style>` sets such a value, Tidy refuses the document, because deciding which elements the selectors match would take a CSS selector engine. A stylesheet loaded through `<link>` is outside what a single-file check can see.

## Line directives

`// @ts-expect-error`, `// @ts-ignore`, `// eslint-disable-next-line` and `// eslint-disable-line` apply to one line. If formatting would split that line or move code off it, Tidy keeps the code as you wrote it, and if it cannot, it refuses the file and writes nothing (in a `.vue` file, only that script block is left as it was). This applies to JavaScript, TypeScript, JSX, TSX, Vue scripts and inline `<script>` in HTML.

A file is refused when the directive sits above a line Tidy cannot keep whole, for example an argument followed by others on the same line, a link of a method chain or a branch of a ternary.

## Guarantees and their limits

- **Idempotence, verified in the test corpus, not per format.** `format(format(x))` equals `format(x)` for the fixtures of the corpus. To be exact: this is a property the test
  suite proves, **not** a check run on each format. The checks that run before a write are the equivalence checks above.
- **Only what you asked for.** *Format Document* and *Format Selection* produce edits only for the document they were run on. A [run over several files](several-files.md) lists the files first and edits them only after you confirm.
- **No silent failures.** A refused format shows a notification (once per file and per outcome in a session, so format on save does not repeat it) and adds a line to the *Tidy Formatter* output channel every time. *Explain Last Format* gives the current reason.

## What the output channel records

The line holds an ISO timestamp, the file's name, its language id, the engine id, the status, whether it was a selection, and one short sanitized reason (for a file skipped by an ignore rule, the path of the `.soukformatignore`, or why it could not be evaluated). **Tidy never copies your document into it**, and the reason is cut to its first line and capped at 200 characters before it is stored or printed, so a parser's multi-line code frame cannot reach it. What remains is the parser's own first line, and that one short line can quote a few characters of the construct that failed. Nothing is persisted and nothing leaves your machine.

## Preview before writing

**Tidy: Preview Format (Diff)** opens a read-only diff of the original and the result. Opening it writes nothing.

- It runs the same chain as *Format Document*, including the check, the language switch, the size cap and the ignore rules. If a format would be refused, no diff opens.
- A document larger than 256 KB shows a progress notification, and you can cancel.
- **Apply** writes the result as a single undo entry.
- If the document changed while the diff was open, **nothing is written** and Tidy asks you to preview again.

Startup, the separately loaded chunks and the status bar are described in [internals](internals.md).
