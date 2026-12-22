// HTML templates through the real chain (computeFormat) with a minimal 'vscode'
// stub, untrusted so no project config on disk is read.
import assert from 'node:assert/strict';
import Module from 'node:module';
import { scanTemplate, templateRefusal, isTemplateDocument } from '../../../src/config/templateGate';
import { REFUSED, TEMPLATES, type TemplateSample } from '../../helpers/templateCorpus';

type Pipeline = typeof import('../../../src/pipeline/formatDocument');
type LoadFn = (request: string, parent: unknown, isMain: boolean) => unknown;

const settings = { templates: true };

const stub = {
  Range: class {},
  workspace: {
    isTrusted: false,
    getConfiguration: () => ({
      get: (key: string, fallback?: unknown) =>
        key === 'templates.enable' ? settings.templates : fallback,
      inspect: () => undefined
    }),
    getWorkspaceFolder: () => undefined
  }
};

const token = { isCancellationRequested: false };

function documentFor(sample: TemplateSample, text: string): unknown {
  const path = `/w/${sample.name}`;
  return {
    languageId: sample.languageId,
    uri: { path, fsPath: path, scheme: 'file', toString: () => `file://${path}` },
    getText: () => text,
    offsetAt: (at: number) => at,
    positionAt: (at: number) => at
  };
}

const islandsOf = (text: string): string[] =>
  scanTemplate(text).spans.map((span) => text.slice(span.start, span.end));

/** Strip the indentation, except inside blocks whose bytes are kept. */
function flatten(text: string): string {
  const kept = scanTemplate(text).spans;
  const raw = [...text.matchAll(/<(pre|textarea|script)\b[\s\S]*?<\/\1>/g)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length
  }));
  let at = 0;
  return text
    .split('\n')
    .map((line) => {
      const start = at;
      at += line.length + 1;
      const inside = [...kept, ...raw].some((s) => s.start < start && start < s.end);
      return inside ? line : line.replace(/^[ \t]+/, '');
    })
    .join('\n');
}

/** Every line that starts with a tag sits one step per open ancestor. */
function misindented(text: string): string[] {
  let holes = text;
  for (const island of islandsOf(text)) {
    holes = holes.replace(island, island.replace(/[^\n]/g, 'i'));
  }
  holes = holes
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, 'c'))
    .replace(/(<(pre|textarea|script)\b[^>]*>)([\s\S]*?)(?=<\/\2>)/g, (m, open, _t, body) =>
      open + body.replace(/[^\n]/g, 'r')
    );
  const unit = Math.min(
    4,
    ...holes.split('\n').map((l) => /^ *(?=<)/.exec(l)?.[0].length ?? 0).filter((n) => n > 0)
  );
  const bad: string[] = [];
  const stack: string[] = [];
  for (const line of holes.split('\n')) {
    const tags = [...line.matchAll(/<(\/?)([a-zA-Z][\w.-]*)((?:[^>"]|"[^"]*")*)>/g)];
    // A closer after a kept body shares its indentation with that body.
    const lead = /^\/(pre|textarea|script)\b/.test(line.slice(1)) ? null : /^( *)<(\/?)[a-zA-Z]/.exec(line);
    if (lead) {
      const depth = stack.filter((n) => n !== 'html').length - (lead[2] === '/' ? 1 : 0);
      if (lead[1].length !== Math.max(0, depth) * unit) bad.push(line);
    }
    for (const [, slash, name, rest] of tags) {
      if (/^(meta|link|img|input|br|hr)$/.test(name) || rest.endsWith('/')) continue;
      if (slash) stack.pop();
      else stack.push(name);
    }
  }
  return bad;
}

describe('html templates', () => {
  const loader = Module as unknown as { _load: LoadFn };
  let original: LoadFn;
  let cachedBefore: Set<string>;
  let pipeline: Pipeline;

  before(() => {
    original = loader._load;
    cachedBefore = new Set(Object.keys(require.cache));
    loader._load = function (this: unknown, request, parent, isMain) {
      return request === 'vscode' ? stub : original.call(this, request, parent, isMain);
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    pipeline = require('../../../src/pipeline/formatDocument') as Pipeline;
  });

  after(() => {
    loader._load = original;
    for (const key of Object.keys(require.cache)) {
      if (!cachedBefore.has(key)) delete require.cache[key];
    }
  });

  const run = (sample: TemplateSample, text: string, range?: unknown) =>
    pipeline.computeFormat(
      documentFor(sample, text) as never,
      { tabSize: 4, insertSpaces: true },
      token as never,
      range as never
    );

  for (const sample of TEMPLATES) {
    it(`formats ${sample.languageId} ${sample.name}`, async () => {
      const input = flatten(sample.text);
      const result = await run(sample, input);
      assert.equal(result.status, 'applied', result.detail);
      const output = result.output as string;
      assert.equal(result.languageId, sample.languageId);
      assert.ok(islandsOf(input).length > 0);
      assert.deepEqual(islandsOf(output), islandsOf(input));
      // Read a second way, without the scanner under test.
      const tags = (text: string) => text.match(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|<%[\s\S]*?%>/g) ?? [];
      assert.deepEqual(tags(output), tags(input));
      assert.deepEqual(misindented(output), [], output);
      const second = await run(sample, output);
      assert.equal(second.status, 'already-tidy', second.output);
    });
  }

  for (const sample of REFUSED) {
    it(`leaves ${sample.name} alone`, async () => {
      const result = await run(sample, sample.text);
      assert.equal(result.output, undefined, result.output);
      assert.equal(result.status, 'engine-error');
      assert.match(result.detail ?? '', /^template left as is: /);
    });
  }

  it('does nothing while the setting is off', async () => {
    settings.templates = false;
    try {
      const result = await run(TEMPLATES[0], flatten(TEMPLATES[0].text));
      assert.equal(result.status, 'unsupported');
    } finally {
      settings.templates = true;
    }
  });

  it('does not format a selection', async () => {
    const range = { start: 0, end: 10 };
    const result = await run(TEMPLATES[0], TEMPLATES[0].text, range);
    assert.equal(result.status, 'unsupported');
  });

  it('takes the generic jinja id only for html names', () => {
    for (const name of ['a.html.j2', 'a.html.jinja', 'a.html.jinja2', 'a.htm.j2']) {
      assert.ok(isTemplateDocument('jinja', `/w/${name}`), name);
    }
    for (const name of ['a.j2', 'a.yml.j2', 'a.sql.jinja', 'a.html']) {
      assert.ok(!isTemplateDocument('jinja', `/w/${name}`), name);
    }
    assert.ok(!isTemplateDocument('html', '/w/a.html'));
  });

  it('gives a reason that quotes nothing from the file', () => {
    const reason = templateRefusal('<div>\n<secretname>\n', '/w/a.hbs') ?? '';
    assert.match(reason, /^template left as is: /);
    assert.ok(!reason.includes('secretname'));
  });

  it('reads one-tag set and trans without swallowing a later block', () => {
    const text = '{% set a = 1 %}<p>{% trans "x" %}</p>{% set b %}y{% endset %}{% trans %}z{% endtrans %}';
    assert.deepEqual(islandsOf(text), [
      '{% set a = 1 %}',
      '{% trans "x" %}',
      '{% set b %}y{% endset %}',
      '{% trans %}z{% endtrans %}'
    ]);
  });

  it('refuses a Markdown block, where indentation is syntax', () => {
    for (const text of [
      '<div>\n{{#markdown}}\n# x\n{{/markdown}}\n</div>',
      '<div>\n{% call markdown() %}\n- a\n{% endcall %}\n</div>',
      '<div>\n<%= markdown do %>\n- a\n<% end %>\n</div>',
      '<div markdown="1">\n- a\n</div>',
      '<div>\n<%= content_tag :pre do %>\n  a\n<% end %>\n</div>'
    ]) {
      assert.match(templateRefusal(text, '/w/a.hbs') ?? '', /Markdown/, text);
    }
    assert.equal(templateRefusal('<div>\n{{ post.markdown }}\n</div>', '/w/a.hbs'), undefined);
  });

  it('refuses attributes glued to a tag name by a template tag', () => {
    assert.ok(templateRefusal('<ul>\n<li{% if a %} class="on"{% endif %}>x</li>\n</ul>', '/w/a.html'));
  });

  it('stays linear on a file full of openers', () => {
    const started = Date.now();
    templateRefusal('<p>' + '{{ '.repeat(60000) + '{# '.repeat(60000) + '</p>', '/w/a.hbs');
    templateRefusal('<p>' + '<a '.repeat(30000), '/w/a.hbs');
    assert.ok(Date.now() - started < 5000);
  });
});
