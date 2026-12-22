// What a batch run says: the recap, the messages and the Markdown report.
import assert from 'node:assert/strict';
import {
  buildReport,
  checkMessage,
  countEntries,
  nothingMessage,
  recapDetail,
  recapTitle
} from '../../../src/batch/report';
import type { BatchEntry } from '../../../src/batch/analyze';

const entry = (kind: BatchEntry['kind'], path: string, reason?: string): BatchEntry => ({
  uri: path,
  path,
  kind,
  reason,
  input: 'SECRET INPUT',
  output: 'SECRET OUTPUT'
});

const ENTRIES = [
  entry('change', 'a.css'),
  entry('clean', 'b.css'),
  entry('clean', 'c.css'),
  entry('skipped', 'd.css', 'excluded'),
  entry('refused', 'e.css', 'could not be read')
];

describe('batch/report', () => {
  it('counts by kind', () => {
    assert.deepEqual(countEntries(ENTRIES), { change: 1, clean: 2, skipped: 1, refused: 1, moved: 0 });
  });

  it('words the check, the recap and the empty run', () => {
    const counts = countEntries(ENTRIES);
    assert.equal(
      checkMessage(counts),
      'Tidy check: 1 file needs formatting, 2 are clean, 1 skipped, 1 refused.'
    );
    assert.equal(recapTitle(1), 'Format 1 file with Tidy?');
    assert.equal(recapTitle(3), 'Format 3 files with Tidy?');
    assert.equal(
      nothingMessage(counts),
      'Tidy: nothing to format. 2 already formatted, 1 skipped, 1 refused.'
    );
    assert.equal(
      recapDetail(counts, ['a.css'], 0),
      '1 to format\n2 already formatted\n1 skipped (ignored, disabled, too large, unsupported)\n' +
        '1 refused (not proven equivalent, or could not be read)\n\n' +
        'Files are edited, not saved: review them, then save.\n' +
        'Saving runs your own on-save settings.\n\na.css'
    );
  });

  it('lists ten paths at most and says how many have unsaved changes', () => {
    const paths = Array.from({ length: 13 }, (_, i) => `f${i}.css`);
    const detail = recapDetail(countEntries([]), paths, 2);
    assert.ok(detail.includes('2 of them already have unsaved changes.'));
    assert.ok(detail.endsWith('f9.css\nand 3 more'));
    assert.ok(!detail.includes('f10.css'));
  });

  it('reports path, status and reason, never a line of the file', () => {
    const report = buildReport(ENTRIES, 'check');
    assert.ok(report.startsWith('# Tidy check'));
    assert.ok(report.includes('## Needs formatting (1)\n\n- `a.css`'));
    assert.ok(report.includes('- `e.css`: could not be read'));
    assert.ok(report.includes('- `d.css`: excluded'));
    assert.ok(!report.includes('SECRET'));
  });

  it('says what a format run wrote and what it left alone', () => {
    const report = buildReport(
      [entry('change', 'a.css'), entry('moved', 'b.css', 'changed during the check, left alone')],
      'formatted'
    );
    assert.ok(report.includes('## Formatted (1)'));
    assert.ok(report.includes('- `b.css`: changed during the check, left alone'));
  });
});

describe('batch/report : unusual paths', () => {
  const listed = (path: string): string =>
    buildReport([{ uri: path, path, kind: 'change' }], 'check');

  it('shows a backtick as it is, inside a longer fence', () => {
    assert.ok(listed('a`b.css').includes('- ``a`b.css``'));
    assert.ok(listed('`x.css').includes('- `` `x.css ``'));
  });

  it('keeps a path with a line break on one line', () => {
    assert.ok(listed('a\n## b.css').includes('- `a?## b.css`'));
  });
});
