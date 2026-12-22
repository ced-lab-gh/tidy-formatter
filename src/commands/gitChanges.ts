// "Files changed in Git", read from the built-in Git extension's API. Read-only:
// it asks for a status and reads the change lists.
import * as vscode from 'vscode';
import { changedUris, type GitChanges } from '../batch/collect';
import { getTidyOutputChannel } from '../diagnostics/outputChannel';
import { sanitizeDetail } from '../diagnostics/lastFormat';

interface GitRepository {
  readonly state: GitChanges<vscode.Uri>;
  status(): Promise<void>;
}

interface GitApi {
  readonly state?: 'uninitialized' | 'initialized';
  readonly onDidChangeState?: vscode.Event<string>;
  readonly repositories: readonly GitRepository[];
}

/** How long the first repository scan is waited for. */
const SCAN_TIMEOUT_MS = 10_000;

/** Resolve once the first scan is done: before it, the lists read as empty. */
function scanned(api: GitApi): Promise<void> {
  const onDidChangeState = api.onDidChangeState;
  if (api.state !== 'uninitialized' || onDidChangeState === undefined) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const listener = onDidChangeState((state) => {
      if (state !== 'initialized') return;
      clearTimeout(timer);
      listener.dispose();
      resolve();
    });
    const timer = setTimeout(() => {
      listener.dispose();
      reject(new Error('the repositories were not scanned in time'));
    }, SCAN_TIMEOUT_MS);
  });
}

/** Changed files of every repository, or undefined when Git cannot list them. */
export async function gitChangedFiles(): Promise<vscode.Uri[] | undefined> {
  const extension = vscode.extensions.getExtension<{ getAPI(version: 1): GitApi }>(
    'vscode.git'
  );
  if (extension === undefined) return undefined;
  try {
    const api = (await extension.activate()).getAPI(1);
    await scanned(api);
    await Promise.all(api.repositories.map((repository) => repository.status()));
    return changedUris(api.repositories.map((repository) => repository.state));
  } catch (error: unknown) {
    // Disabled Git throws here; the reason goes to the channel, not the toast.
    getTidyOutputChannel().appendLine(
      `[batch] Git could not be read: ${sanitizeDetail(String(error))}`
    );
    return undefined;
  }
}
