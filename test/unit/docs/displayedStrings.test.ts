// The text the user reads: punctuation, and messages that name the next action.
// Sources are parsed, so comments are ignored and "a ' + 'b" reads as one string.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';

const ROOT = path.resolve(__dirname, '../../..');
const read = (file: string): string => readFileSync(path.join(ROOT, file), 'utf8');

function sources(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    return entry.isDirectory() ? sources(file) : file.endsWith('.ts') ? [file] : [];
  });
}

/** A string expression as displayed, with "{}" for each interpolated value. */
function render(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.reduce((text, span) => `${text}{}${span.literal.text}`, node.head.text);
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = render(node.left);
    const right = render(node.right);
    if (left === undefined && right === undefined) return undefined;
    return `${left ?? '{}'}${right ?? '{}'}`;
  }
  return undefined;
}

function stringsOf(file: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const text = render(node);
    if (text !== undefined) found.push(text);
    else ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true));
  return found;
}

const SPACED_COLON = /\s:(\s|$)/m;
/** Its strings are deliberately messy sample code, not prose. */
const SAMPLE_CODE = 'src/commands/openPlayground.ts';

describe('displayed strings : no space before a colon', () => {
  it('in src/', () => {
    const bad = sources('src')
      .filter((file) => file !== SAMPLE_CODE)
      .flatMap((file) =>
        stringsOf(file)
          .filter((text) => SPACED_COLON.test(text))
          .map((text) => `${file}: ${text}`)
      );
    assert.deepEqual(bad, []);
  });

  it('in package.json and the walkthrough pages', () => {
    const pages = readdirSync(path.join(ROOT, 'media/walkthrough'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `media/walkthrough/${name}`);
    for (const file of ['package.json', ...pages]) {
      const prose = read(file).replace(/^```[\s\S]*?^```/gm, '');
      assert.doesNotMatch(prose, / : /, file);
    }
  });
});

const MIGRATE = 'Tidy: Migrate from JS-CSS-HTML Formatter';
const UNSUPPORTED =
  'Tidy does not format "{}" files. Supported: CSS, SCSS, LESS, HTML, JSON, JSONC, ' +
  'JavaScript, TypeScript, TSX, JSX and Vue.';

const MESSAGES: Readonly<Record<string, readonly string[]>> = {
  'src/commands/useAsFormatter.ts': [
    'Tidy could not read your formatter settings ({}). No setting was changed. Check settings.json for syntax errors, then try again.',
    'Tidy could not save the default formatter ({}). Check that settings.json is valid and writable, then try again.',
    'Tidy: no language was selected, so no setting was changed.',
    'Tidy: none of the selected languages is supported, so no setting was changed.',
    'Tidy: cancelled. No setting was written.'
  ],
  'src/commands/previewFormat.ts': [
    'Tidy could not apply the preview because VS Code refused the edit. Your file was not changed. Run Preview Format (Diff) again.',
    'Tidy could not apply the preview ({}). Your file was not changed. Run Preview Format (Diff) again.',
    "Tidy left this file unchanged: its text clashes with Tidy's internal placeholders, so no safe format is possible. Your file is intact.",
    'Tidy left this file unchanged: a protected section could not be restored exactly. Your file is intact.',
    'Tidy left this file unchanged: the overrides in .soukformatrc could not be fully evaluated. Simplify their glob patterns, or run Tidy: Show Effective Configuration.',
    'Tidy: preview ready for {}. Select {} to write the formatted result. Undo (Ctrl+Z, Cmd+Z on macOS) reverts it in one step.'
  ],
  'src/commands/showConfig.ts': [
    'Tidy could not work out the effective configuration ({}). Check your settings and project config files, then run the command again.'
  ],
  'src/commands/whoFormats.ts': [
    'Tidy could not determine who formats this file ({}). Run Help: Start Extension Bisect to find an extension that formats on save.'
  ],
  'src/migration/runMigration.ts': [
    `Tidy stopped the migration ({}). Settings you confirmed before the error may already be saved. Check settings.json, then run ${MIGRATE} again.`,
    `Tidy could not import your settings ({}). Check that settings.json is valid and writable, then run ${MIGRATE} again.`,
    'Tidy found JS-CSS-HTML Formatter installed. Do you want to import its settings?'
  ],
  'src/types.ts': [UNSUPPORTED],
  'src/commands/formatOnSaveOptIn.ts': [
    'Tidy could not revert format on save for {}. Open Settings and check editor.formatOnSave for these languages. ({})',
    'Tidy could not revert format on save for {}. Open Settings and check editor.formatOnSave for these languages.',
    'Tidy: nothing to revert. The format-on-save settings were changed after Tidy wrote them, so they were left as they are.',
    'Tidy could not finish the format-on-save step ({}). Open Settings to check editor.formatOnSave.'
  ],
  'src/providers/formattingProvider.ts': [
    'Tidy did not apply the format: the selection cuts through a tag, so it is not a complete piece of markup and nothing was changed. Select whole elements and try again. Your file is intact.'
  ]
};

describe('displayed strings : messages say what happened and what to do', () => {
  for (const [file, messages] of Object.entries(MESSAGES)) {
    it(file, () => {
      const strings = stringsOf(file);
      assert.deepEqual(
        messages.filter((message) => !strings.includes(message)),
        []
      );
    });
  }
});

describe('tidy.indent : the description names every project file that wins over it', () => {
  for (const file of ['package.json', 'src/config/optionCatalog.ts']) {
    it(file, () => {
      assert.ok(
        read(file).includes(
          'a project config (.jsbeautifyrc, .editorconfig, .prettierrc, .soukformatrc) still wins over it'
        )
      );
    });
  }
});
