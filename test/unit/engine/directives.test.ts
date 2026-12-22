// B3: line directives keep governing the same code, or the guard refuses.
import assert from 'node:assert/strict';
import { dispatchFormat } from '../../../src/engine/dispatcher';
import { directiveSignature, guard, lineDirectives } from '../../../src/safety/guard';
import type { LangId, ResolvedOptions } from '../../../src/types';

const OPTS: ResolvedOptions = { tabSize: 2, insertSpaces: true, engineOptions: {}, sources: {} };
const LONG = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

const format = (languageId: LangId, code: string): Promise<string> =>
  dispatchFormat({ languageId, code, options: OPTS });

const sig = (code: string, lang: LangId = 'typescript'): string =>
  directiveSignature(lineDirectives(code, lang)!);

/** Format: the directives still govern the same tokens, and it is a fixed point. */
async function preserved(lang: LangId, code: string): Promise<string> {
  const out = await format(lang, code);
  assert.equal(sig(out, lang), sig(code, lang), out);
  const verdict = guard.check(lang, code, out);
  assert.equal(verdict.equivalent, true, verdict.reason);
  assert.equal(await format(lang, out), out, 'second pass must be a fixed point');
  return out;
}

describe('engine/directives: the governed line stays whole (Prettier)', () => {
  const cases: Array<[string, LangId, string]> = [
    ['statement', 'typescript', `// @ts-expect-error\nfoo(${LONG}, ${LONG}, ${LONG});\n`],
    ['import', 'typescript', `// @ts-ignore\nimport {${LONG}, b${LONG}, c} from "x";\n`],
    ['property', 'typescript', `const o = {\n  // @ts-ignore\n  k: f(${LONG}, ${LONG}, ${LONG}),\n};\n`],
    ['class member', 'typescript', `class K {\n  // eslint-disable-next-line\n  m(${LONG}: any, ${LONG}b: any) {}\n}\n`],
    ['JSX attribute', 'typescriptreact', `const a = (\n  <Foo\n    // @ts-expect-error\n    bar={f(${LONG}, ${LONG}, ${LONG})}\n  />\n);\n`],
    ['JSX child', 'typescriptreact', `const a = (\n  <div>\n    {/* eslint-disable-next-line */}\n    <Foo a="${LONG}" b="${LONG}" c="${LONG}" />\n  </div>\n);\n`],
    ['same line', 'typescript', `foo(${LONG}, ${LONG}, ${LONG}); // eslint-disable-line\n`],
    ['block comment', 'typescript', `/* eslint-disable-next-line no-console */\nfoo(${LONG}, ${LONG}, ${LONG});\n`],
    ['.js with JSX', 'javascript', `// eslint-disable-next-line\nconst a = <Foo a="${LONG}" b="${LONG}" c="${LONG}" />;\n`],
    ['CRLF', 'typescript', `// @ts-ignore\r\nfoo(${LONG}, ${LONG}, ${LONG});\r\nconst  a=1;\r\n`]
  ];
  for (const [name, lang, code] of cases) {
    it(name, async () => {
      const out = await preserved(lang, code);
      assert.equal(out.includes('prettier-ignore'), false, out);
    });
  }

  it('leaves a directive whose line does not move to the normal format', async () => {
    const out = await preserved('typescript', 'function f(){\n// eslint-disable-next-line\nif(a){\nb( c )}}\n');
    assert.ok(out.includes('b(c);'), out);
  });

  it('accepts the trailing comma Prettier adds to the governed line', async () => {
    const out = await preserved('typescript', 'const o = {\n  // @ts-ignore\n  a: 1\n};\n');
    assert.ok(out.includes('a: 1,'), out);
  });
});

describe('engine/directives: beside a prettier-ignore of the source', () => {
  it('still protects a directive, and leaves the ignored node alone', async () => {
    const code = `// prettier-ignore\nconst m = [1,0,\n  0,1];\n// @ts-ignore\nfoo(${LONG}, ${LONG}, ${LONG});\n/* prettier-ignore */\nconst  n  = 1;\n`;
    const out = await preserved('typescript', code);
    assert.equal(out, code);
  });
});

describe('engine/directives: js-beautify path and HTML scripts', () => {
  it('keeps a governed line of a plain .js file on one line', async () => {
    const out = await preserved(
      'javascript',
      'function f(){\n// eslint-disable-next-line\nconst a={x:1,  y:2}\ng()}\n'
    );
    assert.ok(out.includes('  // eslint-disable-next-line\n  const a={x:1,  y:2}\n  g()'), out);
  });

  it('adds no final newline when the governed line ends the file', async () => {
    const out = await preserved('javascript', 'g( );\n// eslint-disable-next-line\nconst a={x:1}');
    assert.ok(out.endsWith('const a={x:1}'), JSON.stringify(out));
  });

  it('keeps a governed line of a <script> in HTML', async () => {
    const input = '<div><script>\nfunction f(){\n// eslint-disable-next-line\nconst a={x:1,  y:2}\ng()}\n</script></div>\n';
    const out = await format('html', input);
    assert.ok(out.includes('const a={x:1,  y:2}\n'), out);
    assert.equal(out.includes('beautify'), false, out);
    assert.equal(guard.check('html', input, out).equivalent, true);
    assert.equal(await format('html', out), out);
  });

  it('keeps a governed line of a Vue script', async () => {
    const input = `<script setup lang="ts">\n// @ts-expect-error\nfoo(${LONG}, ${LONG}, ${LONG});\n</script>\n`;
    const out = await format('vue', input);
    assert.ok(out.includes(`foo(${LONG}, ${LONG}, ${LONG});`), out);
    assert.equal(guard.check('vue', input, out).equivalent, true);
  });
});

describe('engine/directives: reading', () => {
  it('reads the next token line for @ts, the physical next line for eslint', () => {
    const [ts] = lineDirectives('// @ts-ignore\n\n// why\nfoo(a, b);\n', 'typescript')!;
    assert.equal(ts.line, 3);
    const [eslint] = lineDirectives('// eslint-disable-next-line\n\nfoo(a);\n', 'typescript')!;
    assert.equal(eslint.governed, '[]');
  });

  it('a moved or split line is a different signature, quotes and spacing are not', () => {
    const code = "// @ts-ignore\nfoo('a', b);\n";
    assert.equal(sig('// @ts-ignore\nfoo( "a",b ) ;\n'), sig(code));
    assert.notEqual(sig("// @ts-ignore\nfoo(\n'a', b);\n"), sig(code));
    assert.notEqual(sig("// @ts-ignore\n\nfoo('a',\nb);\n"), sig(code));
    assert.notEqual(sig("foo('a', b);\n// @ts-ignore\n"), sig(code));
  });
});

describe('engine/directives: what cannot be kept is refused by the guard', () => {
  const refused: Array<[string, string]> = [
    ['argument followed by another', `foo(${LONG}, ${LONG},\n  // @ts-ignore\n  c, ${LONG});\n`],
    ['chain link', `x.${LONG}()\n  // @ts-ignore\n  .b(${LONG}).c(${LONG});\n`],
    ['binary operand', `const v = ${LONG} &&\n  // @ts-ignore\n  b && ${LONG} && ${LONG};\n`],
    ['ternary', `const v = ${LONG}\n  // @ts-ignore\n  ? ${LONG} : ${LONG};\n`]
  ];
  for (const [name, code] of refused) {
    it(name, async () => {
      const verdict = guard.check('typescript', code, await format('typescript', code));
      assert.equal(verdict.equivalent, false);
      assert.match(verdict.reason!, /would govern different code/);
    });
  }

  it('refuses a split or separated directive line, in a file, a page and a Vue script', () => {
    const code = '// eslint-disable-next-line\nfoo(a, b);\n';
    const moved = '// eslint-disable-next-line\nfoo(a,\n  b);\n';
    assert.equal(guard.check('javascript', code, moved).equivalent, false);
    const page = (js: string): string => `<script>\n${js}</script>\n`;
    assert.equal(guard.check('html', page(code), page(moved)).equivalent, false);
    assert.equal(guard.check('vue', page(code), page(moved)).equivalent, false);
    assert.equal(guard.check('html', page(code), page(`  ${code}`)).equivalent, true);
  });
});

describe('engine/directives: eslint-disable-line at the end of an opening line', () => {
  const cases: Array<[string, LangId, string]> = [
    ['class', 'typescriptreact', 'class A extends Component { // eslint-disable-line react/prefer-stateless-function\n  render(){return <div/>}\n}\n'],
    ['hook', 'javascriptreact', 'useEffect(() => { // eslint-disable-line\n  doIt( );\n}, []);\n'],
    ['interface', 'typescript', 'interface A { // eslint-disable-line\n  b:string\n}\n'],
    ['blanks after it', 'typescript', 'interface A { // eslint-disable-line   \n  b:string\n}\n'],
    ['function, CRLF', 'typescript', 'function f(a: any) { // eslint-disable-line\r\n  return a\r\n}\r\n'],
    ['with a moved next-line one', 'typescript', `// @ts-ignore\nfoo(${LONG}, ${LONG}, ${LONG});\nfunction f() { // eslint-disable-line\n  g( )\n}\n`]
  ];
  for (const [name, lang, code] of cases) {
    it(name, async () => {
      const out = await preserved(lang, code);
      assert.match(out, /\{ \/\/ eslint-disable-line([^\r\n]*\S)?\r?\n/);
    });
  }

  it('does not pick between two identical lines: the guard refuses as before', async () => {
    const hook = 'useEffect(() => { // eslint-disable-line\n  doIt( );\n}, []);\n';
    const code = hook + hook;
    const out = await format('javascriptreact', code);
    assert.equal(guard.check('javascriptreact', code, out).equivalent, false);
  });
});
