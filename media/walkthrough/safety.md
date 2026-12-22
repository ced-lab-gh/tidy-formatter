# Safety first: nothing is written until it is proven equivalent

Before any write, Tidy compares the formatted result with your original. A check that fails, or cannot be completed, counts as a failure: a format Tidy cannot prove safe produces **zero edits** and your file is left as it was.

- JavaScript, TypeScript, JSX and TSX are compared as syntax trees, CSS, SCSS, LESS and HTML as parsed trees, JSON as parsed values, Vue block by block.
- **Idempotence, proven in the test corpus, not on your file.** It is **not** a check that runs at format time.
- A refused format shows a notice and adds a line to the *Tidy Formatter* output channel. **Tidy never copies your document into that line**: the reason is cut to its first line and capped at 200 characters, though the parser's own first line can quote a few characters of the failing code. Nothing leaves your machine.

Run **Tidy: Show Effective Configuration** to see every resolved option and where it comes from.

[What the check covers, and what it does not (README)](https://github.com/ced-lab-gh/tidy-formatter#safety)
