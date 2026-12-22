// HTML templates (Handlebars, Django, Jinja, Twig, Nunjucks, EJS, ERB, Liquid)
// run through the html chain. This module decides which documents are templates,
// which spans stay byte for byte, and which files are refused before any engine:
// a template that does not produce HTML (YAML, CSS, text) would be destroyed by
// a re-indent the guard cannot object to.
//
// PURE and linear. MUST NOT import 'vscode'.
import { islandEnd, type OpenQuotes, type TemplateIslandSpan } from './templates';

/** languageIds formatted as templates once tidy.templates.enable is on. */
export const TEMPLATE_LANGUAGE_IDS: readonly string[] = [
  'handlebars',
  'django-html',
  'jinja-html',
  'twig',
  'nunjucks',
  'ejs',
  'erb',
  'html.erb',
  'liquid',
  'jinja'
];

/** Under the 'tidy' section, resource scope, false by default. */
export const TEMPLATE_SETTING = 'templates.enable';

/** The generic 'jinja' id also covers YAML or SQL: only these names are HTML. */
export const JINJA_HTML_GLOB = '**/{*.html.j2,*.html.jinja,*.html.jinja2,*.htm.*}';
const JINJA_HTML_NAME = /(\.html\.(j2|jinja|jinja2)|\.htm\.[^./\\]+)$/i;

export function isTemplateDocument(languageId: string, path: string): boolean {
  if (!TEMPLATE_LANGUAGE_IDS.includes(languageId)) {
    return false;
  }
  return languageId !== 'jinja' || JINJA_HTML_NAME.test(path);
}

/** Block tags whose content is not markup to re-indent. */
const VERBATIM_BLOCKS: ReadonlySet<string> = new Set(
  ('raw verbatim comment blocktrans blocktranslate trans filter spaceless apply capture set ' +
    'markdown highlight schema javascript stylesheet style').split(' ')
);

const OPENER = /\{\{\{\{|\{\{\{|\{\{|\{%|\{#|<%/g;
const BLOCK_TAG = /\{%[-+~]?\s*([a-zA-Z_]+)([\s\S]*?)[-+~]?%\}$/;
const RAW_HELPER = /\{\{\{\{~?\s*([^\s}~/]+)[^}]*\}\}\}\}/y;

export interface TemplateScan {
  readonly spans: readonly TemplateIslandSpan[];
  /** A block or comment that never closes: nothing may be formatted. */
  readonly unclosed: boolean;
}

/** End of `closer` searched from `from`, or -1. */
function after(text: string, closer: string, from: number): number {
  const at = text.indexOf(closer, from);
  return at === -1 ? -1 : at + closer.length;
}

/** End of the sticky/global `pattern` match found from `from`, or -1. */
function matchEnd(text: string, pattern: RegExp, from: number): number {
  pattern.lastIndex = from;
  return pattern.exec(text) === null ? -1 : pattern.lastIndex;
}

/** `{% set a = 1 %}` and `{% trans "x" %}` stand alone: no end tag to look for. */
function isOneTag(name: string, rest: string): boolean {
  return (name === 'set' && rest.includes('=')) || (name === 'trans' && /^\s*["']/.test(rest));
}

/**
 * Where a {% %} tag ends; for a verbatim block, where its end tag ends. -1 when
 * a block that must close does not.
 */
function statementEnd(text: string, at: number, firstEnd: number, open: OpenQuotes): number {
  const end = islandEnd(text, at, '%}', firstEnd, open);
  const tag = BLOCK_TAG.exec(text.slice(at, end));
  if (tag === null || !VERBATIM_BLOCKS.has(tag[1]) || isOneTag(tag[1], tag[2])) {
    return end;
  }
  const closing = new RegExp(`\\{%[-+~]?\\s*end${tag[1]}\\b[\\s\\S]*?%\\}`, 'g');
  const blockEnd = matchEnd(text, closing, end);
  if (blockEnd !== -1) {
    return blockEnd;
  }
  // Django's `{% trans var %}` and a theme's `{% style %}` may have no end.
  return tag[1] === 'trans' || tag[1] === 'style' ? end : -1;
}

/** End of the construct opened by `opener` at `at`: -1 unclosed, or no island. */
function constructEnd(text: string, at: number, opener: string, open: OpenQuotes): number {
  if (opener === '{{{{') {
    RAW_HELPER.lastIndex = at;
    const helper = RAW_HELPER.exec(text);
    if (helper === null) {
      return -1;
    }
    const name = helper[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return matchEnd(text, new RegExp(`\\{\\{\\{\\{~?/\\s*${name}\\s*~?\\}\\}\\}\\}`, 'g'), at);
  }
  if (opener === '{{{') {
    return after(text, '}}}', at + 3);
  }
  if (opener === '{#') {
    return after(text, '#}', at + 2);
  }
  if (opener === '{{') {
    const comment = /\{\{~?!(--)?/y;
    comment.lastIndex = at;
    const found = comment.exec(text);
    if (found !== null && found[1] === '--') {
      return matchEnd(text, /--~?\}\}/g, comment.lastIndex);
    }
    const first = after(text, '}}', at + 2);
    return first === -1 ? -1 : islandEnd(text, at, '}}', first, open);
  }
  if (opener === '<%' && text[at + 2] === '#') {
    return after(text, '%>', at + 2);
  }
  const closer = opener === '{%' ? '%}' : '%>';
  const first = after(text, closer, at + 2);
  if (first === -1) {
    return -1;
  }
  return opener === '{%'
    ? statementEnd(text, at, first, open)
    : islandEnd(text, at, closer, first, open);
}

/** Openers minified CSS or JS can hold on their own, with their closer. */
const STRAY_CLOSERS: Readonly<Record<string, string>> = { '{{{': '}}}', '{{': '}}', '{#': '#}' };

/**
 * Every span of a template that must come back byte for byte: tags, comments and
 * whole raw / verbatim blocks, in document order. A `{{` or `{#` with no closer
 * at all is left for `templateRefusal`, which judges where it sits; anything
 * else that never closes ends the scan.
 */
export function scanTemplate(text: string): TemplateScan {
  const spans: TemplateIslandSpan[] = [];
  // Closers known to be missing: keeps a file full of stray openers linear.
  const missing = new Set<string>();
  const open: OpenQuotes = new Map();
  const openers = new RegExp(OPENER);
  let match = openers.exec(text);
  while (match !== null) {
    const opener = match[0];
    const end = missing.has(opener) ? -1 : constructEnd(text, match.index, opener, open);
    if (end !== -1) {
      spans.push({ start: match.index, end });
      openers.lastIndex = end;
    } else {
      const closer = STRAY_CLOSERS[opener];
      if (closer === undefined) return { spans, unclosed: true };
      if (!missing.has(opener)) {
        if (text.indexOf(closer, match.index + 2) !== -1) return { spans, unclosed: true };
        missing.add(opener);
      }
    }
    match = openers.exec(text);
  }
  return { spans, unclosed: false };
}

export function findTemplateSpans(text: string): readonly TemplateIslandSpan[] {
  return scanTemplate(text).spans;
}

/* -------------------------------------------------------------------------- */
/* Entry conditions                                                            */
/* -------------------------------------------------------------------------- */

/** Stands for one island while the gate reads the markup around it. */
const HOLE = '\u0001';

/** `config.yml.erb`, `theme.css.liquid`...: the template does not produce HTML. */
const NOT_HTML_NAME =
  /\.(yml|yaml|json|js|mjs|cjs|jsx|ts|tsx|vue|css|scss|sass|less|sql|txt|text|md|csv|env|conf|cfg|toml|ini|properties|xml|rss|atom|sh)\.(erb|ejs|j2|jinja|jinja2|njk|nunjucks|twig|liquid|hbs|handlebars|mustache)$/i;

const VOID = new Set(
  'area base br col embed hr img input keygen link meta param source track wbr'.split(' ')
);
const OPTIONAL_END = new Set(
  'html head body p li dt dd tr td th thead tbody tfoot option optgroup colgroup caption rt rp'.split(' ')
);
const RAW_TEXT = new Set('script style textarea title xmp'.split(' '));

const TAG = /<(\/?)([a-zA-Z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/y;

interface Markup {
  readonly unbalanced?: string;
  /** The text with script / style / textarea / title bodies blanked out. */
  readonly outside: string;
  readonly inside: string;
}

const REFUSED = 'template left as is: ';

/** Walk the tags: they must nest, so a tag opened in one branch cannot slip by. */
function readMarkup(holes: string): Markup {
  const stack: string[] = [];
  const outside: string[] = [];
  const inside: string[] = [];
  let kept = 0;
  const fail = (why: string): Markup => ({ unbalanced: REFUSED + why, outside: '', inside: '' });
  let at = holes.indexOf('<');
  while (at !== -1) {
    let next = at + 1;
    if (holes.startsWith('<!--', at)) {
      next = after(holes, '-->', at + 4);
      if (next === -1) return fail('an HTML comment is never closed');
    } else if (holes[at + 1] === HOLE || (holes[at + 1] === '/' && holes[at + 2] === HOLE)) {
      return fail('a tag name is built by the template');
    } else if (/^<\/?[a-zA-Z]/.test(holes.slice(at, at + 3))) {
      TAG.lastIndex = at;
      const tag = TAG.exec(holes);
      if (tag === null) return fail('a tag is never closed');
      const name = tag[2].toLowerCase();
      if (name.includes(HOLE)) return fail('a tag name is built by the template');
      next = TAG.lastIndex;
      if (!VOID.has(name) && !OPTIONAL_END.has(name) && !tag[3].endsWith('/')) {
        if (tag[1] === '') stack.push(name);
        else if (stack.pop() !== name) {
          return fail('opening and closing tags do not match, as when a tag is split across a condition');
        }
      }
      if (tag[1] === '' && RAW_TEXT.has(name)) {
        const closing = new RegExp(`</${name}[\\s/>]`, 'gi');
        closing.lastIndex = next;
        const end = closing.exec(holes)?.index;
        if (end === undefined) return fail('a tag is never closed');
        outside.push(holes.slice(kept, next), '\n');
        inside.push(holes.slice(next, end), '\n');
        kept = end;
        next = end;
      }
    }
    at = holes.indexOf('<', next);
  }
  if (stack.length > 0) return fail('opening and closing tags do not balance');
  outside.push(holes.slice(kept));
  return { outside: outside.join(''), inside: inside.join('') };
}

/** `text` with every island replaced by one HOLE. */
function punch(text: string, spans: readonly TemplateIslandSpan[]): string {
  const parts: string[] = [];
  let cursor = 0;
  for (const span of spans) {
    parts.push(text.slice(cursor, span.start), HOLE);
    cursor = span.end;
  }
  parts.push(text.slice(cursor));
  return parts.join('');
}

/** A helper that reads its block as Markdown or prints it preformatted: indentation counts. */
const WHITESPACE_HELPER =
  /<%[^%]*\b(content_tag[ (]+:?["']?|tag\.)(pre|textarea)\b/i;

const MARKDOWN_BLOCK =
  /\{\{~?#\*?\s*markdown\b|\{%[-+~]?\s*call\b[^%]*markdown|<%[^%]*\bmarkdown\b[^%]*(\bdo\b|\{)[^%]*%>|\smarkdown=["']?(1|block|span)\b/i;

/**
 * Why this template must not be formatted, or undefined when it may. The reason
 * holds no byte of the file.
 */
export function templateRefusal(document: string, path: string): string | undefined {
  if (NOT_HTML_NAME.test(path)) {
    return REFUSED + 'its file name says it does not produce HTML';
  }
  const text = document.charCodeAt(0) === 0xfeff ? document.slice(1) : document;
  if (text.includes(HOLE)) {
    return REFUSED + 'it holds a control character';
  }
  if (MARKDOWN_BLOCK.test(text) || WHITESPACE_HELPER.test(text)) {
    return REFUSED + 'it holds a Markdown or preformatted helper block';
  }
  const scan = scanTemplate(text);
  if (scan.unclosed) {
    return REFUSED + 'a template tag, comment or block is never closed';
  }
  const holes = punch(text, scan.spans);
  // eslint-disable-next-line no-control-regex -- HOLE is a control character
  const first = holes.replace(/^(?:[\u0001\s]|<!--[\s\S]*?-->)+/, '');
  if (!/^<[a-zA-Z!]/.test(first)) {
    return REFUSED + 'it does not start with HTML markup';
  }
  const markup = readMarkup(holes);
  if (markup.unbalanced !== undefined) {
    return markup.unbalanced;
  }
  if (/\{%|<%/.test(holes) || /\{\{|\{#/.test(markup.outside)) {
    return REFUSED + 'a template tag or comment is never closed';
  }
  // Line statements (Jinja `#` / `##`, ERB `%`) end at the line break.
  if (
    /^[ \t]*#/m.test(markup.outside) ||
    /^[ \t]*#(#|[ \t]*(if|elif|else|endif|for|endfor|set|block|endblock|include|extends|macro|endmacro|with|endwith)\b)/m.test(
      markup.inside
    ) ||
    /^[ \t]*%/m.test(holes)
  ) {
    return REFUSED + 'it uses line statements (# or %)';
  }
  return undefined;
}
