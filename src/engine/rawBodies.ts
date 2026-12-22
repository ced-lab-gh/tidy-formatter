// The <script> and <style> bodies of an HTML text that must reach the printer as
// one opaque block and come back byte for byte:
//   - a script that is neither JavaScript nor JSON (text/template, x-template):
//     the guard compares it verbatim, so a re-indent refused the whole page;
//   - a body holding a template island outside any string: it is not parsable as
//     written, so the same verbatim comparison applies;
//   - a body opening with `<!--`, the old way to hide it: the printer splits its
//     closing `//-->`, and the guard refused the whole page.
// Masking only keeps bytes as they are and the guard still judges the result, so
// a misread here costs a layout, never a change.
//
// PURE and linear.
import { findHtmlTemplateIslandSpans, type TemplateIslandSpan } from '../config/templates';
import { JS_SCRIPT_TYPES, scriptType } from '../safety/guard';

/** Where the islands of a text are: the html pattern, or a template's own. */
export type IslandFinder = (text: string) => readonly TemplateIslandSpan[];

/** Elements whose content is text: a `<script>` written inside one is not a tag. */
const TEXT_ELEMENTS: ReadonlySet<string> = new Set(
  'iframe noembed noframes noscript plaintext script style textarea title xmp'.split(' ')
);

const TAG_OPEN = /<([a-zA-Z][^\s/>]*)/y;
const ATTRIBUTE = /[\s/]*([^\s/>"'=<][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y;

function sticky(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

/** Whether an island starts in the code itself, not inside a string or comment. */
function hasIslandInCode(body: string, lineComments: boolean, find: IslandFinder): boolean {
  const starts = new Set(find(body).map((span) => span.start));
  if (starts.size === 0) {
    return false;
  }
  let quote = '';
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    if (quote !== '') {
      if (char === '\\') {
        i += 1;
      } else if (char === quote || (char === '\n' && quote !== '`')) {
        quote = '';
      }
    } else if (starts.has(i)) {
      return true;
    } else if (char === '"' || char === "'" || char === '`') {
      quote = char;
    } else if (char === '/' && body[i + 1] === '*') {
      const end = body.indexOf('*/', i + 2);
      i = end === -1 ? body.length : end + 1;
    } else if (lineComments && char === '/' && body[i + 1] === '/') {
      const end = body.indexOf('\n', i + 2);
      i = end === -1 ? body.length : end;
    }
  }
  return false;
}

function mustStayVerbatim(
  tag: string,
  attrs: Array<{ name: string; value: string }>,
  body: string,
  find: IslandFinder
): boolean {
  const code = body.trim();
  if (code === '' || code.startsWith('<!--')) {
    return code !== '';
  }
  if (tag === 'style') {
    return hasIslandInCode(body, false, find);
  }
  const { type, fromLanguage } = scriptType(attrs);
  const readAsCode = JS_SCRIPT_TYPES.has(type) || (!fromLanguage && type.includes('json'));
  return !readAsCode || hasIslandInCode(body, true, find);
}

/** Byte spans of those bodies (between the tags), in document order. */
export function findVerbatimBodySpans(
  html: string,
  find: IslandFinder = findHtmlTemplateIslandSpans
): readonly TemplateIslandSpan[] {
  const spans: TemplateIslandSpan[] = [];
  let at = html.indexOf('<');
  while (at !== -1) {
    let next = at + 1;
    const open = sticky(TAG_OPEN, html, at);
    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 4);
      next = end === -1 ? html.length : end + 3;
    } else if (open !== null) {
      const tag = open[1].toLowerCase();
      const attrs: Array<{ name: string; value: string }> = [];
      let cursor = at + open[0].length;
      let attr = sticky(ATTRIBUTE, html, cursor);
      while (attr !== null) {
        attrs.push({ name: attr[1].toLowerCase(), value: attr[2] ?? attr[3] ?? attr[4] ?? '' });
        cursor += attr[0].length;
        attr = sticky(ATTRIBUTE, html, cursor);
      }
      const close = html.indexOf('>', cursor);
      next = close === -1 ? html.length : close + 1;
      if (TEXT_ELEMENTS.has(tag)) {
        const closing = new RegExp(`</${tag}[\\s/>]`, 'gi');
        closing.lastIndex = next;
        const end = closing.exec(html)?.index ?? html.length;
        if (
          (tag === 'script' || tag === 'style') &&
          end < html.length &&
          mustStayVerbatim(tag, attrs, html.slice(next, end), find)
        ) {
          spans.push({ start: next, end });
        }
        next = end;
      }
    }
    at = html.indexOf('<', next);
  }
  return spans;
}
