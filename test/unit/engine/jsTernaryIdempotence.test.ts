// js-beautify moves a leading `?` / `:` to the line end, and a second run could
// then join those lines: one format must already be that fixed point.
import assert from 'node:assert/strict';
import { dispatchFormat } from '../../../src/engine/dispatcher';
import { guard } from '../../../src/safety/guard';
import { resolved } from '../../helpers/options';

const format = (code: string): Promise<string> =>
  dispatchFormat({ languageId: 'javascript', code, options: resolved() });

describe('engine : a ternary written on three lines settles in one format', () => {
  for (const code of [
    'function f(m) {\n  return m\n    ? [1]\n    : [2]\n}',
    'x = m\n  ? a\n  : [2];'
  ]) {
    for (const source of [code, code.replace(/\n/g, '\r\n')]) {
      it(`is idempotent: ${JSON.stringify(source)}`, async () => {
        const once = await format(source);
        assert.equal(await format(once), once);
        assert.deepEqual(guard.check('javascript', source, once), { equivalent: true });
      });
    }
  }
});
