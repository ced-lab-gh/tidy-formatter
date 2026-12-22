// "Format Files..." and "Check Formatting...", and their two Explorer entries.
//
// Every file goes through computeFormat, so through the gates, options,
// exclusions and guard of Format Document. The analysis writes nothing. Format
// then writes ONE WorkspaceEdit, only after a modal recap is confirmed, and only
// into documents that still hold the analysed text. Nothing is saved without an
// explicit click: applyEdit is NOT given isRefactoring, which would let
// files.refactoring.autoSave save for the user.
import * as vscode from 'vscode';
import {
  analyzeFiles,
  stillAsAnalysed,
  type BatchEntry
} from '../batch/analyze';
import {
  compileExclusions,
  isBatchFile,
  uniqueUris,
  FILE_LIMIT,
  FIND_EXCLUDE,
  FIND_INCLUDE
} from '../batch/collect';
import { guessIndentation } from '../batch/indentation';
import {
  buildReport,
  checkMessage,
  countEntries,
  files,
  nothingMessage,
  recapDetail,
  recapTitle,
  type ReportMode
} from '../batch/report';
import { computeFormat, type ComputedFormat } from '../pipeline/formatDocument';
import { getTidyOutputChannel } from '../diagnostics/outputChannel';
import { sanitizeDetail } from '../diagnostics/lastFormat';
import { gitChangedFiles } from './gitChanges';

export const FORMAT_FILES_COMMAND_ID = 'tidy.formatFiles';
export const CHECK_FILES_COMMAND_ID = 'tidy.checkFiles';
export const FORMAT_RESOURCES_COMMAND_ID = 'tidy.formatSelectedResources';
export const CHECK_RESOURCES_COMMAND_ID = 'tidy.checkSelectedResources';

type Mode = 'format' | 'check';

const SCOPE_WORKSPACE = 'Whole workspace';
const SCOPE_FOLDER = 'A folder...';
const SCOPE_GIT = 'Files changed in Git';

const SHOW_REPORT = 'Show Report';
const SAVE_FILES = 'Save These Files';

/** The files to look at, or the sentence saying why there are none. */
type Collected =
  | { readonly uris: readonly vscode.Uri[] }
  | { readonly message: string };

type Collector = (token: vscode.CancellationToken) => Promise<Collected>;

/** True while files are being collected or analysed. */
let busy = false;

function info(message: string, ...actions: string[]): Thenable<string | undefined> {
  return vscode.window.showInformationMessage(message, ...actions);
}

function log(line: string): void {
  getTidyOutputChannel().appendLine(
    `[${new Date().toISOString()}] ${sanitizeDetail(line)}`
  );
}

/* --- collecting ----------------------------------------------------------- */

/** Inside a workspace folder and not excluded there. */
function makeFilter(): (uri: vscode.Uri) => boolean {
  const byFolder = new Map(
    (vscode.workspace.workspaceFolders ?? []).map((folder) => [
      folder.uri.toString(),
      compileExclusions(
        vscode.workspace.getConfiguration('files', folder.uri).get('exclude'),
        vscode.workspace.getConfiguration('search', folder.uri).get('exclude')
      )
    ])
  );
  return (uri) => {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    const excluded = folder && byFolder.get(folder.uri.toString());
    return excluded !== undefined && !excluded(vscode.workspace.asRelativePath(uri, false));
  };
}

async function walk(
  folder: vscode.Uri,
  token: vscode.CancellationToken
): Promise<vscode.Uri[]> {
  // No maxResults: a truncated list could not be told from a complete one.
  const found = await vscode.workspace.findFiles(
    new vscode.RelativePattern(folder, FIND_INCLUDE),
    FIND_EXCLUDE,
    undefined,
    token
  );
  return found.filter(makeFilter());
}

async function fileType(uri: vscode.Uri): Promise<vscode.FileType | undefined> {
  try {
    return (await vscode.workspace.fs.stat(uri)).type;
  } catch {
    return undefined; // deleted, or not reachable: there is nothing to format
  }
}

const collectWorkspace: Collector = async (token) => {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const found = await Promise.all(folders.map((folder) => walk(folder.uri, token)));
  return { uris: found.flat() };
};

const collectGit: Collector = async () => {
  const changed = await gitChangedFiles();
  if (changed === undefined) {
    return {
      message:
        'Tidy: the built-in Git extension is not available, so changed files cannot be listed.'
    };
  }
  const candidates = changed.filter((uri) => isBatchFile(uri.path)).filter(makeFilter());
  const types = await Promise.all(candidates.map(fileType));
  const uris = candidates.filter((_, i) => ((types[i] ?? 0) & vscode.FileType.File) !== 0);
  return uris.length > 0
    ? { uris }
    : { message: 'Tidy: no changed file that Tidy supports.' };
};

/**
 * The Explorer selection: folders are walked with the exclusions, a file the
 * user picked by name is taken as it is (.soukformatignore still applies).
 */
function collectSelection(selection: readonly vscode.Uri[]): Collector {
  return async (token) => {
    const found = await Promise.all(
      selection.map(async (uri) => {
        const type = await fileType(uri);
        if (type === undefined) return [];
        if ((type & vscode.FileType.Directory) !== 0) return walk(uri, token);
        return isBatchFile(uri.path) ? [uri] : [];
      })
    );
    return { uris: found.flat() };
  };
}

/** The scope choice of the two palette commands. Undefined when dismissed. */
async function pickScope(): Promise<Collector | undefined> {
  const scope = await vscode.window.showQuickPick(
    [SCOPE_WORKSPACE, SCOPE_FOLDER, SCOPE_GIT],
    { placeHolder: 'Which files?' }
  );
  if (scope === SCOPE_WORKSPACE) return collectWorkspace;
  if (scope === SCOPE_GIT) return collectGit;
  if (scope !== SCOPE_FOLDER) return undefined;
  const picked = await vscode.window.showOpenDialog({
    canSelectFolders: true,
    canSelectFiles: false,
    canSelectMany: false,
    defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
    openLabel: 'Select Folder'
  });
  const folder = picked?.[0];
  if (folder === undefined) return undefined;
  // Outside the workspace its ignore files and project configs would not apply.
  if (vscode.workspace.getWorkspaceFolder(folder) === undefined) {
    void info('Tidy: choose a folder inside the workspace.');
    return undefined;
  }
  return collectSelection([folder]);
}

/* --- analysing ------------------------------------------------------------ */

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' ? value : fallback;
}

/**
 * The options Format Document would be given. A visible editor states them; for
 * any other file they are what VS Code would set on opening it.
 */
function formattingOptionsFor(document: vscode.TextDocument): vscode.FormattingOptions {
  const uri = document.uri.toString();
  const editor = vscode.window.visibleTextEditors.find(
    (e) => e.document.uri.toString() === uri
  );
  if (editor !== undefined) {
    const { indentSize, tabSize, insertSpaces } = editor.options;
    return {
      tabSize: numberOr(indentSize, numberOr(tabSize, 4)),
      insertSpaces: insertSpaces !== false
    };
  }
  const config = vscode.workspace.getConfiguration('editor', {
    uri: document.uri,
    languageId: document.languageId
  });
  const tabSize = numberOr(config.get('tabSize'), 4);
  const insertSpaces = config.get('insertSpaces') !== false;
  if (config.get('detectIndentation') !== false) {
    return { ...guessIndentation(document.getText(), { tabSize, insertSpaces }) };
  }
  return { tabSize: numberOr(config.get('indentSize'), tabSize), insertSpaces };
}

async function computeFile(
  document: vscode.TextDocument,
  path: string,
  token: vscode.CancellationToken
): Promise<ComputedFormat> {
  const result = await computeFormat(
    document,
    formattingOptionsFor(document),
    token,
    undefined,
    (bytes) => log(`${path} notice: formatting ${Math.round(bytes / 1024)} KB, this can take a while`)
  );
  for (const notice of result.notices) {
    log(`${path} notice: ${notice}`);
  }
  return result;
}

/** Collect then analyse. Undefined once a message has said why there is nothing. */
async function analyse(collect: Collector): Promise<BatchEntry<vscode.Uri>[] | undefined> {
  const cancelled = 'Tidy: cancelled, nothing was changed.';
  const collected = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Tidy: looking for files',
      cancellable: true
    },
    async (_progress, token) => {
      const result = await collect(token);
      return token.isCancellationRequested ? { message: cancelled } : result;
    }
  );
  if ('message' in collected) {
    void info(collected.message);
    return undefined;
  }

  const targets = uniqueUris(collected.uris)
    .filter((uri) => vscode.workspace.fs.isWritableFileSystem(uri.scheme) !== false)
    .map((uri) => ({ uri, path: vscode.workspace.asRelativePath(uri) }))
    .sort((a, b) => a.path.localeCompare(b.path));
  if (targets.length === 0) {
    void info('Tidy: no file that Tidy supports here.');
    return undefined;
  }
  if (targets.length > FILE_LIMIT) {
    void info(
      `Tidy: more than ${FILE_LIMIT} files match. Run the command on a smaller folder.`
    );
    return undefined;
  }

  const entries = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Tidy: checking ${files(targets.length)}`,
      cancellable: true
    },
    (progress, token) =>
      analyzeFiles(
        targets,
        {
          open: async (uri: vscode.Uri) => vscode.workspace.openTextDocument(uri),
          compute: (document: vscode.TextDocument, path) =>
            computeFile(document, path, token)
        },
        token,
        (path) => progress.report({ message: path, increment: 100 / targets.length })
      )
  );
  if (entries === undefined) {
    void info(cancelled);
  }
  return entries;
}

/* --- reporting and writing ------------------------------------------------ */

async function openReport(
  entries: readonly BatchEntry[],
  mode: ReportMode
): Promise<void> {
  const document = await vscode.workspace.openTextDocument({
    language: 'markdown',
    content: buildReport(entries, mode)
  });
  await vscode.window.showTextDocument(document, { preview: false });
}

async function offerReport(
  message: string,
  entries: readonly BatchEntry[],
  mode: ReportMode
): Promise<void> {
  if ((await info(message, SHOW_REPORT)) === SHOW_REPORT) {
    await openReport(entries, mode);
  }
}

/** The modal recap. True only on an explicit click on the Format button. */
async function confirm(entries: readonly BatchEntry<vscode.Uri>[]): Promise<boolean> {
  const counts = countEntries(entries);
  const changes = entries.filter((e) => e.kind === 'change');
  const uris = new Set(changes.map((e) => e.uri.toString()));
  const unsaved = vscode.workspace.textDocuments.filter(
    (d) => d.isDirty && uris.has(d.uri.toString())
  ).length;
  const format = `Format ${files(counts.change)}`;
  const picked = await vscode.window.showInformationMessage(
    recapTitle(counts.change),
    {
      modal: true,
      detail: recapDetail(counts, changes.map((e) => e.path), unsaved)
    },
    format,
    SHOW_REPORT
  );
  if (picked !== SHOW_REPORT) return picked === format;
  // A modal would hide the report: the confirmation waits beside it instead.
  await openReport(entries, 'preview');
  return (
    (await info('Tidy: read the report, then confirm. Nothing has been written yet.', format)) ===
    format
  );
}

async function reopen(uri: vscode.Uri): Promise<vscode.TextDocument | undefined> {
  try {
    return await vscode.workspace.openTextDocument(uri);
  } catch {
    return undefined; // gone since the analysis: counted as changed
  }
}

/**
 * Write the confirmed files in one WorkspaceEdit. A document that moved since it
 * was analysed is left alone and returned as 'moved'. Undefined when VS Code
 * refused the edit.
 */
async function write(
  entries: readonly BatchEntry<vscode.Uri>[]
): Promise<BatchEntry<vscode.Uri>[] | undefined> {
  const documents = new Map<BatchEntry, vscode.TextDocument | undefined>();
  for (const entry of entries) {
    if (entry.kind === 'change') documents.set(entry, await reopen(entry.uri));
  }
  // No await from here to applyEdit, so nothing can move after its check.
  const edit = new vscode.WorkspaceEdit();
  const results = entries.map((entry): BatchEntry<vscode.Uri> => {
    if (entry.kind !== 'change') return entry;
    const document = documents.get(entry);
    if (document === undefined || !stillAsAnalysed(entry, document)) {
      return { ...entry, kind: 'moved', reason: 'left alone' };
    }
    const whole = new vscode.Range(
      document.positionAt(0),
      document.positionAt((entry.input as string).length)
    );
    edit.replace(entry.uri, whole, entry.output as string);
    return entry;
  });
  if (!results.some((e) => e.kind === 'change')) return results;
  return (await vscode.workspace.applyEdit(edit)) ? results : undefined;
}

async function save(uris: readonly vscode.Uri[]): Promise<void> {
  let failed = 0;
  for (const uri of uris) {
    const document = await reopen(uri);
    if (document === undefined || (document.isDirty && !(await document.save()))) {
      failed += 1;
    }
  }
  if (failed > 0) {
    void vscode.window.showWarningMessage(`Tidy: ${files(failed)} could not be saved.`);
  }
}

async function formatConfirmed(entries: readonly BatchEntry<vscode.Uri>[]): Promise<void> {
  const results = await write(entries);
  if (results === undefined) {
    void vscode.window.showWarningMessage(
      'Tidy: VS Code refused the edit. Check the files before saving them.'
    );
    return;
  }
  const counts = countEntries(results);
  log(`batch format: ${counts.change} formatted, ${counts.moved} changed during the check`);
  const moved =
    counts.moved === 0
      ? ''
      : ` ${counts.moved} changed during the check and ${counts.moved === 1 ? 'was' : 'were'} left alone.`;
  const picked = await info(
    `Tidy: formatted ${files(counts.change)}.${moved}`,
    ...(counts.change > 0 ? [SAVE_FILES] : []),
    SHOW_REPORT
  );
  if (picked === SAVE_FILES) {
    await save(results.filter((e) => e.kind === 'change').map((e) => e.uri));
  } else if (picked === SHOW_REPORT) {
    await openReport(results, 'formatted');
  }
}

/* --- commands ------------------------------------------------------------- */

async function run(mode: Mode, scope: () => Promise<Collector | undefined>): Promise<void> {
  if ((vscode.workspace.workspaceFolders ?? []).length === 0) {
    void info('Tidy: open a folder first.');
    return;
  }
  try {
    const collect = await scope();
    if (collect === undefined) return;
    if (busy) {
      void info('Tidy: a run over several files is already in progress.');
      return;
    }
    busy = true;
    let entries: BatchEntry<vscode.Uri>[] | undefined;
    try {
      entries = await analyse(collect);
    } finally {
      busy = false;
    }
    if (entries === undefined) return;

    const counts = countEntries(entries);
    log(
      `batch ${mode}: ${counts.change} to format, ${counts.clean} clean, ` +
        `${counts.skipped} skipped, ${counts.refused} refused`
    );
    if (mode === 'check') {
      await offerReport(checkMessage(counts), entries, 'check');
    } else if (counts.change === 0) {
      await offerReport(nothingMessage(counts), entries, 'preview');
    } else if (await confirm(entries)) {
      await formatConfirmed(entries);
    }
  } catch (error: unknown) {
    const detail = error instanceof Error ? sanitizeDetail(error.message) : 'unknown error';
    void vscode.window.showErrorMessage(`Tidy: the run over several files failed (${detail}).`);
  }
}

export function formatFiles(): Promise<void> {
  return run('format', pickScope);
}

export function checkFiles(): Promise<void> {
  return run('check', pickScope);
}

/** Explorer arguments: the clicked resource, then the whole selection. */
function runOnSelection(mode: Mode, uri?: vscode.Uri, uris?: vscode.Uri[]): Promise<void> {
  const selection = uris && uris.length > 0 ? uris : uri ? [uri] : [];
  if (selection.length === 0) {
    void info('Tidy: select files or folders in the Explorer first.');
    return Promise.resolve();
  }
  return run(mode, async () => collectSelection(selection));
}

export function formatSelectedResources(uri?: vscode.Uri, uris?: vscode.Uri[]): Promise<void> {
  return runOnSelection('format', uri, uris);
}

export function checkSelectedResources(uri?: vscode.Uri, uris?: vscode.Uri[]): Promise<void> {
  return runOnSelection('check', uri, uris);
}
