// The lines a selection's indentation must not be added to.
import assert from 'node:assert/strict';
import { reindent } from '../../../src/pipeline/baseIndent';

describe('pipeline/baseIndent: comments of a stylesheet', () => {
  for (const lang of ['css', 'scss', 'less'] as const) {
    it(`sees the comment after a url holding // (${lang})`, () => {
      const printed = 'a {\n  b: url(http://a.b/c) /* u\nv */;\n}';
      assert.equal(reindent(lang, printed, '  '), 'a {\n    b: url(http://a.b/c) /* u\nv */;\n  }');
    });
  }

  it('reads // as text in plain CSS', () => {
    assert.equal(reindent('css', 'a: // /* u\nv */', '  '), 'a: // /* u\nv */');
  });

  it('reads // as a comment in JSON, which the printer accepts', () => {
    assert.equal(reindent('json', '// see /* here\n"a": "**/*.ts",\n"b": 1', '  '), '// see /* here\n  "a": "**/*.ts",\n  "b": 1');
  });

  it('reads // as a comment in SCSS', () => {
    assert.equal(reindent('scss', '// /*\na: 1 */', '  '), '// /*\n  a: 1 */');
  });
});
