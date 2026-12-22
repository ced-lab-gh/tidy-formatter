// The base indentation of a SELECTION: every printer is handed the selected text
// alone and prints it from column 0, so the indentation of the block it sits in
// has to be given back. js-beautify takes it as `indent_level`; Prettier and the
// JSON printer are re-indented here. Only layout is added, never inside a token,
// and the equivalence guard still judges the result. PURE and vscode-free.
import { findPrettierIgnoredNodes, parseDocument } from '../engine/prettierIgnore';
import type { LangId } from '../types';

/**
 * The leading blanks of the line holding the first non-blank character of the
 * selection, or '' when the selection holds none.
 */
export function baseIndentOf(text: string, start: number, end: number): string {
  let first = start;
  while (first < end && /\s/.test(text[first])) {
    first += 1;
  }
  if (first >= end) {
    return '';
  }
  let lineStart = first;
  while (lineStart > 0 && text[lineStart - 1] !== '\n' && text[lineStart - 1] !== '\r') {
    lineStart -= 1;
  }
  return /^[ \t]*/.exec(text.slice(lineStart, first))?.[0] ?? '';
}

/** A span a line start must not fall into: [from, to], both ends excluded. */
type Verbatim = readonly [number, number];

/**
 * Comments and strings of a stylesheet or a JSON text, in one linear read. An
 * unquoted url() is read whole (and ignored): its `//` opens no comment.
 */
const CSS_OR_JSON_TOKEN =
  /"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|\/\*[\s\S]*?\*\/|url\([^"'()\r\n]*\)/gi;
/** The same, for the languages that also have `//` comments. */
const TOKEN_WITH_LINE_COMMENT = new RegExp(`${CSS_OR_JSON_TOKEN.source}|//[^\\r\\n]*`, 'gi');
const LINE_COMMENT_LANGS: ReadonlySet<LangId> = new Set<LangId>(['scss', 'less', 'json', 'jsonc']);

const JS_FAMILY: ReadonlySet<LangId> = new Set<LangId>([
  'javascript',
  'javascriptreact',
  'typescript',
  'typescriptreact'
]);

/** Prettier re-aligns a block comment only when every line of it starts with '*'. */
function isRealigned(comment: string): boolean {
  return comment
    .split(/\r\n|\r|\n/)
    .slice(1)
    .every((line) => line.trim().startsWith('*'));
}

/** The spans of `printed` whose lines are the source's own bytes. */
function verbatimSpans(languageId: LangId, printed: string): Verbatim[] | undefined {
  if (!JS_FAMILY.has(languageId)) {
    const token = LINE_COMMENT_LANGS.has(languageId) ? TOKEN_WITH_LINE_COMMENT : CSS_OR_JSON_TOKEN;
    return Array.from(printed.matchAll(token))
      .filter((match) => !/^url/i.test(match[0]))
      .map((match) => [match.index, match.index + match[0].length] as const);
  }
  const parsed = parseDocument(languageId, printed);
  const ignored = findPrettierIgnoredNodes(languageId, printed);
  if (parsed === undefined || ignored === undefined) {
    return undefined;
  }
  const spans: Verbatim[] = ignored.map((node) => [node.nodeStart, node.nodeEnd]);
  for (const comment of parsed.comments) {
    if (!isRealigned(printed.slice(comment.start, comment.end))) {
      spans.push([comment.start, comment.end]);
    }
  }
  const pending: unknown[] = [parsed.program];
  while (pending.length > 0) {
    const node = pending.pop() as Record<string, unknown> | null;
    if (node === null || typeof node !== 'object') {
      continue;
    }
    const { type, start, end } = node as { type?: unknown; start?: number; end?: number };
    if (start !== undefined && end !== undefined) {
      // A template piece may end right after a line break: that line start is
      // still inside the string, hence end + 1.
      if (type === 'TemplateElement') spans.push([start, end + 1]);
      if (type === 'StringLiteral' || type === 'DirectiveLiteral') spans.push([start, end]);
    }
    for (const key of Object.keys(node)) {
      if (key !== 'comments' && !key.endsWith('Comments') && key !== 'extra') {
        pending.push(node[key]);
      }
    }
  }
  return spans;
}

/**
 * `printed` with `indent` in front of every line but the first, blank lines and
 * lines that start inside a verbatim span excepted. Returned unchanged when it
 * cannot be read, since which lines are safe to move is then unknown.
 */
export function reindent(languageId: LangId, printed: string, indent: string): string {
  if (indent === '') {
    return printed;
  }
  const spans = verbatimSpans(languageId, printed);
  if (spans === undefined) {
    return printed;
  }
  return printed.replace(/(\r\n|\r|\n)(?=[^\r\n])/g, (eol: string, _: string, at: number) => {
    const lineStart = at + eol.length;
    return spans.some(([from, to]) => from < lineStart && lineStart < to)
      ? eol
      : eol + indent;
  });
}
