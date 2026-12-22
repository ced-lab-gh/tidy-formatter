// A declaration file writes `export const a: string;`, which Babel only reads in
// its dts mode. That mode is used for BOTH sides or for neither.
import assert from 'node:assert/strict';
import { dispatchFormat } from '../../../src/engine/dispatcher';
import { astEqualJs, guard } from '../../../src/safety/guard';
import { resolved } from '../../helpers/options';

const DECLARATIONS = "export const a:string;\nexport declare function f(x:number):void;\nconst b:number;";

const REFUSED: ReadonlyArray<[string, string]> = [
  ['export const a: string;', 'export const a: number;'],
  ['export const a: string;', 'export const a: string = "";'],
  ['export const a: string = "";', 'export const a: string;'],
  ['export const a: string;', 'export let a: string;'],
  ['export const a: string;', 'export const b: string;'],
  ['const a: string;\n// keep\n', 'const a: string;\n'],
  ['const a: string;', 'const a: string; }']
];

describe('guard : ambient declarations without an initializer', () => {
  it('accepts the real format of a declaration file', async () => {
    const out = await dispatchFormat({ languageId: 'typescript', code: DECLARATIONS, options: resolved() });
    assert.notEqual(out, DECLARATIONS);
    assert.deepEqual(guard.check('typescript', DECLARATIONS, out), { equivalent: true });
  });

  for (const [input, output] of REFUSED) {
    it(`refuses ${JSON.stringify(input)} written as ${JSON.stringify(output)}`, () => {
      assert.equal(astEqualJs(input, output, 'typescript').equivalent, false);
    });
  }

  it('keeps refusing it outside TypeScript', () => {
    assert.equal(astEqualJs('const a;', 'const a;', 'javascript').equivalent, false);
  });
});
