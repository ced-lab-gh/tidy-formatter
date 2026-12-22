// Line directives (B3): keep `@ts-expect-error`, `@ts-ignore` and
// `eslint-disable(-next)-line` governing the same code. Three steps:
//   1. format; if every governed line kept its tokens, done;
//   2. otherwise format again with the moved directives protected: replaced by
//      `prettier-ignore` (Prettier), or the governed line wrapped in
//      `beautify ignore` markers (js-beautify), then put the source text back;
//   3. if that still does not hold, return step 1: the guard judges it.
// A `// eslint-disable-line` that ends a line of code is first taken out of step
// 2's text, then put back at the end of the printed line with the same tokens.
// Nothing here is trusted: whatever is returned goes through the guard.
//
// PURE: MUST NOT import 'vscode'.
import {
  codeLines,
  directiveSignature,
  lineDirectives,
  LINE_DIRECTIVE_HINT,
  type LineDirective
} from '../safety/guard';
import type { FormatRequest, LangId } from '../types';

type Format = (req: FormatRequest) => Promise<string>;

const JS_LANGS: ReadonlySet<LangId> = new Set<LangId>([
  'javascript',
  'javascriptreact',
  'typescript',
  'typescriptreact'
]);

const IGNORE_START = '/* beautify ignore:start */';
const IGNORE_END = '/* beautify ignore:end */';

/** Inline JS of an HTML page. Group 1 is the start tag, group 2 the body. */
const HTML_SCRIPT = /(<script\b(?:"[^"]*"|'[^']*'|[^>"'])*>)([\s\S]*?)(?=<\/script)/gi;

function movedSites(
  before: readonly LineDirective[],
  after: readonly LineDirective[] | null
): readonly LineDirective[] {
  if (after === null || after.length !== before.length) {
    return before;
  }
  return before.filter(
    (site, i) => site.governed !== after[i].governed || site.text !== after[i].text
  );
}

function holds(
  before: readonly LineDirective[],
  output: string,
  lang: LangId
): boolean {
  const after = lineDirectives(output, lang);
  return after !== null && directiveSignature(after) === directiveSignature(before);
}

/** The request for another text; a range request covered the whole text. */
function withCode(req: FormatRequest, code: string): FormatRequest {
  return { ...req, code, range: req.range && { startOffset: 0, endOffset: code.length } };
}

/** Wrap each governed line in ignore markers, or undefined when one cannot be. */
function wrapLines(code: string, sites: readonly LineDirective[]): string | undefined {
  if (sites.some((site) => !site.balanced || site.line === 0)) {
    return undefined;
  }
  const eol = code.includes('\r\n') ? '\r\n' : '\n';
  const wanted = new Set(sites.map((site) => site.line));
  return code
    .split(/\r\n|\n/)
    .flatMap((line, i) => (wanted.has(i) ? [IGNORE_START, line, IGNORE_END] : [line]))
    .join(eol);
}

/**
 * Drop the markers and indent each protected line like its opening marker, or
 * undefined when the printer did not keep each marker pair around one line.
 */
function unwrapLines(output: string): string | undefined {
  const lines = output.split(/(?<=\n)/);
  const result: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim() !== IGNORE_START) {
      result.push(lines[i]);
      continue;
    }
    if (lines[i + 2]?.trim() !== IGNORE_END) {
      return undefined;
    }
    const indent = /^[ \t]*/.exec(lines[i])![0];
    const line = indent + lines[i + 1].replace(/^[ \t]+/, '');
    // The closing marker ends the text: so does the line, without a break.
    result.push(lines[i + 2].endsWith('\n') ? line : line.replace(/\r?\n$/, ''));
    i += 2;
  }
  const text = result.join('');
  return text.includes('beautify ignore') ? undefined : text;
}

const PRETTIER_IGNORE = /\/\/ prettier-ignore|\/\* prettier-ignore \*\//g;

async function viaPrettierIgnore(
  req: FormatRequest,
  moved: readonly LineDirective[],
  format: Format
): Promise<string | undefined> {
  // Each added marker by its rank among all of them, the source's own included.
  const originals = new Map<number, string>();
  let code = '';
  let done = 0;
  for (const site of moved) {
    const original = req.code.slice(site.start, site.end);
    code += req.code.slice(done, site.start);
    originals.set(code.match(PRETTIER_IGNORE)?.length ?? 0, original);
    code += original.startsWith('//') ? '// prettier-ignore' : '/* prettier-ignore */';
    done = site.end;
  }
  code += req.code.slice(done);
  const output = await format(withCode(req, code));
  if (output.match(PRETTIER_IGNORE)?.length !== code.match(PRETTIER_IGNORE)?.length) {
    return undefined;
  }
  let rank = 0;
  return output.replace(PRETTIER_IGNORE, (marker) => originals.get(rank++) ?? marker);
}

async function viaBeautifyIgnore(
  req: FormatRequest,
  moved: readonly LineDirective[],
  format: Format
): Promise<string | undefined> {
  const code = req.code.includes('beautify ignore') ? undefined : wrapLines(req.code, moved);
  return code === undefined ? undefined : unwrapLines(await format(withCode(req, code)));
}

type Protect = typeof viaPrettierIgnore;

/** A `//` comment governing the code before it on its own line. */
function endsItsLine(code: string, site: LineDirective): boolean {
  return (
    code.startsWith('//', site.start) &&
    site.text.startsWith('eslint-disable-line') &&
    site.governed !== '[]'
  );
}

/**
 * Put each comment at the end of the printed line holding the tokens it governed,
 * or undefined when that line is not the only one, before and after.
 */
function reattach(
  output: string,
  req: FormatRequest,
  tails: readonly LineDirective[]
): string | undefined {
  const before = codeLines(req.code, req.languageId);
  const after = codeLines(output, req.languageId);
  if (before === null || after === null) {
    return undefined;
  }
  const inserts: Array<{ at: number; text: string }> = [];
  for (const site of tails) {
    const found = after.filter((line) => line.governed === site.governed);
    if (found.length !== 1 || before.filter((l) => l.governed === site.governed).length !== 1) {
      return undefined;
    }
    inserts.push({ at: found[0].end, text: ` ${req.code.slice(site.start, site.end).trimEnd()}` });
  }
  // From the last one, so the earlier offsets stay valid.
  return inserts
    .sort((a, b) => b.at - a.at)
    .reduce((text, { at, text: comment }) => text.slice(0, at) + comment + text.slice(at), output);
}

/** Format without the end-of-line directives, then put them back. */
async function viaLineEnd(
  req: FormatRequest,
  moved: readonly LineDirective[],
  format: Format,
  protect: Protect
): Promise<string | undefined> {
  const tails: LineDirective[] = [];
  const others: LineDirective[] = [];
  let code = '';
  let done = 0;
  for (const site of moved) {
    if (endsItsLine(req.code, site)) {
      tails.push(site);
      code += req.code.slice(done, site.start).replace(/[ \t]+$/, '');
      done = site.end;
    } else {
      const shift = code.length - done; // of every offset from `done` on
      others.push({ ...site, start: site.start + shift, end: site.end + shift });
    }
  }
  if (tails.length === 0) {
    return undefined;
  }
  const stripped = withCode(req, code + req.code.slice(done));
  const output = others.length
    ? await protect(stripped, others, format)
    : await format(stripped);
  return output === undefined ? undefined : reattach(output, req, tails);
}

function scriptBodies(html: string): string[] {
  return [...html.matchAll(HTML_SCRIPT)].map((match) => match[2]);
}

/** Same three steps for the `<script>` bodies of an HTML page. */
async function preserveInScripts(
  req: FormatRequest,
  output: string,
  format: Format
): Promise<string> {
  if (req.code.includes('beautify ignore')) {
    return output;
  }
  const after = scriptBodies(output);
  const before = scriptBodies(req.code).map((body) =>
    LINE_DIRECTIVE_HINT.test(body) ? lineDirectives(body, 'javascript') : null
  );
  if (after.length !== before.length) {
    return output;
  }
  let index = 0;
  let wrapped = false;
  const code = req.code.replace(HTML_SCRIPT, (all, tag: string, body: string) => {
    const i = index++;
    const sites = before[i];
    if (!sites?.length) {
      return all;
    }
    const moved = movedSites(sites, lineDirectives(after[i], 'javascript'));
    const protectedBody = moved.length > 0 ? wrapLines(body, moved) : undefined;
    wrapped = wrapped || protectedBody !== undefined;
    return protectedBody === undefined ? all : tag + protectedBody;
  });
  if (!wrapped) {
    return output;
  }
  const retried = unwrapLines(await format(withCode(req, code)));
  if (retried === undefined) {
    return output;
  }
  const bodies = scriptBodies(retried);
  const kept = before.every(
    (sites, i) => !sites?.length || holds(sites, bodies[i] ?? '', 'javascript')
  );
  return kept ? retried : output;
}

/**
 * `format(req)`, keeping line directives on their code where it can. `engineId`
 * picks the protection the printer honours.
 */
export async function preserveDirectives(
  req: FormatRequest,
  engineId: string,
  format: Format
): Promise<string> {
  const output = await format(req);
  const whole =
    !req.range || (req.range.startOffset === 0 && req.range.endOffset === req.code.length);
  if (!whole || !LINE_DIRECTIVE_HINT.test(req.code)) {
    return output;
  }
  if (req.languageId === 'html') {
    return preserveInScripts(req, output, format);
  }
  if (!JS_LANGS.has(req.languageId)) {
    return output;
  }
  const before = lineDirectives(req.code, req.languageId);
  if (!before?.length) {
    return output;
  }
  const moved = movedSites(before, lineDirectives(output, req.languageId));
  if (moved.length === 0) {
    return output;
  }
  const protect = engineId === 'prettier' ? viaPrettierIgnore : viaBeautifyIgnore;
  const rejoined = await viaLineEnd(req, moved, format, protect);
  if (rejoined !== undefined && holds(before, rejoined, req.languageId)) {
    return rejoined;
  }
  const retried = await protect(req, moved, format);
  return retried !== undefined && holds(before, retried, req.languageId) ? retried : output;
}
