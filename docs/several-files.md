# Several files at once

[Back to the README](../README.md)

- **Tidy: Format Files...** and **Tidy: Check Formatting...** take the whole workspace, a folder inside it, or the files changed in Git.
- In the Explorer, **Format with Tidy** and **Check Formatting with Tidy** do the same for the files and folders you select.

## What happens

1. Tidy lists the files, then formats each one in memory. You can cancel, and nothing is written.
2. *Check* stops there and tells you how many files need formatting. **Show Report** lists them.
3. *Format* shows the counts and the first ten files, and waits for your confirmation.
4. The files are edited, **not saved**. Review them and save, or click **Save These Files**. Saving runs your own on-save settings.

Each file goes through the same settings, exclusions and equivalence check as *Format Document*. A file that no editor is showing is indented from its own content when `editor.detectIndentation` is on.

All the files are changed in one edit, so a single Undo in one of them restores them all. VS Code may ask you to confirm it.

## Which files

- CSS, SCSS, LESS, HTML, JSON, JSONC, JavaScript, TypeScript, JSX, TSX and Vue files, up to 5000 per run. Above that nothing runs: pick a smaller folder.
- Folders are searched without `node_modules`, `.git`, `dist`, minified files (`*.min.*`), `package-lock.json`, `npm-shrinkwrap.json`, and what `files.exclude` and `search.exclude` hide. `.gitignore` is not read.
- A file you select by name in the Explorer is taken even if one of these rules would hide it. `.soukformatignore` still applies.

## What is left alone

- A file that fails the check, or does not parse.
- A file you edit while the confirmation is open.
- A file holding characters that could not be decoded, so that saving cannot replace them: check `files.encoding`.

A file the formatter would not change counts as already formatted, even if it has a syntax error: *Check Formatting* is not a syntax checker.

The report is an unsaved Markdown document. It lists paths and reasons, never the content of a file.
