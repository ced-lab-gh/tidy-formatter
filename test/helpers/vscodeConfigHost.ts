// Loads src/config/vscodeConfig.ts against a minimal 'vscode' stub, for the tests
// of what it reads from project files and what it says about them.
import Module from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { LangId, ResolvedOptions } from '../../src/types';

export interface HostState {
  trusted: boolean;
  root: string;
  /** Full setting id ('tidy.jsbeautifyrc') -> user (global) value. */
  settings: Record<string, unknown>;
  lines: string[];
  toasts: string[];
  shown: number;
  /** Button the next warning toast answers with. */
  pick: string | undefined;
}

interface Diagnostics {
  options: ResolvedOptions;
  warnings: string[];
  jsbeautifyrcPath?: string;
  jsbeautifyrcWarnings: string[];
}

export interface VscodeConfigModule {
  readResolvedOptions(d: unknown, l: LangId, f: { tabSize: number; insertSpaces: boolean }): ResolvedOptions;
  readResolvedOptionsWithDiagnostics(
    d: unknown,
    l: LangId,
    f: { tabSize: number; insertSpaces: boolean }
  ): Diagnostics;
  resetConfigNotices(): void;
}

export interface Host {
  readonly state: HostState;
  readonly module: VscodeConfigModule;
  write(files: Record<string, string>): void;
  document(languageId: LangId, rel: string, text?: string): unknown;
  dispose(): void;
}

type LoadFn = (request: string, parent: unknown, isMain: boolean) => unknown;

export function loadConfigHost(): Host {
  const state: HostState = {
    trusted: true,
    root: mkdtempSync(join(tmpdir(), 'tidy-host-')),
    settings: {},
    lines: [],
    toasts: [],
    shown: 0,
    pick: undefined
  };

  const vscode = {
    window: {
      createOutputChannel: () => ({
        appendLine: (line: string) => state.lines.push(line),
        show: () => {
          state.shown += 1;
        },
        dispose: () => undefined
      }),
      showWarningMessage: (message: string) => {
        state.toasts.push(message);
        return Promise.resolve(state.pick);
      }
    },
    workspace: {
      get isTrusted() {
        return state.trusted;
      },
      getConfiguration(section: string) {
        const full = (key: string) => `${section}.${key}`;
        return {
          get: (key: string, fallback?: unknown) => state.settings[full(key)] ?? fallback,
          inspect: (key: string) =>
            full(key) in state.settings ? { globalValue: state.settings[full(key)] } : undefined
        };
      },
      getWorkspaceFolder: () => ({ uri: { scheme: 'file', fsPath: state.root } })
    }
  };

  const loader = Module as unknown as { _load: LoadFn };
  const originalLoad = loader._load;
  const cachedBefore = new Set(Object.keys(require.cache));
  loader._load = function patched(this: unknown, request, parent, isMain) {
    return request === 'vscode' ? vscode : originalLoad.call(this, request, parent, isMain);
  };
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const module = require('../../src/config/vscodeConfig') as VscodeConfigModule;

  return {
    state,
    module,
    write(files) {
      for (const [rel, content] of Object.entries(files)) {
        const target = join(state.root, ...rel.split('/'));
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
      }
    },
    document(languageId, rel, text = '') {
      const fsPath = join(state.root, ...rel.split('/'));
      return { languageId, uri: { scheme: 'file', fsPath }, getText: () => text };
    },
    dispose() {
      loader._load = originalLoad;
      for (const key of Object.keys(require.cache)) {
        if (!cachedBefore.has(key)) {
          delete require.cache[key];
        }
      }
      rmSync(state.root, { recursive: true, force: true });
    }
  };
}
