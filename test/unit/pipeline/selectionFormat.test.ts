// computeFormat on a SELECTION: base indentation (A1), engine routing on the
// whole document (M3-6) and prettier-ignore widening. Same Module._load stub
// idiom as test/unit/providers/formattingProvider.test.ts, reduced to what the
// pipeline reads; the workspace is untrusted so no on-disk config layer is read.
import assert from 'node:assert/strict';
import Module from 'node:module';
import type { ComputedFormat } from '../../../src/pipeline/formatDocument';

type LoadFn = (request: string, parent: unknown, isMain: boolean) => unknown;
type Compute = typeof import('../../../src/pipeline/formatDocument').computeFormat;

const vscodeStub = {
  Range: class {
    constructor(readonly start: number, readonly end: number) {}
  },
  window: {
    createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined })
  },
  workspace: {
    isTrusted: false,
    getConfiguration: () => ({
      get: (_key: string, fallback?: unknown) => fallback,
      inspect: () => undefined
    }),
    getWorkspaceFolder: () => undefined
  }
};

function documentOf(languageId: string, text: string): unknown {
  return {
    languageId,
    uri: { path: '/w/sample', fsPath: '/w/sample', toString: () => 'file:///w/sample' },
    getText: (range?: { start: number; end: number }) =>
      range === undefined ? text : text.slice(range.start, range.end),
    offsetAt: (position: number) => position,
    positionAt: (offset: number) => offset
  };
}

describe('pipeline/formatDocument : computeFormat on a selection', () => {
  const loader = Module as unknown as { _load: LoadFn };
  let originalLoad: LoadFn;
  let cachedBefore: Set<string>;
  let computeFormat: Compute;

  before(() => {
    originalLoad = loader._load;
    cachedBefore = new Set(Object.keys(require.cache));
    loader._load = function patchedLoad(this: unknown, request, parent, isMain) {
      return request === 'vscode'
        ? vscodeStub
        : originalLoad.call(this, request, parent, isMain);
    };
    computeFormat = (require('../../../src/pipeline/formatDocument') as {
      computeFormat: Compute;
    }).computeFormat;
  });

  after(() => {
    loader._load = originalLoad;
    for (const key of Object.keys(require.cache)) {
      if (!cachedBefore.has(key)) delete require.cache[key];
    }
  });

  interface Run {
    readonly result: ComputedFormat;
    /** The document after the edit (unchanged when nothing is written). */
    readonly text: string;
    /** Where the selection now ends, for a second pass. */
    readonly end: number;
  }

  async function run(
    languageId: string,
    doc: string,
    start: number,
    end: number,
    options = { tabSize: 4, insertSpaces: true }
  ): Promise<Run> {
    const result = await computeFormat(
      documentOf(languageId, doc) as never,
      options,
      { isCancellationRequested: false } as never,
      { start, end } as never
    );
    if (result.status !== 'applied' || result.output === undefined) {
      return { result, text: doc, end };
    }
    const text =
      doc.slice(0, result.startOffset) + result.output + doc.slice(result.endOffset);
    return { result, text, end: end + text.length - doc.length };
  }

  /** Format [from, to] (both found in doc), check the result and that a second pass is a no-op. */
  async function expectSelection(
    languageId: string,
    doc: string,
    from: string,
    to: string,
    expected: string,
    options = { tabSize: 4, insertSpaces: true }
  ): Promise<void> {
    const start = doc.indexOf(from);
    const end = doc.indexOf(to, start) + to.length;
    assert.ok(start >= 0 && end > start, 'the fixture holds the selection');
    const first = await run(languageId, doc, start, end, options);
    assert.equal(first.text, expected, JSON.stringify(first.result));
    const second = await run(languageId, first.text, start, first.end, options);
    assert.equal(second.text, expected, 'idempotent');
  }

  describe('keeps the base indentation of the selected block', () => {
    it('HTML', () =>
      expectSelection(
        'html',
        '<div>\n    <div>\n        <ul><li>a</li><li>b</li></ul>\n    </div>\n</div>\n',
        '        <ul>',
        '</ul>',
        '<div>\n    <div>\n        <ul>\n            <li>a</li>\n            <li>b</li>\n        </ul>\n    </div>\n</div>\n'
      ));

    it('HTML with a <pre>: its content is not indented', () =>
      expectSelection(
        'html',
        '<div>\n    <div><p>a</p><pre>x\n  y</pre></div>\n</div>\n',
        '    <div>',
        '</pre></div>',
        '<div>\n    <div>\n        <p>a</p>\n        <pre>x\n  y</pre>\n    </div>\n</div>\n'
      ));

    it('HTML: an inline script and style move with the markup', () =>
      expectSelection(
        'html',
        '<div>\n    <div><script>a()</script><style>.a{x:1}</style></div>\n</div>\n',
        '    <div>',
        '</style></div>',
        '<div>\n    <div>\n        <script>\n            a()\n        </script>\n        <style>\n            .a {\n                x: 1\n            }\n        </style>\n    </div>\n</div>\n'
      ));

    it('CSS', () =>
      expectSelection(
        'css',
        '@media screen {\n    .a{x:1;y:2}\n}\n',
        '    .a',
        'y:2}',
        '@media screen {\n    .a {\n        x: 1;\n        y: 2\n    }\n}\n'
      ));

    it('JavaScript', () =>
      expectSelection(
        'javascript',
        'function f() {\n    if(a){b();c()}\n}\n',
        '    if',
        'c()}',
        'function f() {\n    if (a) {\n        b();\n        c()\n    }\n}\n'
      ));

    it('a selection starting in the middle of a line', () =>
      expectSelection(
        'javascript',
        'function f() {\n    a(); if(b){c()}\n}\n',
        'if',
        'c()}',
        'function f() {\n    a(); if (b) {\n        c()\n    }\n}\n'
      ));

    it('JavaScript: from the opening of a multi-line comment, its lines do not drift', () =>
      expectSelection(
        'javascript',
        'function f() {\n    /*\n       old( 2 );\n    */\n    foo( 1 );\n}\n',
        '/*',
        'foo( 1 );',
        'function f() {\n    /*\n       old( 2 );\n    */\n    foo(1);\n}\n'
      ));

    // The block is indented by a width that is not a multiple of tabSize.
    for (const [width, tabSize] of [[2, 4], [3, 2], [6, 4], [1, 2]]) {
      const pad = ' '.repeat(width);
      const block = (call: string): string =>
        `function f() {\n${pad}/*\n${pad}  old( 2 );\n${pad}*/\n${pad}${call}\n}\n`;
      for (const from of [`${pad}/*`, '/*']) {
        it(`JavaScript: ${width} spaces with tabSize ${tabSize}, from ${JSON.stringify(from)}`, () =>
          expectSelection('javascript', block('foo( 1 );'), from, 'foo( 1 );', block('foo(1);'), {
            tabSize,
            insertSpaces: true
          }));
      }
    }

    it('HTML: a selection ending inside a kept script body adds no line', async () => {
      const doc = '<div>\n<p>a</p>\n<script><!--\nf( )\n//-->\n</script>\n</div>\n';
      const start = doc.indexOf('<p>');
      const first = await run('html', doc, start, doc.indexOf('f(') + 2);
      const second = await run('html', first.text, start, first.end);
      assert.equal(second.text, first.text);
      assert.ok(first.text.includes('<script><!--\nf( )\n//-->\n</script>'), first.text);
    });

    it('JavaScript: a comment after code on the line, selected from its blank', () =>
      expectSelection(
        'javascript',
        'function f() {\n    a();  /*\n       b\n    */\n    foo( 1 );\n}\n',
        '  /*',
        'foo( 1 );',
        'function f() {\n    a();  /*\n       b\n    */\n    foo(1);\n}\n'
      ));

    it('JSON', () =>
      expectSelection(
        'json',
        '{\n    "a": {"b":1,"c":2}\n}\n',
        '    "a"',
        '2}',
        '{\n    "a": {\n        "b": 1,\n        "c": 2\n    }\n}\n'
      ));

    it('JSONC: a block comment keeps its own lines', () =>
      expectSelection(
        'jsonc',
        '{\n    "a": {/* x\n y */"b":1}\n}\n',
        '    "a"',
        '1}',
        '{\n    "a": { /* x\n y */\n        "b": 1\n    }\n}\n'
      ));

    it('TypeScript', () =>
      expectSelection(
        'typescript',
        'function f() {\n    if (a) {b();c()}\n}\n',
        '    if',
        'c()}',
        'function f() {\n    if (a) {\n        b();\n        c();\n    }\n}\n'
      ));

    it('TypeScript: template and verbatim comment lines are left alone', () =>
      expectSelection(
        'typescript',
        'function f() {\n    if (a) {b(`x\ny\n`);/* one\ntwo */c()}\n}\n',
        '    if',
        'c()}',
        'function f() {\n    if (a) {\n        b(`x\ny\n`);\n        /* one\ntwo */ c();\n    }\n}\n'
      ));

    it('TypeScript: a JSDoc block moves with its code', () =>
      expectSelection(
        'typescript',
        'function f() {\n    /**\n     * doc\n     */\n    g( );\n}\n',
        '    /**',
        'g( );',
        'function f() {\n    /**\n     * doc\n     */\n    g();\n}\n'
      ));

    it('tabs', () =>
      expectSelection(
        'javascript',
        'function f() {\n\tif(a){b()}\n}\n',
        '\tif',
        'b()}',
        'function f() {\n\tif (a) {\n\t\tb()\n\t}\n}\n',
        { tabSize: 4, insertSpaces: false }
      ));

    it('CRLF', () =>
      expectSelection(
        'typescript',
        'function f() {\r\n    if (a) {b()}\r\n}\r\n',
        '    if',
        'b()}',
        'function f() {\r\n    if (a) {\r\n        b();\r\n    }\r\n}\r\n'
      ));

    it('the CSS second attempt (postcss) keeps it too', () =>
      expectSelection(
        'less',
        '@media screen {\n    .m(@c:red){color:@c}\n}\n',
        '    .m',
        '@c}',
        '@media screen {\n    .m(@c:red) {\n        color: @c;\n    }\n}\n'
      ));
  });

  describe('takes a prettier-ignore directive into the selection', () => {
    it('inside a block, with the indentation and CRLF kept', () =>
      expectSelection(
        'typescript',
        'function f() {\r\n    // prettier-ignore\r\n    const m = [1,0,\r\n      0,1];\r\n    g( );\r\n}\r\n',
        'const m',
        'g( );',
        'function f() {\r\n    // prettier-ignore\r\n    const m = [1,0,\r\n      0,1];\r\n    g();\r\n}\r\n'
      ));
  });

  describe('routes a .js selection like its whole document (M3-6)', () => {
    const jsx =
      'const A = () => <div />;\nfunction f(a, b) {\n    return a+b\n}\n';

    it('a plain function in a JSX file is printed by Prettier', async () => {
      const start = jsx.indexOf('function');
      const { result, text } = await run('javascript', jsx, start, jsx.length - 1);
      assert.equal(result.engineId, 'prettier', JSON.stringify(result));
      assert.match(text, /return a \+ b;\n/);
    });

    it('a plain .js file stays on js-beautify', async () => {
      const plain = 'function f(a, b) {\n    return a+b\n}\n';
      const { result } = await run('javascript', plain, 0, plain.length - 1);
      assert.equal(result.engineId, 'js-beautify');
    });
  });
});
