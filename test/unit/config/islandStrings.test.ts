// A `}}` or `%}` written inside a string does not close a template island.
import assert from 'node:assert/strict';
import { timingBudget } from '../../helpers/timing';
import { findHtmlTemplateIslandSpans } from '../../../src/config/templates';
import { scanTemplate } from '../../../src/config/templateGate';

const islands = (html: string): string[] =>
  findHtmlTemplateIslandSpans(html).map((span) => html.slice(span.start, span.end));

const CASES: ReadonlyArray<[string, string, string[]]> = [
  ['a closer in a double quoted string', '<p>{{ "}}    two" ~ name }}</p>', ['{{ "}}    two" ~ name }}']],
  ['a statement closer in a string', '{% set s = "%}   a    b" %}', ['{% set s = "%}   a    b" %}']],
  ['a scriptlet closer in a string', "<% x = '%>  y' %>", ["<% x = '%>  y' %>"]],
  ['an escaped quote', '{{ "a\\"}}  b" }}', ['{{ "a\\"}}  b" }}']],
  ['an apostrophe with no partner on its line', "{{ don't }}\n<p title='x'></p>", ["{{ don't }}"]],
  ['an apostrophe in a handlebars comment', "{{! it's }} <p title='}}'>", ["{{! it's }}"]],
  ['an apostrophe in an ERB comment', "<%# it's %> <p title='%>'>", ["<%# it's %>"]],
  ['no closer outside the string', '{{ "}}" <p></p> {{ a }}', ['{{ "}}', '{{ a }}']],
  ['two plain islands', '{{ a }} <b> {% if b %}', ['{{ a }}', '{% if b %}']],
  ['an opener with no closer', '{{ a <% b', []]
];

describe('config/templates : island ends outside strings', () => {
  for (const [name, html, expected] of CASES) {
    it(name, () => {
      assert.deepEqual(islands(html), expected);
    });
  }

  it('stays linear on a line of escaped quotes that never close', () => {
    const escaped = "\\'".repeat(60000);
    const hostile = [`{{ '${escaped} }}`, "{{ \\' }} ".repeat(20000), `{% x '${escaped} %}`];
    const started = Date.now();
    for (const html of hostile) {
      findHtmlTemplateIslandSpans(html);
      scanTemplate(html);
    }
    assert.ok(Date.now() - started < timingBudget(1000), `${Date.now() - started} ms`);
  });

  it('stays linear on many islands and many unclosed openers', () => {
    const many = '{{ "a" }} '.repeat(20000) + '{% '.repeat(20000);
    const started = Date.now();
    assert.equal(findHtmlTemplateIslandSpans(many).length, 20000);
    assert.ok(Date.now() - started < 2000);
  });
});
