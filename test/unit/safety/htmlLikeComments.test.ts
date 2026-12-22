// A classic script reads `<!--` and a leading `-->` as line comments (Annex B).
import assert from 'node:assert/strict';
import { guard } from '../../../src/safety/guard';
import type { LangId } from '../../../src/types';

const verdict = (input: string, output: string, lang: LangId = 'javascript') =>
  guard.check(lang, input, output);

describe('safety/guard: HTML-like comments', () => {
  it('refuses a comment that becomes operators', () => {
    assert.equal(verdict('a <!--b', 'a < !--b').equivalent, false);
    assert.equal(verdict('a < !--b', 'a <!--b').equivalent, false);
    assert.equal(verdict('x()\n<!-- y\n', 'x() <\n!--y\n').equivalent, false);
  });

  const accepted: Array<[string, string, string, LangId?]> = [
    ['n-->0', 'while (n-->0) f()', 'while (n-- > 0) f();'],
    ['in a string', 'const s="<!-- x -->"', 'const s = "<!-- x -->";'],
    ['in a module', 'import a from "x";\nf("<!--",a)', 'import a from "x";\nf("<!--", a);'],
    ['a kept comment', 'foo()\n<!-- hide\nbar( )', 'foo()\n<!-- hide\nbar()'],
    ['head of a script', '<script>\n<!-- hide\nf( )\n</script>', '<script>\n<!-- hide\nf()\n</script>', 'html']
  ];
  for (const [name, input, output, lang] of accepted) {
    it(`accepts ${name}`, () => {
      const result = verdict(input, output, lang);
      assert.equal(result.equivalent, true, result.reason);
    });
  }
});
