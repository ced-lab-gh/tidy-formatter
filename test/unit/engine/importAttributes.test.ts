// js-beautify breaks `from "x" with { type: "json" }` over four lines.
import assert from 'node:assert/strict';
import { dispatchFormat } from '../../../src/engine/dispatcher';
import { guard } from '../../../src/safety/guard';
import { resolved } from '../../helpers/options';

const format = (code: string): Promise<string> =>
  dispatchFormat({ languageId: 'javascript', code, options: resolved() });

const CASES: ReadonlyArray<[string, string]> = [
  ['import data from "./x.json" with { type: "json" };', 'import data from "./x.json" with { type: "json" };'],
  ['import "./x.css" with {type:"css"};', 'import "./x.css" with { type: "css" };'],
  ['import d from "x" assert { type: "json" };', 'import d from "x" assert { type: "json" };'],
  ['export * as n from "x" with {type:"json"};', 'export * as n from "x" with { type: "json" };'],
  [
    'import d from "x" with { type: "json", "resolution-mode": "import" };',
    'import d from "x" with { type: "json", "resolution-mode": "import" };'
  ]
];

describe('engine : import attributes stay on the line of their module', () => {
  for (const [code, expected] of CASES) {
    it(code, async () => {
      const out = await format(code);
      assert.equal(out, expected);
      assert.equal(await format(out), out);
      assert.deepEqual(guard.check('javascript', code, out), { equivalent: true });
    });
  }

  it('does not join inside a template that already holds the two lines', async () => {
    const code = 'const s = `import a from "x"\nwith { type: "json" }`;';
    const out = await format(code);
    assert.equal(out, code);
    assert.deepEqual(guard.check('javascript', code, `${out}\n`), { equivalent: true });
  });

  it('still joins another import of the same file', async () => {
    const code = 'const s = `import a from "x"\nwith { type: "json" }`;\nimport b from "y" with { type: "json" };';
    const out = await format(code);
    assert.equal(out, code);
    assert.deepEqual(guard.check('javascript', code, out), { equivalent: true });
  });

  it('leaves a `with` statement alone', async () => {
    assert.match(await format('a = from\nwith(b){c()}'), /\nwith\s?\(b\) \{/);
  });
});
