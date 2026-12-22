// The dry run over many files and the gate before the single write.
import assert from 'node:assert/strict';
import {
  analyzeFiles,
  stillAsAnalysed,
  type BatchDocument
} from '../../../src/batch/analyze';
import type { ComputedFormat } from '../../../src/pipeline/formatDocument';
import type { FormatStatus } from '../../../src/diagnostics/lastFormat';

const computed = (status: FormatStatus, extra: Partial<ComputedFormat> = {}): ComputedFormat => ({
  status,
  languageId: 'css',
  scope: 'document',
  startOffset: 0,
  endOffset: 0,
  notices: [],
  ...extra
});

const doc = (text: string, version = 1): BatchDocument => ({ version, getText: () => text });

const file = (name: string) => ({ uri: name, path: name });
const LIVE = { isCancellationRequested: false };

describe('batch/analyze : analyzeFiles', () => {
  it('sorts each file into change, clean, skipped or refused', async () => {
    const answers: Record<string, ComputedFormat> = {
      change: computed('applied', { output: 'new' }),
      clean: computed('already-tidy'),
      skipped: computed('ignored-file'),
      refused: computed('guard-rejected', { detail: 'CSS tree changed after formatting' })
    };
    const entries = await analyzeFiles(
      ['change', 'clean', 'skipped', 'refused', 'broken'].map(file),
      {
        open: async (uri) => {
          if (uri === 'broken') throw new Error('secret content');
          return doc(uri);
        },
        compute: async (d) => answers[d.getText()]
      },
      LIVE
    );
    assert.ok(entries);
    assert.deepEqual(
      entries.map((e) => e.kind),
      ['change', 'clean', 'skipped', 'refused', 'refused']
    );
    assert.equal(entries[0].input, 'change');
    assert.equal(entries[0].output, 'new');
    assert.equal(entries[3].reason, 'CSS tree changed after formatting');
    assert.equal(entries[4].reason, 'could not be read');
  });

  it('answers nothing at all once cancelled, between files or inside one', async () => {
    const token = { isCancellationRequested: false };
    let opened = 0;
    const between = await analyzeFiles(
      ['a', 'b'].map(file),
      {
        open: async () => {
          opened += 1;
          return doc('x');
        },
        compute: async () => {
          token.isCancellationRequested = true;
          return computed('applied', { output: 'y' });
        }
      },
      token
    );
    assert.equal(between, undefined);
    assert.equal(opened, 1);
    const inside = await analyzeFiles(
      [file('a')],
      { open: async () => doc('x'), compute: async () => computed('cancelled') },
      LIVE
    );
    assert.equal(inside, undefined);
  });

  it('never carries parser text, which can quote the file, into a reason', async () => {
    const details = [
      "input did not parse: Identifier 'CLIENT_SECRET' has already been declared. (2:7)",
      'engine error: Unexpected token CLIENT_SECRET (3:1)',
      'guard error: CLIENT_SECRET'
    ];
    const entries = await analyzeFiles(
      details.map(file),
      {
        open: async (uri) => doc(uri),
        compute: async (d) => computed('engine-error', { detail: d.getText() })
      },
      LIVE
    );
    assert.deepEqual(
      entries?.map((e) => e.reason),
      ['input did not parse (2:7)', 'engine error (3:1)', 'guard error']
    );
  });
});

describe('batch/analyze : stillAsAnalysed', () => {
  const document = doc('a', 3);
  const entry = { uri: 'a', path: 'a', kind: 'change' as const, input: 'a', version: 3, document };

  it('accepts the same text at the same version', () => {
    assert.equal(stillAsAnalysed(entry, document), true);
  });

  it('refuses a new version or another text', () => {
    const edited = { version: 4, getText: () => 'a' };
    assert.equal(stillAsAnalysed({ ...entry, document: edited }, edited), false);
    assert.equal(stillAsAnalysed(entry, doc('b', 3)), false);
  });

  it('compares the text alone when the host reopened the document', () => {
    assert.equal(stillAsAnalysed(entry, doc('a', 1)), true);
    assert.equal(stillAsAnalysed(entry, doc('b', 1)), false);
  });
});

describe('batch/analyze : undecodable files', () => {
  it('leaves a file holding U+FFFD alone, without formatting it', async () => {
    let computedCalls = 0;
    const entries = await analyzeFiles(
      [file('latin1')],
      {
        open: async () => doc('a{content:"\uFFFD"}'),
        compute: async () => {
          computedCalls += 1;
          return computed('applied', { output: 'new' });
        }
      },
      LIVE
    );
    assert.equal(entries?.[0].kind, 'refused');
    assert.equal(entries?.[0].reason, 'has undecodable characters (check files.encoding)');
    assert.equal(computedCalls, 0);
  });
});

describe('batch/analyze : why a file was skipped', () => {
  const reasonFor = async (status: FormatStatus, detail?: string) => {
    const entries = await analyzeFiles(
      [file('a')],
      { open: async () => doc('a'), compute: async () => computed(status, { detail }) },
      LIVE
    );
    return entries?.[0].reason;
  };

  it('names the rule, never the path of the ignore file', async () => {
    assert.equal(
      await reasonFor('ignored-file', 'c:\\Users\\someone\\app\\.soukformatignore'),
      'excluded by .soukformatignore'
    );
    assert.equal(await reasonFor('ignored-marker'), 'excluded by a comment in the file');
  });

  it('keeps the reason of a config that could not be evaluated', async () => {
    const detail = '.soukformatrc overrides could not be evaluated';
    assert.equal(await reasonFor('ignored-file', detail), detail);
  });
});
