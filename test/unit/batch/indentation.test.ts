// The indentation of a file no editor shows, guessed as editor.detectIndentation
// does. Parity with a real host is test/integration/batch.test.ts.
import assert from 'node:assert/strict';
import { guessIndentation } from '../../../src/batch/indentation';

const DEFAULTS = { tabSize: 4, insertSpaces: true };

describe('batch/indentation : guessIndentation', () => {
  it('reads two spaces', () => {
    const text = 'a {\n  b: 1;\n  c {\n    d: 2;\n  }\n}\n';
    assert.deepEqual(guessIndentation(text, DEFAULTS), { tabSize: 2, insertSpaces: true });
  });

  it('reads four spaces over a default of two', () => {
    const text = 'a {\n    b: 1;\n    c {\n        d: 2;\n    }\n}\n';
    assert.deepEqual(guessIndentation(text, { tabSize: 2, insertSpaces: true }), {
      tabSize: 4,
      insertSpaces: true
    });
  });

  it('reads tabs and keeps the default width', () => {
    const text = 'a {\r\n\tb: 1;\r\n\tc {\r\n\t\td: 2;\r\n\t}\r\n}\r\n';
    assert.deepEqual(guessIndentation(text, DEFAULTS), { tabSize: 4, insertSpaces: false });
  });

  it('keeps the settings when the text says nothing', () => {
    assert.deepEqual(guessIndentation('a{}\nb{}\n', { tabSize: 8, insertSpaces: false }), {
      tabSize: 8,
      insertSpaces: false
    });
  });

  it('does not take an alignment after a comma for an indentation', () => {
    const text = 'const a = 1,\n      b = 2;\nfunction f() {\n  return a;\n}\n';
    assert.equal(guessIndentation(text, DEFAULTS).tabSize, 2);
  });
});
