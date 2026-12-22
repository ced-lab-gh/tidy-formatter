// The native .jsbeautifyrc layer: above the VS Code settings, below every other
// project config, for what js-beautify prints.
import assert from 'node:assert/strict';
import type { LangId } from '../../../src/types';
import { loadConfigHost, type Host } from '../../helpers/vscodeConfigHost';

const FORMATTING = { tabSize: 4, insertSpaces: true };

describe('config : the .jsbeautifyrc layer', () => {
  let host: Host;
  const diagnose = (languageId: LangId, rel: string, text = '') =>
    host.module.readResolvedOptionsWithDiagnostics(
      host.document(languageId, rel, text),
      languageId,
      FORMATTING
    );
  const rc = (value: unknown) => host.write({ '.jsbeautifyrc': JSON.stringify(value) });

  beforeEach(() => {
    host = loadConfigHost();
  });
  afterEach(() => host.dispose());

  it('wins over the VS Code settings, tidy.indent included', () => {
    rc({ indent_size: 2 });
    host.state.settings['tidy.indent'] = 8;
    const { options, jsbeautifyrcPath } = diagnose('css', 'a.css');
    assert.equal(options.tabSize, 2);
    assert.equal(options.sources.tabSize, '.jsbeautifyrc');
    assert.match(String(jsbeautifyrcPath), /\.jsbeautifyrc$/);
  });

  it('loses to .editorconfig and .soukformatrc', () => {
    rc({ indent_size: 2, max_preserve_newlines: 1, preserve_newlines: false });
    host.write({
      '.editorconfig': 'root = true\n[*]\nindent_size = 3\n',
      '.soukformatrc': '{"css": {"preserve_newlines": true}}'
    });
    const { options } = diagnose('css', 'a.css');
    assert.equal(options.tabSize, 3);
    assert.equal(options.engineOptions.preserve_newlines, true);
    assert.equal(options.engineOptions.max_preserve_newlines, 1);
  });

  it('applies the section of the family over the flat keys', () => {
    rc({ indent_size: 2, css: { indent_size: 6 }, html: { indent_size: 3 }, js: { indent_size: 5 } });
    const sizes = (['css', 'scss', 'less', 'html', 'vue', 'javascript'] as LangId[]).map(
      (lang) => diagnose(lang, `a.${lang}`).options.tabSize
    );
    assert.deepEqual(sizes, [6, 6, 6, 3, 3, 5]);
  });

  it('is not read for JSON, the Prettier languages or a .js file with JSX', () => {
    rc({ indent_size: 2 });
    for (const lang of ['json', 'jsonc', 'typescript', 'typescriptreact', 'javascriptreact'] as LangId[]) {
      assert.equal(diagnose(lang, `a.${lang}`).options.tabSize, 4, lang);
    }
    assert.equal(diagnose('javascript', 'a.js', 'const a = <div />;\n').options.tabSize, 4);
  });

  it('maps tabs, end_with_newline and eol', () => {
    rc({ indent_char: '\t', indent_with_tabs: false, end_with_newline: true, eol: '\r\n' });
    const { options, jsbeautifyrcWarnings } = diagnose('css', 'a.css');
    assert.equal(options.insertSpaces, false);
    assert.equal(options.insertFinalNewline, true);
    assert.equal(options.endOfLine, 'crlf');
    assert.deepEqual(jsbeautifyrcWarnings, []);
  });

  it('honours catalogue keys outside the migration table', () => {
    rc({ indent_empty_lines: 'true', newline_between_rules: false });
    const { options } = diagnose('css', 'a.css');
    assert.equal(options.engineOptions.indent_empty_lines, true);
    assert.equal(options.engineOptions.newline_between_rules, false);
  });

  it('adds the tag lists to the ones already set, never replaces them', () => {
    host.state.settings['tidy.content_unformatted'] = ['code'];
    rc({ content_unformatted: ['my-tag', 'code'], void_elements: 'my-icon, my-logo' });
    const { options } = diagnose('html', 'a.html');
    assert.deepEqual(options.engineOptions.content_unformatted, ['code', 'my-tag']);
    assert.deepEqual(options.engineOptions.void_elements, ['my-icon', 'my-logo']);
  });

  it('reports unknown keys and bad values, and never applies them', () => {
    rc({ unescape_strings: true, overrides: [], brace_style: 'nope', css: 3 });
    const { options, jsbeautifyrcWarnings } = diagnose('javascript', 'a.js');
    assert.equal(options.engineOptions.unescape_strings, undefined);
    assert.equal(options.engineOptions.brace_style, undefined);
    assert.equal(jsbeautifyrcWarnings.length, 4);
    assert.ok(
      jsbeautifyrcWarnings.includes('.jsbeautifyrc: unknown or unsupported option "unescape_strings" ignored.')
    );
    host.module.readResolvedOptions(host.document('javascript', 'a.js'), 'javascript', FORMATTING);
    assert.equal(host.state.lines.length, 4);
  });

  it('stays quiet about a known option of another language', () => {
    rc({ selector_separator_newline: false, indent_inner_html: true });
    assert.deepEqual(diagnose('javascript', 'a.js').jsbeautifyrcWarnings, []);
  });

  it('is skipped when untrusted or switched off', () => {
    rc({ indent_size: 2 });
    host.state.trusted = false;
    assert.equal(diagnose('css', 'a.css').options.tabSize, 4);
    host.state.trusted = true;
    host.state.settings['tidy.jsbeautifyrc'] = false;
    assert.equal(diagnose('css', 'a.css').options.tabSize, 4);
  });

  it('reads JSONC with a byte order mark, and sees a rewrite', () => {
    host.write({ '.jsbeautifyrc': '\uFEFF// note\n{"indent_size": 2,}' });
    assert.equal(diagnose('css', 'sub/a.css').options.tabSize, 2);
    rc({ indent_size: 7 });
    assert.equal(diagnose('css', 'sub/a.css').options.tabSize, 7);
  });

  it('never throws on a very deeply nested file', () => {
    host.write({ '.jsbeautifyrc': '{"a":'.repeat(20000) + '1' + '}'.repeat(20000) });
    const d = diagnose('css', 'a.css');
    assert.equal(d.options.tabSize, 4);
    assert.equal(d.jsbeautifyrcWarnings.length, 1);
  });

  it('caps the warnings of a file full of unknown keys', () => {
    rc(Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`nope${i}`, 1])));
    const { jsbeautifyrcWarnings } = diagnose('css', 'a.css');
    assert.equal(jsbeautifyrcWarnings.length, 21);
    assert.equal(jsbeautifyrcWarnings[20], '.jsbeautifyrc: and 480 more warnings.');
  });

  it('ignores a malformed or oversized file, and says so', () => {
    for (const content of ['{"indent_size": ', `{"a": "${'x'.repeat(1_048_577)}"}`]) {
      host.write({ '.jsbeautifyrc': content });
      host.module.resetConfigNotices();
      host.state.toasts.length = 0;
      const d = diagnose('css', 'a.css');
      assert.equal(d.options.tabSize, 4);
      assert.equal(d.jsbeautifyrcWarnings.length, 1);
      host.module.readResolvedOptions(host.document('css', 'a.css'), 'css', FORMATTING);
      assert.deepEqual(host.state.toasts, [
        'Tidy: .jsbeautifyrc could not be read, so its options are not applied.'
      ]);
    }
  });
});
