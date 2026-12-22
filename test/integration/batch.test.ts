// Several files at once, in a real VS Code host: what Check and Format write,
// what they leave alone, and what state they leave files in.
//
// A test host refuses to show dialogs, so the prompts are answered by replacing
// vscode.window functions: the test reads exactly what the user would be shown
// and picks a button. Everything else (search, documents, WorkspaceEdit, Git)
// is the real host.
import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { guessIndentation } from '../../src/batch/indentation';
import {
  activateExtension,
  ensureTidyDefaultFormatter,
  runFormatDocument,
  waitUntil,
  workspaceRoot
} from './helpers';

interface Shown {
  readonly message: string;
  readonly detail: string;
  readonly modal: boolean;
  readonly actions: readonly string[];
}

type Answer = (shown: Shown) => Promise<string | undefined> | string | undefined;

/** The window functions replaced here, loosely typed on purpose. */
type Loose = Record<string, (...args: any[]) => any>;

const CANCELLED = 'Tidy: cancelled, nothing was changed.';

let shown: Shown[] = [];
let answer: Answer = () => undefined;
let cancelOnFirstFile = false;
let scopeChoice: string | undefined;
let folderChoice: string | undefined;
const originals: Loose = {};

function replaceWindow(): void {
  const window = vscode.window as unknown as Loose;
  for (const name of [
    'showInformationMessage',
    'showWarningMessage',
    'showErrorMessage',
    'showQuickPick',
    'showOpenDialog',
    'withProgress'
  ]) {
    originals[name] = window[name];
  }
  const prompt = async (message: string, ...rest: any[]) => {
    const options = typeof rest[0] === 'object' ? rest.shift() : {};
    const entry: Shown = {
      message,
      detail: options.detail ?? '',
      modal: options.modal === true,
      actions: rest
    };
    shown.push(entry);
    return answer(entry);
  };
  window.showInformationMessage = prompt;
  window.showWarningMessage = prompt;
  window.showErrorMessage = prompt;
  window.showQuickPick = async () => scopeChoice;
  window.showOpenDialog = async () =>
    folderChoice === undefined ? undefined : [vscode.Uri.file(folderChoice)];
  window.withProgress = (options: any, task: any) =>
    originals.withProgress(options, (progress: any, token: vscode.CancellationToken) => {
      if (!cancelOnFirstFile || !String(options.title).startsWith('Tidy: checking')) {
        return task(progress, token);
      }
      // The cancel click, on the first file the analysis announces.
      const source = new vscode.CancellationTokenSource();
      return task({ report: () => source.cancel() }, source.token);
    });
}

function restoreWindow(): void {
  Object.assign(vscode.window as unknown as Loose, originals);
}

let counter = 0;
const created: string[] = [];

/** A fresh folder per test: the host keeps documents it has already opened. */
function makeFolder(files: Readonly<Record<string, string | Buffer>>): string {
  counter += 1;
  const root = path.join(workspaceRoot(), `batch-tmp-${process.pid}-${counter}`);
  created.push(root);
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return root;
}

const onDisk = (root: string, name: string): string =>
  fs.readFileSync(path.join(root, name), 'utf8');

const openDocument = (root: string, name: string) =>
  vscode.workspace.openTextDocument(vscode.Uri.file(path.join(root, name)));

async function runOn(command: 'format' | 'check', root: string): Promise<void> {
  const uri = vscode.Uri.file(root);
  await vscode.commands.executeCommand(`tidy.${command}SelectedResources`, uri, [uri]);
}

const dirtyUnder = (root: string): string[] =>
  vscode.workspace.textDocuments
    .filter((d) => d.isDirty && d.uri.fsPath.toLowerCase().startsWith(root.toLowerCase()))
    .map((d) => path.relative(root, d.uri.fsPath).replace(/\\/g, '/'))
    .sort();

/** Click the Format button of the recap, leave every other prompt alone. */
const confirmFormat: Answer = (s) => (s.modal ? s.actions[0] : undefined);

const FILES = {
  'a.css': 'a{color:red}\n',
  'sub/b.js': 'const a={x:1,y:2}\n',
  'open.css': 'b{margin:0}\n',
  'ignored.css': 'c{color:red}\n',
  // Does not parse, and the engine would change it: the guard refuses.
  'broken.js': 'const a = ;const b={x:1}\n',
  // "é" as the single Latin-1 byte: not UTF-8, so it cannot be decoded.
  'latin1.css': Buffer.from('a::after{content:"é"}\n', 'latin1'),
  'node_modules/dep/n.css': 'd{color:red}\n',
  'dist/d.css': 'e{color:red}\n',
  '.soukformatignore': 'ignored.css\n'
} as const;

const TO_FORMAT = ['a.css', 'open.css', 'sub/b.js'] as const;
const LEFT_ALONE = [
  'ignored.css',
  'broken.js',
  'node_modules/dep/n.css',
  'dist/d.css'
] as const;

function assertUntouched(root: string, names: readonly string[]): void {
  for (const name of names) {
    assert.equal(onDisk(root, name), String(FILES[name as keyof typeof FILES]), name);
  }
}

function assertNothingWritten(root: string): void {
  assertUntouched(root, [...TO_FORMAT, ...LEFT_ALONE]);
  assert.deepEqual(fs.readFileSync(path.join(root, 'latin1.css')), FILES['latin1.css']);
  assert.deepEqual(dirtyUnder(root), []);
}

describe('BATCH integration : several files in a real VS Code host', function () {
  this.timeout(120_000);

  before(async () => {
    await activateExtension();
    replaceWindow();
  });

  beforeEach(() => {
    shown = [];
    answer = () => undefined;
    cancelOnFirstFile = false;
    scopeChoice = undefined;
    folderChoice = undefined;
  });

  after(async () => {
    restoreWindow();
    // Save the fixtures and revert the untitled reports: closing either dirty
    // would ask a question no one can answer in a test host.
    const dirty = vscode.workspace.textDocuments.filter((d) => d.isDirty && !d.isUntitled);
    await Promise.all(dirty.map((d) => d.save()));
    for (let i = 0; i < 40 && vscode.window.tabGroups.activeTabGroup.activeTab; i += 1) {
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    }
    for (const root of created) {
      try {
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      } catch (error) {
        // The Git extension keeps a handle on its repository folder on Windows.
        console.log(`        could not remove ${root}: ${String(error)}`);
      }
    }
  });

  it('Check counts and reports, and writes nothing', async () => {
    const root = makeFolder(FILES);
    let report = '';
    answer = (s) => (s.actions.includes('Show Report') ? 'Show Report' : undefined);
    await runOn('check', root);
    report = vscode.window.activeTextEditor?.document.getText() ?? '';

    assert.deepEqual(
      shown.map((s) => s.message),
      ['Tidy check: 3 files need formatting, 0 are clean, 1 skipped, 2 refused.']
    );
    console.log(report.replace(/^/gm, '        | '));
    assert.match(report, /## Needs formatting \(3\)/);
    assert.match(report, /ignored\.css`: excluded by \.soukformatignore/);
    assert.match(report, /latin1\.css`: has undecodable characters/);
    assert.ok(!report.includes('node_modules') && !report.includes('dist/'));
    assert.ok(!report.includes('color'), 'the report must not carry file content');
    assert.ok(!report.includes(workspaceRoot()), 'the report must not carry absolute paths');
    assertNothingWritten(root);
  });

  it('a dismissed recap writes nothing', async () => {
    const root = makeFolder(FILES);
    await runOn('format', root);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].modal, true);
    assert.equal(shown[0].message, 'Format 3 files with Tidy?');
    assert.deepEqual([...shown[0].actions], ['Format 3 files', 'Show Report']);
    assertNothingWritten(root);
  });

  it('Format writes the announced files and no other, and saves none of them', async () => {
    const root = makeFolder(FILES);
    await vscode.window.showTextDocument(await openDocument(root, 'open.css'));
    answer = confirmFormat;
    await runOn('format', root);

    const recap = shown[0].detail.split('\n');
    const announced = recap
      .filter((line) => /\.(css|js)$/.test(line))
      .map((line) => line.replace(/^.*batch-tmp-[^/]+\//, ''))
      .sort();
    assert.deepEqual(announced, [...TO_FORMAT]);
    assert.equal(shown[1].message, 'Tidy: formatted 3 files.');

    // The state applyEdit leaves, closed files included.
    console.log(`        dirty after applyEdit: ${dirtyUnder(root).join(', ')}`);
    assert.deepEqual(dirtyUnder(root), [...TO_FORMAT]);
    assertUntouched(root, TO_FORMAT);
    for (const name of TO_FORMAT) {
      const document = await openDocument(root, name);
      assert.notEqual(document.getText(), FILES[name], name);
    }
    assertUntouched(root, LEFT_ALONE);
    assert.deepEqual(fs.readFileSync(path.join(root, 'latin1.css')), FILES['latin1.css']);
    const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs);
    console.log(`        editor tabs after applyEdit: ${tabs.map((t) => t.label).join(', ')}`);

    // One undo, from the one file that is on screen. A test host shows no
    // dialog: a real window may ask before reverting every file.
    const editor = await vscode.window.showTextDocument(await openDocument(root, 'open.css'));
    await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
    const documents = await Promise.all(TO_FORMAT.map((name) => openDocument(root, name)));
    const reverted = (): string[] =>
      TO_FORMAT.filter((name, i) => documents[i].getText() === FILES[name]);
    const started = Date.now();
    await vscode.commands.executeCommand('undo');
    await waitUntil(() => reverted().length === TO_FORMAT.length, 20_000);
    console.log(
      `        reverted by one undo from ${path.basename(editor.document.uri.fsPath)}: ` +
        `${reverted().join(', ') || 'none'} (${Date.now() - started} ms)`
    );
    assert.deepEqual(reverted(), [...TO_FORMAT]);
  });

  it('Save These Files writes exactly the formatted files to disk', async () => {
    const root = makeFolder(FILES);
    answer = (s) => (s.modal ? s.actions[0] : 'Save These Files');
    await runOn('format', root);

    for (const name of TO_FORMAT) {
      assert.notEqual(onDisk(root, name), FILES[name], name);
    }
    assertUntouched(root, LEFT_ALONE);
    assert.deepEqual(fs.readFileSync(path.join(root, 'latin1.css')), FILES['latin1.css']);
    assert.deepEqual(dirtyUnder(root), []);
  });

  it('leaves alone a file that changed while the recap was open', async () => {
    const root = makeFolder(FILES);
    const typed = 'a{color:blue}\n';
    answer = async (s) => {
      if (!s.modal) return undefined;
      const document = await openDocument(root, 'a.css');
      const edit = new vscode.WorkspaceEdit();
      edit.replace(document.uri, new vscode.Range(0, 0, 1, 0), typed);
      await vscode.workspace.applyEdit(edit);
      return s.actions[0];
    };
    await runOn('format', root);

    assert.equal(
      shown[1].message,
      'Tidy: formatted 2 files. 1 changed during the check and was left alone.'
    );
    assert.equal((await openDocument(root, 'a.css')).getText(), typed);
  });

  it('cancelling during the analysis writes nothing and asks nothing', async () => {
    const root = makeFolder(FILES);
    cancelOnFirstFile = true;
    answer = confirmFormat;
    await runOn('format', root);

    assert.deepEqual(
      shown.map((s) => s.message),
      [CANCELLED]
    );
    assertNothingWritten(root);
  });

  it('Format can be confirmed from beside the report', async () => {
    const root = makeFolder(FILES);
    answer = (s) => (s.modal ? 'Show Report' : s.actions.find((a) => a.startsWith('Format ')));
    await runOn('format', root);

    assert.equal(shown[1].message, 'Tidy: read the report, then confirm. Nothing has been written yet.');
    assert.equal(shown[2].message, 'Tidy: formatted 3 files.');
    assert.deepEqual(dirtyUnder(root), [...TO_FORMAT]);
  });

  it('never overwrites a change made on disk while the recap was open', async () => {
    const root = makeFolder(FILES);
    const external = 'z{color:green}\n';
    answer = (s) => {
      if (!s.modal) return 'Save These Files';
      fs.writeFileSync(path.join(root, 'a.css'), external);
      return s.actions[0];
    };
    await runOn('format', root);
    await new Promise((resolve) => setTimeout(resolve, 1500));

    console.log(`        prompts: ${shown.map((s) => s.message).join(' / ')}`);
    assert.equal(onDisk(root, 'a.css'), external);
  });

  it('walks the workspace or a picked folder with the exclusions, .gitignore aside', async () => {
    const root = makeFolder({
      'in.css': 'a{color:red}\n',
      '.gitignore': 'ignored-by-git.css\n',
      'ignored-by-git.css': 'a{color:red}\n',
      'vendor/v.css': 'a{color:red}\n',
      'generated/g.css': 'a{color:red}\n'
    });
    const search = vscode.workspace.getConfiguration('search');
    const files = vscode.workspace.getConfiguration('files');
    await search.update('exclude', { '**/vendor': true }, vscode.ConfigurationTarget.Workspace);
    await files.update('exclude', { '**/generated': true }, vscode.ConfigurationTarget.Workspace);
    try {
      for (const scope of ['Whole workspace', 'A folder...']) {
        scopeChoice = scope;
        folderChoice = root;
        answer = (s) => (s.actions.includes('Show Report') ? 'Show Report' : undefined);
        await vscode.commands.executeCommand('tidy.checkFiles');
        const lines = (vscode.window.activeTextEditor?.document.getText() ?? '')
          .split(/\r?\n/)
          .filter((line) => line.includes(path.basename(root)))
          .map((line) => line.replace(/^.*batch-tmp-[^/]+\/([^`]+)`.*$/, '$1'))
          .sort();
        assert.deepEqual(lines, ['ignored-by-git.css', 'in.css'], scope);
        await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      }
      // A file picked by name is taken even where a folder walk would skip it.
      shown = [];
      answer = () => undefined;
      await runOn('check', path.join(root, 'vendor', 'v.css'));
      assert.equal(
        shown[0].message,
        'Tidy check: 1 file needs formatting, 0 are clean, 0 skipped, 0 refused.'
      );
    } finally {
      await search.update('exclude', undefined, vscode.ConfigurationTarget.Workspace);
      await files.update('exclude', undefined, vscode.ConfigurationTarget.Workspace);
    }
  });

  it('lists the files Git reports as changed', async () => {
    assert.ok(vscode.extensions.getExtension('vscode.git'), 'no Git extension in this host');
    const root = makeFolder({
      'kept.css': 'a{color:red}\n',
      'changed.css': 'a{color:red}\n',
      'removed.css': 'a{color:red}\n'
    });
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
        cwd: root,
        stdio: 'pipe'
      });
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'start');
    fs.writeFileSync(path.join(root, 'changed.css'), 'b{color:red}\n');
    fs.writeFileSync(path.join(root, 'untracked.css'), 'c{color:red}\n');
    fs.rmSync(path.join(root, 'removed.css'));

    const extension = vscode.extensions.getExtension('vscode.git')!;
    const api = (await extension.activate()).getAPI(1);
    await vscode.commands.executeCommand('git.openRepository', root);
    await waitUntil(
      () => api.repositories.some((r: any) => r.rootUri.fsPath.endsWith(path.basename(root))),
      15_000
    );

    scopeChoice = 'Files changed in Git';
    answer = (s) => (s.actions.includes('Show Report') ? 'Show Report' : undefined);
    await vscode.commands.executeCommand('tidy.checkFiles');
    const report = vscode.window.activeTextEditor?.document.getText() ?? '';
    console.log(report.replace(/^/gm, '        | '));
    assert.match(report, /changed\.css/);
    assert.match(report, /untracked\.css/);
    assert.ok(!report.includes('kept.css') && !report.includes('removed.css'));
  });

  it('indents a closed file as Format Document indents an open one', async () => {
    const samples: Readonly<Record<string, string>> = {
      'two.css': '.a {\n  color: red;\n}\n.b{margin:0}\n',
      'four.css': '.a {\n    color: red;\n}\n.b{margin:0}\n',
      'tabs.css': '.a {\n\tcolor: red;\n}\n.b{margin:0}\n',
      'eight.css': '.a {\n        color: red;\n}\n.b{margin:0}\n',
      'flat.css': '.b{margin:0}\n',
      'two.js': 'function f() {\n  return {x:1};\n}\n',
      'tabs.js': 'function f() {\n\treturn {x:1};\n}\n',
      'comment.js': '/**\n * x\n */\nfunction f() {\n   const a = 1,\n         b = 2;\n   return a+b;\n}\n'
    };
    const restore = await ensureTidyDefaultFormatter(['css', 'javascript']);
    try {
      const closed = makeFolder(samples);
      const reference = makeFolder(samples);
      answer = confirmFormat;
      await runOn('format', closed);

      const differences: string[] = [];
      for (const name of Object.keys(samples)) {
        const editor = await vscode.window.showTextDocument(
          await openDocument(reference, name)
        );
        const { tabSize, insertSpaces } = editor.options;
        const guessed = guessIndentation(samples[name], { tabSize: 4, insertSpaces: true });
        assert.deepEqual(guessed, { tabSize, insertSpaces }, `detection of ${name}`);
        await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
        await runFormatDocument();
        await waitUntil(() => editor.document.getText() !== samples[name], 20_000);
        assert.notEqual(editor.document.getText(), samples[name], `Format Document on ${name}`);
        const batch = (await openDocument(closed, name)).getText();
        if (batch !== editor.document.getText()) differences.push(name);
      }
      assert.deepEqual(differences, []);
    } finally {
      await restore();
    }
  });
});
