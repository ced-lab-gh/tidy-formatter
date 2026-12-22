# More questions

[Back to the README](../README.md)

**Why does VS Code keep formatting my code on save?**
`editor.formatOnSave` is on and a default formatter is set for that language. Turn the setting off, globally or per language. If code is still reformatted, an extension has its own save hook: disable or uninstall it. **Tidy: Who Formats This File?** shows the settings in play, but cannot see such a hook; *Help: Start Extension Bisect* finds it.

**Will Tidy replace Prettier or my chosen formatter?**
No. Tidy never contributes `editor.defaultFormatter` in its manifest and never writes it without an explicit confirmation from you.

**How is Tidy different from Prettier?**
Prettier enforces one style with few options. Tidy is a configurable beautifier that follows your VS Code and project settings. For TypeScript, JSX and TSX it runs Prettier and adds its own check.

**Does it work in Cursor, Windsurf or VSCodium?**
Tidy is a standard VS Code extension, published on the Visual Studio Marketplace and on [Open VSX](https://open-vsx.org/extension/ced-lab/tidy-formatter).

**Does it work in Restricted Mode?**
Yes. It then uses your user and built-in settings and reads no project file.

**Can it format large files such as `package-lock.json`?**
JSON and JSONC have their own cap, `tidy.json.maxFileSizeKB` (10240 KB). Other languages use `tidy.maxFileSizeKB` (5120 KB). `0` removes a cap. *Explain Last Format* names the cap that skipped a file.

**Which formats are not supported?**
Indented `.sass`, Astro, and YAML for `.soukformatrc`.

**How do I preview a format?**
Run **Tidy: Preview Format (Diff)**, or **Tidy: Open Playground** to try on sample files.
