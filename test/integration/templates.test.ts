// HTML templates in a real VS Code host. VS Code ships the handlebars language, so
// this checks the real registration: nothing while the setting is off, formatting
// once it is on, nothing again once it is off. VS Code's own HTML extension also
// formats handlebars: it is switched off here so that every edit is Tidy's.
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { activateExtension, clearTouchedConfig, setTidyConfig } from './helpers';

const TEMPLATE =
  '<ul class="{{ listClass }}">\n{{#each items}}\n<li><a href="{{ url }}">{{ name }}</a></li>\n{{/each}}\n</ul>\n';
const NOT_HTML = 'name: {{ name }}\nitems:\n{{#each items}}\n  - {{ this }}\n{{/each}}\n';

async function open(content: string): Promise<vscode.TextDocument> {
  const document = await vscode.workspace.openTextDocument({ language: 'handlebars', content });
  assert.equal(document.languageId, 'handlebars', 'the host must know handlebars');
  return document;
}

async function editsOf(document: vscode.TextDocument): Promise<vscode.TextEdit[]> {
  const edits = await vscode.commands.executeCommand<vscode.TextEdit[] | undefined>(
    'vscode.executeFormatDocumentProvider',
    document.uri,
    { tabSize: 2, insertSpaces: true }
  );
  return edits ?? [];
}

async function apply(document: vscode.TextDocument, edits: vscode.TextEdit[]): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  edit.set(document.uri, edits);
  assert.ok(await vscode.workspace.applyEdit(edit));
}

const tagsOf = (text: string): string[] => text.match(/\{\{[^}]*\}\}/g) ?? [];

describe('HTML templates in a real VS Code host (opt-in)', function () {
  this.timeout(60_000);

  const builtIn = (enabled: boolean | undefined): Thenable<void> =>
    vscode.workspace
      .getConfiguration('html')
      .update('format.enable', enabled, vscode.ConfigurationTarget.Workspace);

  before(async () => {
    await activateExtension();
    await builtIn(false);
  });

  after(async () => {
    await builtIn(undefined);
  });

  afterEach(async () => {
    await clearTouchedConfig();
  });

  it('does nothing until tidy.templates.enable is on, and stops when it is off again', async () => {
    const document = await open(TEMPLATE);
    assert.deepEqual(await editsOf(document), [], 'off by default');

    const restore = await setTidyConfig('templates.enable', true);
    try {
      const edits = await editsOf(document);
      assert.ok(edits.length > 0, 'on: the template is formatted');
      await apply(document, edits);
      assert.deepEqual(tagsOf(document.getText()), tagsOf(TEMPLATE), 'every tag is kept, in order');
      assert.match(document.getText(), /\n +<li>/, 'the list item is indented');
      assert.deepEqual(await editsOf(document), [], 'a second format is a no-op');
    } finally {
      await restore();
    }
    assert.deepEqual(await editsOf(await open(TEMPLATE)), [], 'off again');
  });

  it('leaves a template that does not produce HTML alone', async () => {
    const restore = await setTidyConfig('templates.enable', true);
    try {
      assert.deepEqual(await editsOf(await open(NOT_HTML)), []);
    } finally {
      await restore();
    }
  });
});
