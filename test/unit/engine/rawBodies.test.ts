// A script or style body the guard can only compare byte for byte is masked, so
// the rest of the page still formats.
import assert from 'node:assert/strict';
import { dispatchFormat } from '../../../src/engine/dispatcher';
import { buildMaskPlan } from '../../../src/engine/maskPlan';
import { findVerbatimBodySpans } from '../../../src/engine/rawBodies';
import { guard } from '../../../src/safety/guard';
import { resolved } from '../../helpers/options';

async function formatMasked(code: string): Promise<string> {
  const plan = buildMaskPlan('html', code, 'document');
  const out = await dispatchFormat({
    languageId: 'html',
    code: plan.mask ? plan.mask.engineInput : code,
    options: resolved()
  });
  if (!plan.mask) {
    return out;
  }
  const restored = plan.mask.restore(out);
  assert.ok(restored.ok);
  return restored.text;
}

const bodies = (html: string): string[] =>
  findVerbatimBodySpans(html).map((span) => html.slice(span.start, span.end));

const KEPT: ReadonlyArray<[string, string, string]> = [
  ['text/template', '<script type="text/template">', '\n<li>\n      <b>x</b>\n</li>\n'],
  ['x-template', '<script type="text/x-template" id="t">', '\n  <div>\n<p>x</p>\n  </div>\n'],
  ['handlebars', "<script type='text/x-handlebars-template'>", '\n{{#if a}}\n <b>{{b}}</b>\n{{/if}}\n'],
  ['island in a script', '<script>', '\nvar a = {{ x }};\nif(a){b()}\n'],
  ['island statement in a script', '<script>', '\n{% if a %}\nvar b=1;\n{% endif %}\n'],
  ['island in a style', '<style>', '\n.a { color: {{ c }}; }\n'],
  ['island in a JSON script', '<script type="application/json">', '{"a": {{ x }}}'],
  ['old script hidden in a comment', '<script>', '\n<!--\nfunction f(){return 1}\n//-->\n'],
  ['old style hidden in a comment', '<style>', '\n<!--\n.a{color:red}\n-->\n']
];

const LEFT: readonly string[] = [
  '<script>var a = "{{ x }}";</script>',
  "<script>var a = 'it\\'s {{ x }}';</script>",
  '<script>// {{ x }}\nvar a;</script>',
  '<style>.a{content:"{{ c }}"}</style>',
  '<script type="application/ld+json">{"a":1}</script>',
  '<script type="module">import a from "a";</script>',
  '<!-- <script type="text/template"><b></b></script> -->',
  '<textarea><script type="text/template"><b></b></script></textarea>',
  '<div data-a="<script type=text/template>x</script>"></div>'
];

describe('engine : script and style bodies kept verbatim', () => {
  for (const [name, open, body] of KEPT) {
    it(`formats the page around the body (${name})`, async () => {
      const close = `</${open.startsWith('<style') ? 'style' : 'script'}>`;
      const code = `<div><p>a</p>\n${open}${body}${close}\n</div>`;
      assert.deepEqual(bodies(code), [body]);
      const out = await formatMasked(code);
      assert.ok(out.includes(`${open}${body}${close}`), out);
      assert.ok(out.includes('\n  <p>a</p>'), out);
      assert.deepEqual(guard.check('html', code, out), { equivalent: true });
      assert.equal(await formatMasked(out), out);
    });
  }

  for (const code of LEFT) {
    it(`leaves to the printer: ${code}`, () => {
      assert.deepEqual(bodies(code), []);
    });
  }

  it('keeps the islands of a body an ignore region only partly covers', () => {
    const code = [
      '<script type="text/template">',
      '{{  a  }}',
      '<!-- tidy-ignore-start -->',
      '</script>',
      '<!-- tidy-ignore-end -->'
    ].join('\n');
    const plan = buildMaskPlan('html', code, 'document');
    assert.ok(plan.mask);
    assert.ok(!plan.mask.engineInput.includes('{{  a  }}'));
  });

  it('counts the islands of the page, not the bodies', () => {
    const template = '<script type="text/template"><b>x</b></script>';
    assert.equal(buildMaskPlan('html', template, 'document').templateIslandCount, 0);
    const island = '<p>{{ a }}</p><script>var a = {{ x }};</script>';
    assert.equal(buildMaskPlan('html', island, 'document').templateIslandCount, 2);
  });
});
