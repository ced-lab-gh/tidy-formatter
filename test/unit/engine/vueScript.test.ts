// v1.1: <script> / <script setup> of a .vue file go through the JS / TS engines,
// each block verified by astEqualJs, plus tidy-ignore regions per block.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dispatchFormat } from '../../../src/engine/dispatcher';
import { buildMaskPlan, UNHONOURED_IGNORE_VUE_REGIONS } from '../../../src/engine/maskPlan';
import { mapPrettierConfig, readPrettierrcLayer } from '../../../src/config/prettierrc';
import { resolveOptions } from '../../../src/config/resolver';
import { scanMarkers } from '../../../src/ignore/markers';
import { guard, vueSfcEqual } from '../../../src/safety/guard';
import { scriptLangFor, splitVueSfc } from '../../../src/vue/sfcBlocks';
import type { ResolvedOptions } from '../../../src/types';

const OPTS: ResolvedOptions = { tabSize: 2, insertSpaces: true, engineOptions: {}, sources: {} };

async function format(code: string, options: ResolvedOptions = OPTS): Promise<string> {
  return dispatchFormat({ languageId: 'vue', code, options });
}

/** Format, require the guard to accept and the second pass to be a fixed point. */
async function formatProven(code: string, options: ResolvedOptions = OPTS): Promise<string> {
  const output = await format(code, options);
  const verdict = guard.check('vue', code, output);
  assert.equal(verdict.equivalent, true, verdict.reason);
  assert.equal(await format(output, options), output, 'second pass must be a fixed point');
  return output;
}

const sfc = (...lines: string[]): string => lines.join('\n') + '\n';

describe('vue script: formatted by the JS / TS engines', () => {
  it('formats a plain js script in column 0', async () => {
    const out = await formatProven(
      sfc('<script>', '  export default {data(){return {a:1}}}', '</script>')
    );
    assert.equal(
      out,
      sfc(
        '<script>',
        'export default {',
        '  data() {',
        '    return {',
        '      a: 1',
        '    }',
        '  }',
        '}',
        '</script>'
      )
    );
  });

  it('formats lang="ts" and <script setup> separately, attributes untouched', async () => {
    const out = await formatProven(
      sfc(
        '<script lang="ts">',
        "export default {name:'x'}",
        '</script>',
        '<script setup lang="ts" generic="T extends string,  U">',
        'const a:number=1',
        '</script>'
      )
    );
    assert.ok(out.includes('<script setup lang="ts" generic="T extends string,  U">\nconst a: number = 1;\n</script>'));
    assert.ok(out.includes('<script lang="ts">\nexport default { name: "x" };\n</script>'));
  });

  it('formats lang="tsx" and lang="jsx" without breaking the tags', async () => {
    for (const lang of ['tsx', 'jsx']) {
      const out = await formatProven(
        sfc(`<script lang="${lang}">`, 'const a=()=><div class="x">hi</div>', '</script>')
      );
      assert.ok(out.includes('const a = () => <div class="x">hi</div>;'), out);
    }
  });

  it('keeps a multiline template literal byte for byte', async () => {
    const literal = '`first\n      indented   \n  last`';
    for (const lang of ['', ' lang="ts"']) {
      const out = await formatProven(sfc(`<script${lang}>`, `    const a   =  ${literal};`, '</script>'));
      assert.ok(out.includes(literal), out);
    }
  });

  it('keeps CRLF line endings', async () => {
    for (const lang of ['', ' lang="ts"']) {
      const input = `<script${lang}>\r\nfunction f(){g()}\r\n</script>\r\n`;
      const out = await formatProven(input);
      assert.notEqual(out, input);
      assert.equal(out.replace(/\r\n/g, '').includes('\n'), false, out);
    }
  });

  it('leaves src, empty and unknown-language scripts verbatim, formats the rest', async () => {
    for (const tag of [
      '<script src="./a.ts" lang="ts">',
      '<script lang="coffee">',
      '<script lang="TS">',
      '<script LANG="ts">',
      '<script lang="">'
    ]) {
      const block = `${tag}\nconst  a=1\n</script>`;
      const out = await formatProven(sfc(block, '<style>', '.a{color:red}', '</style>'));
      assert.ok(out.includes(block), tag);
      assert.ok(out.includes('color: red'), tag);
    }
    const empty = '<script setup>\n\n</script>';
    assert.ok((await formatProven(sfc(empty, '<style>', '.a{x:1}', '</style>'))).includes(empty));
  });

  it('a script that does not parse stays verbatim and the other blocks format', async () => {
    for (const lang of ['', ' lang="ts"']) {
      const block = `<script${lang}>\nconst = ;{{\n</script>`;
      const out = await formatProven(sfc(block, '<style>', '.a{color:red}', '</style>'));
      assert.ok(out.includes(block));
      assert.ok(out.includes('color: red'));
    }
  });

  it('never produces a </script inside a script block', async () => {
    const out = await formatProven(sfc('<script>', "const a   =  '<\\/script>';", '</script>'));
    assert.ok(out.includes("'<\\/script>'"), out);
  });

  it('applies the resolved prettier options to ts, tsx and jsx scripts', async () => {
    const options: ResolvedOptions = {
      ...OPTS,
      engineOptions: { prettier: { semi: false, singleQuote: true } }
    };
    for (const lang of ['ts', 'tsx', 'jsx']) {
      const out = await formatProven(sfc(`<script lang="${lang}">`, 'const a="x";', '</script>'), options);
      assert.ok(out.includes("const a = 'x'\n"), out);
    }
  });

  it('applies the js-beautify options to a js script', async () => {
    const out = await formatProven(sfc('<script>', 'function f(){g()}', '</script>'), {
      ...OPTS,
      engineOptions: { brace_style: 'expand' }
    });
    assert.ok(out.includes('function f()\n{'), out);
  });
});

describe('vue script: tidy.vue.formatScript false is the 1.0.0 output', () => {
  const rows = JSON.parse(
    readFileSync(join(__dirname, '../../fixtures/vueBaseline100.json'), 'utf8')
  ) as Array<{ input: string; output: string }>;

  it('matches the outputs captured before this change, byte for byte', async () => {
    assert.ok(rows.length >= 10);
    for (const row of rows) {
      const options = { ...OPTS, engineOptions: { vueFormatScript: false } };
      assert.equal(await format(row.input, options), row.output);
    }
  });

  it('keeps prettier width keys away from the template and style blocks', async () => {
    const input = sfc('<style>', '.aaaaaaaaaaaaaaaaaaaa,.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb{color:red}', '</style>');
    const plain = await format(input);
    const narrow = await format(input, { ...OPTS, engineOptions: { prettier: { printWidth: 20 } } });
    assert.equal(narrow, plain);
  });
});

describe('vue script: guard', () => {
  const before = sfc('<script lang="ts">', 'const a = "x"; // why', 'f(a)', '</script>');
  const refused = (from: string, to: string, why: string): void => {
    assert.equal(vueSfcEqual(before, before.replace(from, to)).equivalent, false, why);
  };

  it('accepts a reflow with the same AST and comments', () => {
    const after = before.replace('const a = "x"; // why', "  const a = 'x' // why");
    assert.equal(vueSfcEqual(before, after).equivalent, true);
  });

  it('still refuses every change of meaning, comment or boundary', () => {
    refused('"x"', '"y"', 'string value');
    refused(' // why', '', 'comment dropped');
    refused('f(a)', 'f(a, a)', 'argument added');
    refused('f(a)', 'f(a)\nlet b', 'statement added');
    refused('f(a)', 'f(a', 'output does not parse');
    refused('f(a)', 'f(a) // </SCRIPT ', 'end tag in the body');
    refused('<script lang="ts">', '<script lang="js">', 'attribute');
  });

  it('refuses a </script the formatter would write, even with an equal AST', () => {
    const input = sfc('<script>', "const a = '<\\/script>';", '</script>');
    const output = input.replace('<\\/script>', '</script>');
    assert.equal(vueSfcEqual(input, output).equivalent, false);
  });

  it('still requires verbatim bytes for src, unknown language and custom blocks', () => {
    for (const block of [
      '<script src="a.js">\na( )\n</script>',
      '<script lang="coffee">\na( )\n</script>',
      '<docs>\na( )\n</docs>'
    ]) {
      const input = sfc(block);
      assert.equal(vueSfcEqual(input, input.replace('a( )', 'a()')).equivalent, false, block);
    }
  });

  it('refuses a detached JSX opening bracket in a tsx script', () => {
    const input = sfc('<script lang="tsx">', 'const a = <App x={1} />;', '</script>');
    assert.equal(vueSfcEqual(input, input.replace('<App', '< App')).equivalent, false);
  });
});

describe('vue script: language reading', () => {
  it('maps the lang attribute as written, and nothing else', () => {
    const read = (tag: string) => {
      const block = splitVueSfc(`${tag}\nx\n</script>\n`)!.blocks[0];
      return scriptLangFor(block);
    };
    assert.equal(read('<script>'), 'javascript');
    assert.equal(read('<script setup lang="js">'), 'javascript');
    assert.equal(read('<script lang="ts">'), 'typescript');
    assert.equal(read('<script lang="jsx">'), 'javascriptreact');
    assert.equal(read('<script lang="tsx">'), 'typescriptreact');
    assert.equal(read('<script lang="__proto__">'), undefined);
    assert.equal(read('<script lang=" ts ">'), undefined);
  });
});

describe('vue blocks: tidy-ignore regions', () => {
  const notice = (code: string): string | undefined =>
    buildMaskPlan('vue', code, 'document', {
      markerScan: scanMarkers(code, 'vue'),
      inputOffset: 0,
      documentText: code
    }).unhonouredIgnore;

  const cases: Array<[string, string, string, string, string]> = [
    ['template', '<template>', '<!-- tidy-ignore-start -->\n<p   >a</p>\n<!-- tidy-ignore-end -->', '<b   >x</b>', '</template>'],
    ['style', '<style>', '/* tidy-ignore-start */\n.a{x:1}\n/* tidy-ignore-end */', '.b{y:2}', '</style>'],
    ['js script', '<script>', '// tidy-ignore-start\nconst  a=1\n// tidy-ignore-end', 'const  b=2', '</script>'],
    ['ts script', '<script setup lang="ts">', '// tidy-ignore-start\nconst  a:number=1\n// tidy-ignore-end', 'const  b=2', '</script>']
  ];

  for (const [name, open, region, rest, close] of cases) {
    it(`${name}: keeps the region verbatim, formats around it, says nothing`, async () => {
      const input = sfc(open, region, rest, close);
      const out = await formatProven(input);
      assert.ok(out.includes(region), out);
      assert.equal(out.includes(rest), false, out);
      assert.equal(notice(input), undefined);
    });
  }

  it('a region around whole blocks keeps them verbatim', async () => {
    const block = '<style>\n.a{x:1}\n</style>';
    const input = sfc('<!-- tidy-ignore-start -->', block, '<!-- tidy-ignore-end -->', '<template>', '<p   >a</p>', '</template>');
    const out = await formatProven(input);
    assert.ok(out.includes(block), out);
    assert.ok(out.includes('<p>a</p>'), out);
    assert.equal(notice(input), undefined);
  });

  it('a node marker above a block keeps that block', async () => {
    const block = '<style>\n.a{x:1}\n</style>';
    // At the head of the file the same comment ignores the whole file.
    const input = sfc('<template>', '<p   >a</p>', '</template>', '<!-- tidy-ignore -->', block);
    const out = await formatProven(input);
    assert.ok(out.includes(block) && out.includes('<p>a</p>'), out);
    assert.equal(notice(input), undefined);
  });

  it('in a ts script, prettier-ignore is left to Prettier and tidy-ignore keeps the block', async () => {
    const native = sfc('<script lang="ts">', 'const  a=1', '// prettier-ignore', 'const m = [', '  1,0 ];', '</script>');
    const out = await formatProven(native);
    assert.ok(out.includes('const a = 1;') && out.includes('const m = [\n  1,0 ];'), out);
    const tidy = sfc('<script lang="ts">', 'const  a=1', '// tidy-ignore', 'const  b=2', '</script>');
    assert.equal(await format(tidy), tidy);
  });

  it('says nothing when everything marked is kept', async () => {
    const style = '<style>\n.a{x:1}\n</style>';
    const input = sfc('<template>', '<!-- tidy-ignore-start -->', '<p   >a</p>', '</template>', style, '<!-- tidy-ignore-end -->');
    const out = await formatProven(input);
    assert.ok(out.includes('<p   >a</p>') && out.includes(style), out);
    assert.equal(notice(input), undefined);
  });

  it('reports a region that crosses a block boundary', () => {
    assert.equal(
      notice(sfc('<template>', '<!-- tidy-ignore-start -->', '<p>a</p>', '</template>', '<style>', '.a{}', '/* tidy-ignore-end */', '</style>')),
      UNHONOURED_IGNORE_VUE_REGIONS
    );
    assert.equal(
      notice(sfc('<style>', '/* tidy-ignore-start */', '.a{}', '</style>', '<style>', '.b{}', '/* tidy-ignore-end */', '</style>')),
      UNHONOURED_IGNORE_VUE_REGIONS
    );
    assert.equal(
      notice(sfc('<!-- tidy-ignore-start -->', '<template>', '<p>a</p>', '<!-- tidy-ignore-end -->', '<p>b</p>', '</template>')),
      UNHONOURED_IGNORE_VUE_REGIONS
    );
  });
});

describe('vue script: .prettierrc', () => {
  it('reads stylistic keys for a .vue file and keeps tabWidth off its shared fields', () => {
    const warnings: Array<{ message: string }> = [];
    const values = mapPrettierConfig({ semi: false, tabWidth: 8 }, 'vue', '.prettierrc', warnings);
    assert.deepEqual(values, { 'prettier.semi': false });
    assert.ok(warnings[0].message.includes('.vue'), warnings[0]?.message);
    const layer = readPrettierrcLayer(join(__dirname, 'x.vue'), 'vue', __dirname);
    assert.equal(layer.layer, undefined);
    const resolved = resolveOptions({ languageId: 'vue', layers: [{ source: 's', values }] });
    assert.deepEqual(resolved.engineOptions.prettier, { semi: false });
  });
});
