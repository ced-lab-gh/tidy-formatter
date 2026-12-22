// The template provider exists only while tidy.templates.enable is on.
import assert from 'node:assert/strict';
import Module from 'node:module';
import type * as Registration from '../../../src/providers/templateRegistration';

type LoadFn = (request: string, parent: unknown, isMain: boolean) => unknown;
type Selector = { language: string; pattern?: string };

const state = {
  enabled: false,
  live: new Set<Selector>(),
  change: (): void => undefined
};

const stub = {
  Disposable: class {
    constructor(readonly dispose: () => void) {}
  },
  workspace: {
    getConfiguration: () => ({ get: () => state.enabled }),
    onDidChangeConfiguration(listener: (e: { affectsConfiguration(): boolean }) => void) {
      state.change = () => listener({ affectsConfiguration: () => true });
      return { dispose: () => (state.change = () => undefined) };
    }
  },
  languages: {
    registerDocumentFormattingEditProvider(selector: Selector) {
      state.live.add(selector);
      return { dispose: () => state.live.delete(selector) };
    }
  }
};

describe('providers/templateRegistration', () => {
  const loader = Module as unknown as { _load: LoadFn };
  let original: LoadFn;
  let cachedBefore: Set<string>;
  let registration: typeof Registration;

  before(() => {
    original = loader._load;
    cachedBefore = new Set(Object.keys(require.cache));
    loader._load = function (this: unknown, request, parent, isMain) {
      return request === 'vscode' ? stub : original.call(this, request, parent, isMain);
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    registration = require('../../../src/providers/templateRegistration') as typeof Registration;
  });

  after(() => {
    loader._load = original;
    for (const key of Object.keys(require.cache)) {
      if (!cachedBefore.has(key)) delete require.cache[key];
    }
  });

  it('registers nothing by default, follows the setting, and cleans up', () => {
    const disposable = registration.registerTemplateFormatting({} as never);
    assert.equal(state.live.size, 0);

    state.enabled = true;
    state.change();
    state.change();
    assert.equal(state.live.size, 10);
    const jinja = [...state.live].find((selector) => selector.language === 'jinja');
    assert.ok(jinja?.pattern, 'the generic jinja id is limited to html file names');

    state.enabled = false;
    state.change();
    assert.equal(state.live.size, 0);

    state.enabled = true;
    state.change();
    disposable.dispose();
    assert.equal(state.live.size, 0);
  });
});
