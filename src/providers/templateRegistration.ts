// HTML templates are registered ONLY while tidy.templates.enable is on somewhere:
// a formatter that is merely registered can become the one format-on-save uses
// for a language nothing else formats. The single listener below adds or removes
// that registration; it never formats, edits or writes anything.
import * as vscode from 'vscode';
import {
  JINJA_HTML_GLOB,
  TEMPLATE_LANGUAGE_IDS,
  TEMPLATE_SETTING
} from '../config/templateGate';

/** On in the user or workspace settings, or in any workspace folder. */
function templatesEnabledAnywhere(): boolean {
  const scopes = [undefined, ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri)];
  return scopes.some((uri) =>
    vscode.workspace.getConfiguration('tidy', uri).get<boolean>(TEMPLATE_SETTING, false)
  );
}

function selectorFor(languageId: string): vscode.DocumentFilter {
  return languageId === 'jinja'
    ? { language: languageId, scheme: '*', pattern: JINJA_HTML_GLOB }
    : { language: languageId, scheme: '*' };
}

/** Document formatting only: a selection of a template is not a unit. */
export function registerTemplateFormatting(
  provider: vscode.DocumentFormattingEditProvider
): vscode.Disposable {
  let registered: readonly vscode.Disposable[] = [];
  const dispose = (): void => {
    registered.forEach((registration) => registration.dispose());
    registered = [];
  };
  const sync = (): void => {
    if (!templatesEnabledAnywhere()) {
      dispose();
    } else if (registered.length === 0) {
      registered = TEMPLATE_LANGUAGE_IDS.map((languageId) =>
        vscode.languages.registerDocumentFormattingEditProvider(selectorFor(languageId), provider)
      );
    }
  };
  sync();
  const listener = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration(`tidy.${TEMPLATE_SETTING}`)) {
      sync();
    }
  });
  return new vscode.Disposable(() => {
    listener.dispose();
    dispose();
  });
}
