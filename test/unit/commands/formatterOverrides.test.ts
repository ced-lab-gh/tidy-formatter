// "Use Tidy as My Formatter" must not announce a success that a higher-priority
// [language] value (workspace or folder) cancels.
import assert from 'node:assert/strict';
import { findFormatterOverrides, EXTENSION_ID } from '../../../src/commands/setDefaultFormatter';
import {
  defaultFormatterRecapDetail,
  confirmAndApplyDefaultFormatter,
  planUseAsFormatter
} from '../../../src/commands/useAsFormatter';
import { runFormatOnSaveStep } from '../../../src/commands/formatOnSaveOptIn';

interface Settings {
  /** lang -> [lang] editor.defaultFormatter at the workspace. */
  workspace?: Record<string, string>;
  /** folder name -> lang -> value. */
  folders?: Record<string, Record<string, string>>;
  workspaceFile?: boolean;
}

function host(settings: Settings) {
  const names = Object.keys(settings.folders ?? {});
  const messages: { message: string; detail?: string }[] = [];
  const vscode = {
    ConfigurationTarget: { Workspace: 'WS', Global: 'GLOBAL' },
    window: {
      showInformationMessage: (message: string, options?: { detail?: string }) => {
        messages.push({ message, detail: options?.detail });
        return Promise.resolve(undefined);
      },
      showQuickPick: () => Promise.resolve(undefined),
      showErrorMessage: (message: string) => {
        messages.push({ message });
        return Promise.resolve(undefined);
      }
    },
    workspace: {
      workspaceFile: settings.workspaceFile ? {} : undefined,
      workspaceFolders: names.map((name) => ({ name, uri: name })),
      getConfiguration: (_section: string, scope: { uri?: string; languageId: string }) => ({
        inspect: () => ({
          workspaceLanguageValue: settings.workspace?.[scope.languageId],
          workspaceFolderLanguageValue:
            scope.uri === undefined ? undefined : settings.folders?.[scope.uri]?.[scope.languageId]
        }),
        update: () => Promise.resolve()
      })
    }
  };
  return { vscode, messages };
}

const OTHER = 'esbenp.prettier-vscode';

describe('commands : a default formatter that another scope overrides', () => {
  it('at user scope, a workspace [lang] value wins', () => {
    const { vscode } = host({ workspace: { css: OTHER, html: EXTENSION_ID } });
    assert.deepEqual(findFormatterOverrides(vscode, ['css', 'html', 'json'], 'global'), [
      { lang: 'css', where: 'this workspace' }
    ]);
    assert.deepEqual(findFormatterOverrides(vscode, ['css'], 'workspace'), []);
  });

  it('a multi-root folder value wins over both scopes', () => {
    const { vscode } = host({ folders: { web: {}, api: { css: OTHER } } });
    for (const target of ['global', 'workspace'] as const) {
      assert.deepEqual(findFormatterOverrides(vscode, ['css'], target), [
        { lang: 'css', where: 'folder "api"' }
      ]);
    }
  });

  it('does not read a single folder as a second scope', () => {
    const { vscode } = host({ folders: { web: { css: OTHER } } });
    assert.deepEqual(findFormatterOverrides(vscode, ['css'], 'workspace'), []);
  });

  it('says so in the recap, before the write and without claiming one', async () => {
    const { vscode, messages } = host({ workspace: { css: OTHER } });
    await confirmAndApplyDefaultFormatter(vscode, planUseAsFormatter(['css'], true, 'global'));
    const detail = String(messages[0].detail);
    assert.match(detail, /This workspace sets another formatter for css, which would still win here\./);
    assert.doesNotMatch(detail, /was written/);
  });

  it('adds nothing to the recap when nothing overrides', () => {
    const detail = defaultFormatterRecapDetail({
      target: 'global',
      writes: ['css'],
      replaces: [],
      alreadyTidy: []
    });
    assert.doesNotMatch(detail, /would still win/);
  });

  it('does not announce success for the overridden language', async () => {
    const { vscode, messages } = host({ workspace: { css: OTHER } });
    await runFormatOnSaveStep(vscode, ['css', 'html'], 'global');
    const last = messages.at(-1)?.message ?? '';
    assert.match(last, /^Tidy is now the default formatter for html \(user scope\)\./);
    assert.match(
      last,
      /Tidy is set at user scope, but this workspace sets another formatter for css, so it still wins here\./
    );
  });

  it('claims no default at all when every language is overridden', async () => {
    const { vscode, messages } = host({ workspace: { css: OTHER } });
    await runFormatOnSaveStep(vscode, ['css'], 'global');
    assert.doesNotMatch(messages.at(-1)?.message ?? '', /is now the default formatter/);
  });
});
