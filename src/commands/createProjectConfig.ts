// Command: "Tidy: Create Project Config". Writes <folder>/.soukformatrc from the
// VS Code settings, after showing its exact content and asking. An existing file
// is only overwritten by the explicit "Replace File" button.
//
// Top level imports NO 'vscode' (idiom of commands/*): testable under mocha.
import { buildProjectConfig, type LanguageResolution } from '../config/projectConfigWriter';
import { SOUKFORMATRC_FILENAME } from '../config/soukformatrc';
import { sanitizeDetail } from '../diagnostics/lastFormat';
import { SUPPORTED_LANG_IDS, type LangId, type ResolvedOptions } from '../types';

export const CREATE_PROJECT_CONFIG_COMMAND_ID = 'tidy.createProjectConfig';

/** File extensions that show a language is used in the folder. */
const EXTENSIONS: Readonly<Record<LangId, readonly string[]>> = {
  css: ['css'],
  scss: ['scss'],
  less: ['less'],
  html: ['html', 'htm'],
  json: ['json'],
  jsonc: ['jsonc'],
  javascript: ['js', 'mjs', 'cjs'],
  typescript: ['ts', 'mts', 'cts'],
  typescriptreact: ['tsx'],
  javascriptreact: ['jsx'],
  vue: ['vue']
};
const EXCLUDE = '**/{node_modules,.git,dist}/**';

const CREATE = 'Create File';
const REPLACE = 'Replace File';
const OPEN = 'Open Existing';

type ReadOptions = (
  document: any,
  lang: LangId,
  formatting: { tabSize: number; insertSpaces: boolean },
  extra: { skipSoukformatrc: boolean }
) => { options: ResolvedOptions };

/** Resolve the options each language present in the folder would get at its root. */
async function resolveFolder(
  vscode: any,
  folder: any,
  read: ReadOptions
): Promise<LanguageResolution[]> {
  const resolutions: LanguageResolution[] = [];
  for (const lang of SUPPORTED_LANG_IDS) {
    const extensions = EXTENSIONS[lang];
    const glob = extensions.length === 1 ? extensions[0] : `{${extensions.join(',')}}`;
    const found = await vscode.workspace.findFiles(
      new vscode.RelativePattern(folder, `**/*.${glob}`),
      EXCLUDE,
      1
    );
    if (found.length === 0) {
      continue;
    }
    // A stand-in document at the folder root: nothing is opened or read from it.
    const document = {
      uri: vscode.Uri.joinPath(folder.uri, `_.${extensions[0]}`),
      languageId: lang,
      getText: () => ''
    };
    const editor = vscode.workspace.getConfiguration('editor', {
      uri: document.uri,
      languageId: lang
    });
    const tabSize = editor.get('tabSize', 4);
    const formatting = {
      tabSize: typeof tabSize === 'number' ? tabSize : 4,
      insertSpaces: editor.get('insertSpaces', true) !== false
    };
    const { options } = read(document, lang, formatting, { skipSoukformatrc: true });
    resolutions.push({ lang, options });
  }
  return resolutions;
}

async function fileExists(vscode: any, uri: unknown): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch (error: unknown) {
    if ((error as { code?: string }).code === 'FileNotFound') {
      return false;
    }
    throw error;
  }
}

async function show(vscode: any, what: unknown): Promise<void> {
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(what));
}

/** Preview, ask, write. Every dismissal returns without writing. */
async function proposeAndWrite(vscode: any, folder: any, content: string): Promise<void> {
  const target = vscode.Uri.joinPath(folder.uri, SOUKFORMATRC_FILENAME);
  const config = vscode.workspace.getConfiguration('tidy', folder.uri);
  const off =
    config.get('soukformatrc', true) === false
      ? ' tidy.soukformatrc is off, so Tidy would not read this file.'
      : '';
  await show(vscode, { language: 'jsonc', content });

  let exists = await fileExists(vscode, target);
  if (!exists) {
    const picked = await vscode.window.showInformationMessage(
      `Create .soukformatrc in ${folder.name}?`,
      {
        modal: true,
        detail: `The preview shows exactly what will be written. Nothing has been written yet.${off}`
      },
      CREATE
    );
    if (picked !== CREATE) {
      return;
    }
    // It may have appeared while the dialog was open: then ask to replace.
    exists = await fileExists(vscode, target);
  }
  if (exists) {
    const picked = await vscode.window.showWarningMessage(
      `A .soukformatrc already exists in ${folder.name}.`,
      {
        modal: true,
        detail: `The preview shows what ${REPLACE} would write. Nothing has been written yet.${off}`
      },
      OPEN,
      REPLACE
    );
    if (picked === OPEN) {
      await show(vscode, target);
    }
    if (picked !== REPLACE) {
      return;
    }
  }

  await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(content));
  await show(vscode, target);
  void vscode.window.showInformationMessage(
    `Tidy: .soukformatrc ${exists ? 'replaced' : 'created'}.`
  );
}

export async function runCreateProjectConfig(vscode: any, read: ReadOptions): Promise<void> {
  try {
    const folders: readonly any[] = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
      void vscode.window.showInformationMessage('Tidy: open a folder first.');
      return;
    }
    if (vscode.workspace.isTrusted === false) {
      void vscode.window.showWarningMessage(
        'Tidy: trust this workspace first. Project configs are not read in Restricted Mode.'
      );
      return;
    }
    const folder =
      folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
    if (folder === undefined) {
      return;
    }
    const resolutions = await resolveFolder(vscode, folder, read);
    const content = buildProjectConfig(resolutions);
    if (content === undefined) {
      void vscode.window.showInformationMessage(
        resolutions.length === 0
          ? `Tidy: no file Tidy formats was found in ${folder.name}.`
          : `Tidy: your project files already set these options in ${folder.name}, so there is nothing to write.`
      );
      return;
    }
    await proposeAndWrite(vscode, folder, content);
  } catch (error: unknown) {
    const cause = error instanceof Error ? sanitizeDetail(error.message) : 'unknown error';
    void vscode.window.showErrorMessage(`Tidy: could not create .soukformatrc (${cause}).`);
  }
}

/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires */
export async function createProjectConfig(): Promise<void> {
  const { readResolvedOptionsWithDiagnostics } = require('../config/vscodeConfig');
  await runCreateProjectConfig(require('vscode'), readResolvedOptionsWithDiagnostics);
}
/* eslint-enable @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires */
