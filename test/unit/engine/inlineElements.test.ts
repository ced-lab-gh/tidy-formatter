// Elements js-beautify would break a line before, although the browser draws them
// inline: the pair must be printed glued, so the page formats and is accepted.
import assert from 'node:assert/strict';
import { dispatchFormat } from '../../../src/engine/dispatcher';
import { STANDARD_INLINE_ELEMENTS } from '../../../src/engine/jsbeautify';
import { guard } from '../../../src/safety/guard';
import { resolved } from '../../helpers/options';

const format = (code: string, engineOptions: Record<string, unknown> = {}): Promise<string> =>
  dispatchFormat({ languageId: 'html', code, options: resolved({ engineOptions }) });

const PAGES: ReadonlyArray<[string, string]> = [
  ['font', '<div><p><span>$</span><font color="red">99</font></p></div>'],
  ['nobr', '<div><p><span>a</span><nobr>b</nobr></p></div>'],
  ['slot', '<div><p><span>a</span><slot name="x"></slot></p></div>'],
  ['picture', '<div><p><img src="a"><picture><img src="b"></picture></p></div>'],
  ['tspan', '<div><p>x</p><svg><text><tspan>Total:</tspan><tspan>42</tspan></text></svg></div>'],
  ['textPath', '<div><p>x</p><svg><text><tspan>a</tspan><textPath href="#p">b</textPath></text></svg></div>'],
  ['blink', '<div><p><span>a</span><blink>b</blink></p></div>'],
  ['marquee', '<div><p><span>a</span><marquee>b</marquee></p></div>'],
  ['ruby', '<div><p><ruby>a<rp>(</rp><rt>b</rt><rp>)</rp></ruby></p></div>'],
  ['PascalCase', '<div><p><span>Save</span><Icon></Icon></p></div>'],
  ['PascalCase dotted', '<div><p><span>Save</span><Ui.Icon></Ui.Icon></p></div>']
];

describe('engine : inline elements of HTML', () => {
  for (const [name, code] of PAGES) {
    it(`keeps a glued pair glued and passes the guard (${name})`, async () => {
      const out = await format(code);
      assert.notEqual(out, code);
      assert.deepEqual(guard.check('html', code, out), { equivalent: true });
    });
  }

  it('does not turn a block element written with a capital into an inline one', async () => {
    const out = await format('<div><Div>a</Div><Table><tr><td>b</td></tr></Table></div>');
    assert.match(out, /\n\s*<Table>/);
    assert.match(out, /\n\s*<Div>/);
  });

  it('adds the tags of tidy.inline_elements to the built-in list', async () => {
    const code = '<div><p><span>a</span><clock>b</clock></p></div>';
    assert.equal(guard.check('html', code, await format(code)).equivalent, false);
    const out = await format(code, { inline_elements: ['clock'] });
    assert.ok(out.includes('</span><clock>'), out);
    assert.ok((await format('<div><em>a</em><em>b</em></div>', { inline_elements: ['clock'] })).includes('</em><em>'));
  });

  it("STANDARD_INLINE_ELEMENTS is js-beautify's own default list", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Options } = require('js-beautify/js/src/html/options');
    assert.deepEqual([...STANDARD_INLINE_ELEMENTS], new Options({}).inline);
  });
});
