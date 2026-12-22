// OPTIONS-8: eight layout options the engines already had, proved end to end.
//
//   CSS / SCSS / LESS / Vue <style>  tidy.css.brace_style            (js-beautify brace_style)
//   JavaScript (js-beautify)         tidy.unindent_chained_methods   (needs break_chained_methods)
//   HTML / Vue <template>            tidy.wrap_attributes_min_attrs  (force wrap modes only)
//   HTML                             tidy.indent_head_inner_html,
//                                    tidy.indent_body_inner_html     (need indent_inner_html)
//   HTML / Vue <template>            tidy.extra_liners               (replaces head,body,/html)
//   TSX / JSX / TS (Prettier)        tidy.prettier.experimentalTernaries,
//                                    tidy.prettier.experimentalOperatorPosition
//
// What is pinned here, and why each block exists:
//   1. DEFAULTS ARE TODAY'S BEHAVIOUR. All eight written out at their defaults print
//      byte for byte what an unset bag prints, on the whole general corpus.
//   2. EACH OPTION DOES SOMETHING where it applies, and the CONTROLS it must leave
//      alone stay alone (a dependent option does nothing without its parent).
//   3. NO NEW GUARD REJECTION. Every non-default variant passes the equivalence guard
//      on its fixtures and formats to a fixed point. Nothing in src/safety/ changed:
//      these options only move whitespace and line breaks, which the guard ignores.
import assert from 'node:assert/strict';
import { dispatchFormat } from '../../../src/engine/dispatcher';
import type { LangId } from '../../../src/types';
import { guardCheckNoFastPath } from '../../helpers/guardCheck';
import { corpus } from '../../fixtures/corpus';

type EngineOptions = Record<string, unknown>;

/** Format through the real dispatcher (engine choice, JSX re-routing included). */
function run(lang: LangId, code: string, engineOptions: EngineOptions): Promise<string> {
  return dispatchFormat({
    languageId: lang,
    code,
    options: { tabSize: 2, insertSpaces: true, engineOptions, sources: {} }
  });
}

/** One input, the language it is printed as, and whether the option must change it. */
interface Fixture {
  readonly id: string;
  readonly lang: LangId;
  readonly input: string;
  readonly changes: boolean;
}

interface Variant {
  readonly name: string;
  /** The parent setting both sides need; the option under test is switched on top. */
  readonly base: EngineOptions;
  readonly defaults: EngineOptions;
  readonly nonDefault: EngineOptions;
  readonly fixtures: readonly Fixture[];
}

const VARIANTS: readonly Variant[] = [
  {
    name: 'tidy.css.brace_style',
    base: {},
    defaults: { css_brace_style: 'collapse' },
    nonDefault: { css_brace_style: 'expand' },
    fixtures: [
      { id: 'css rule', lang: 'css', input: '.a{color:red}\n', changes: true },
      { id: 'scss nested rule', lang: 'scss', input: '.a{.b{color:red}}\n', changes: true },
      { id: 'less rule', lang: 'less', input: '.a{color:red}\n', changes: true },
      { id: 'css @import (no block)', lang: 'css', input: '@import url(x.css);\n', changes: false }
    ]
  },
  {
    name: 'tidy.wrap_attributes_min_attrs',
    base: { wrap_attributes: 'force' },
    defaults: { wrap_attributes_min_attrs: 2 },
    nonDefault: { wrap_attributes_min_attrs: 3 },
    fixtures: [
      {
        id: 'two attributes under force',
        lang: 'html',
        input: '<div><a href="x" class="y">t</a></div>\n',
        changes: true
      },
      {
        id: 'single attribute under force',
        lang: 'html',
        input: '<div><a href="x">t</a></div>\n',
        changes: false
      }
    ]
  },
  {
    name: 'tidy.indent_head_inner_html',
    base: { indent_inner_html: true },
    defaults: { indent_head_inner_html: true },
    nonDefault: { indent_head_inner_html: false },
    fixtures: [
      {
        id: 'head with a title',
        lang: 'html',
        input: '<html>\n<head>\n<title>t</title>\n</head>\n<body>\n<p>x</p>\n</body>\n</html>\n',
        changes: true
      },
      {
        id: 'no html wrapper, nothing to indent',
        lang: 'html',
        input: '<p>x</p>\n',
        changes: false
      }
    ]
  },
  {
    name: 'tidy.indent_body_inner_html',
    base: { indent_inner_html: true },
    defaults: { indent_body_inner_html: true },
    nonDefault: { indent_body_inner_html: false },
    fixtures: [
      {
        id: 'body with a paragraph',
        lang: 'html',
        input: '<html>\n<head>\n<title>t</title>\n</head>\n<body>\n<p>x</p>\n</body>\n</html>\n',
        changes: true
      },
      {
        id: 'no html wrapper, nothing to indent',
        lang: 'html',
        input: '<p>x</p>\n',
        changes: false
      }
    ]
  },
  {
    name: 'tidy.unindent_chained_methods',
    base: { break_chained_methods: true },
    defaults: { unindent_chained_methods: false },
    nonDefault: { unindent_chained_methods: true },
    fixtures: [
      {
        id: 'a broken method chain',
        lang: 'javascript',
        input: 'const x = foo.bar().baz().qux();\n',
        changes: true
      },
      {
        id: 'no chain at all',
        lang: 'javascript',
        input: 'const x = foo(1, 2);\n',
        changes: false
      }
    ]
  },
  {
    name: 'tidy.extra_liners',
    base: {},
    defaults: { extra_liners: ['head', 'body', '/html'] },
    nonDefault: { extra_liners: [] },
    fixtures: [
      {
        id: 'html document',
        lang: 'html',
        input: '<html><head></head><body><p>a</p></body></html>\n',
        changes: true
      },
      {
        id: 'fragment with no listed tag',
        lang: 'html',
        input: '<p>a</p>\n',
        changes: false
      }
    ]
  },
  {
    name: 'tidy.prettier.experimentalTernaries',
    base: {},
    defaults: { prettier: { experimentalTernaries: false } },
    nonDefault: { prettier: { experimentalTernaries: true } },
    fixtures: [
      {
        id: 'long ternary',
        lang: 'typescript',
        input:
          'const label = isActiveUserWithAVeryLongName ? someLongFunctionName(argumentOne) : otherwiseThisOtherLongValue;\n',
        changes: true
      },
      { id: 'short ternary', lang: 'typescript', input: 'const a = b ? c : d;\n', changes: false }
    ]
  },
  {
    name: 'tidy.prettier.experimentalOperatorPosition',
    base: {},
    defaults: { prettier: { experimentalOperatorPosition: 'end' } },
    nonDefault: { prettier: { experimentalOperatorPosition: 'start' } },
    fixtures: [
      {
        id: 'long binary chain',
        lang: 'typescript',
        input:
          'const total = firstAmountValueHere + secondAmountValueHere * thirdAmountValueHere - fourthAmountValueHere + fifth;\n',
        changes: true
      },
      { id: 'short sum', lang: 'typescript', input: 'const a = b + c;\n', changes: false }
    ]
  }
];

/** All eight at their defaults, written out: the bag a "nothing configured" user gets. */
const ALL_DEFAULTS: EngineOptions = {
  css_brace_style: 'collapse',
  wrap_attributes_min_attrs: 2,
  indent_head_inner_html: true,
  indent_body_inner_html: true,
  unindent_chained_methods: false,
  extra_liners: ['head', 'body', '/html'],
  prettier: { experimentalTernaries: false, experimentalOperatorPosition: 'end' }
};

describe('engine : OPTIONS-8 defaults are today\'s behaviour', () => {
  it('all eight at their defaults print byte for byte what an unset bag prints, on the whole corpus', async () => {
    let compared = 0;
    for (const snippet of corpus) {
      const unset = await run(snippet.lang, snippet.code, {});
      const explicit = await run(snippet.lang, snippet.code, ALL_DEFAULTS);
      assert.equal(explicit, unset, `${snippet.id} (${snippet.lang}) moved at the defaults`);
      compared += 1;
    }
    assert.equal(compared, corpus.length);
    assert.ok(compared >= 70, 'the corpus is the general one, not a token sample');
  });

  for (const variant of VARIANTS) {
    it(`${variant.name}: its default, written out, changes no fixture`, async () => {
      for (const fixture of variant.fixtures) {
        assert.equal(
          await run(fixture.lang, fixture.input, { ...variant.base, ...variant.defaults }),
          await run(fixture.lang, fixture.input, variant.base),
          `${fixture.id} moved at the default`
        );
      }
    });
  }
});

describe('engine : each OPTIONS-8 option changes the output where it applies', () => {
  for (const variant of VARIANTS) {
    describe(variant.name, () => {
      for (const fixture of variant.fixtures) {
        it(`${fixture.id}: changes ${fixture.changes}`, async () => {
          const before = await run(fixture.lang, fixture.input, { ...variant.base, ...variant.defaults });
          const after = await run(fixture.lang, fixture.input, { ...variant.base, ...variant.nonDefault });
          assert.equal(
            after !== before,
            fixture.changes,
            fixture.changes
              ? `${fixture.id} should change under ${variant.name}`
              : `${fixture.id} is a control and must not change under ${variant.name}`
          );
        });
      }

      it('every fixture passes the guard and formats to a fixed point with the option set', async () => {
        for (const fixture of variant.fixtures) {
          const bag = { ...variant.base, ...variant.nonDefault };
          const out = await run(fixture.lang, fixture.input, bag);
          const verdict = guardCheckNoFastPath(fixture.lang, fixture.input, out);
          assert.equal(verdict.equivalent, true, `${fixture.id}: ${verdict.reason ?? ''}`);
          assert.equal(
            await run(fixture.lang, out, bag),
            out,
            `${fixture.id} is not idempotent`
          );
        }
      });
    });
  }
});

describe('engine : OPTIONS-8 concrete output', () => {
  it('css brace_style expand puts the opening brace on its own line; collapse keeps it on the selector line', async () => {
    const expand = await run('css', '.a{color:red}\n', { css_brace_style: 'expand' });
    assert.match(expand, /^\.a\n\{/m);
    const collapse = await run('css', '.a{color:red}\n', { css_brace_style: 'collapse' });
    assert.doesNotMatch(collapse, /^\{/m);
  });

  it('css brace_style does not leak into JavaScript (its own key, not tidy.brace_style)', async () => {
    const js = 'function f(){return 1}\n';
    assert.equal(
      await run('javascript', js, { css_brace_style: 'expand' }),
      await run('javascript', js, {})
    );
  });

  it('unindent_chained_methods without break_chained_methods does nothing', async () => {
    const chain = 'const x = foo.bar().baz().qux();\n';
    assert.equal(
      await run('javascript', chain, { unindent_chained_methods: true }),
      await run('javascript', chain, {})
    );
  });

  it('wrap_attributes_min_attrs only counts for the force wrap modes', async () => {
    const doc = '<div><a href="x" class="y">t</a></div>\n';
    assert.equal(
      await run('html', doc, { wrap_attributes: 'auto', wrap_attributes_min_attrs: 3 }),
      await run('html', doc, { wrap_attributes: 'auto', wrap_attributes_min_attrs: 2 })
    );
  });

  it('extra_liners [] forces no blank line; the default keeps the listed tags spaced', async () => {
    const doc = '<html><head></head><body><p>a</p></body></html>\n';
    const none = await run('html', doc, { extra_liners: [] });
    assert.doesNotMatch(none, /\n\n/);
    const dflt = await run('html', doc, {});
    assert.match(dflt, /\n\n/);
  });

  it('an invalid extra_liners entry is dropped, not passed to the engine', async () => {
    const doc = '<html><head></head><body><p>a</p></body></html>\n';
    assert.equal(
      await run('html', doc, { extra_liners: ['a(', '((', 'x+'] }),
      await run('html', doc, { extra_liners: [] })
    );
  });
});
