// A value written without a space after its colon (LESS variable, SCSS named
// argument) is the same value once the space is added. Each widening is bounded
// by pairs that must stay refused.
import assert from 'node:assert/strict';
import { dispatchFormat } from '../../../src/engine/dispatcher';
import { cssTreeEqual, guard } from '../../../src/safety/guard';
import type { LangId } from '../../../src/types';
import { resolved } from '../../helpers/options';

const FORMATS: ReadonlyArray<[LangId, string]> = [
  ['less', '@c:rgba(0,0,0,.5);'],
  ['less', '@w:calc(100% - 10px);'],
  ['less', '@l:1px solid red;'],
  ['less', '@a:@b * 2;'],
  ['less', '@g:~"x";'],
  ['less', '@h:darken(@c, 10%);'],
  ['less', '@l:1px solid red !important;'],
  ['scss', '@mixin foo($a,$b:10px){x:$a}'],
  ['scss', '.a{@include foo($a:1px,$b:2px);}'],
  ['scss', '@use "x" with ($a:1,$b:2);'],
  ['scss', '@forward "x" show a with ($a:1);'],
  ['scss', '@function f($x:1){@return $x*2}']
];

const REFUSED: ReadonlyArray<[LangId, string, string]> = [
  ['less', '@a:1px 2px;', '@a: 1px2px;'],
  ['less', '@a:1px 2px;', '@a: 1px 3px;'],
  ['less', '@l:1px solid red;', '@l 1px solid red;'],
  ['less', '@c:red;', '@c red;'],
  ['less', '@w:calc(1px);', '@w: calc (1px);'],
  ['less', '@g:~"x";', '@g: "x";'],
  ['less', '@g:~"x  y";', '@g: ~"x y";'],
  ['less', '@l:1px solid red !important;', '@l: 1px solid red;'],
  ['less', '@a:@b * 2;', '@a: @b*2;'],
  ['scss', '@include foo($a:1px);', '@include foo($a: 2px);'],
  ['scss', '@include foo($a:1px);', '@include foo($b: 1px);'],
  ['scss', '@include foo($m:(k:1));', '@include foo($m: (k: 1));'],
  ['scss', '@include foo("$a:1");', '@include foo("$a: 1");'],
  ['scss', '@include foo(a$b:1);', '@include foo(a$b: 1);'],
  ['scss', '@if $a:1 {x:y}', '@if $a: 1 {x:y}'],
  ['scss', '@include foo($a:1px 2px);', '@include foo($a: 1px2px);']
];

describe('guard : compact LESS variables and SCSS named arguments', () => {
  for (const [lang, code] of FORMATS) {
    it(`formats ${lang} ${code}`, async () => {
      const out = await dispatchFormat({ languageId: lang, code, options: resolved() });
      assert.notEqual(out, code);
      assert.deepEqual(guard.check(lang, code, out), { equivalent: true });
    });
  }

  for (const [lang, input, output] of REFUSED) {
    it(`still refuses ${input} written as ${output}`, () => {
      assert.equal(cssTreeEqual(lang, input, output).equivalent, false);
    });
  }
});
