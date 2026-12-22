// What a batch run says: the recap, the messages and the Markdown report. PURE.
import type { BatchEntry, BatchKind } from './analyze';

export type BatchCounts = Readonly<Record<BatchKind, number>>;

/** Paths listed in the recap before "and N more". */
const RECAP_PATHS = 10;

export function countEntries(entries: readonly BatchEntry[]): BatchCounts {
  const of = (kind: BatchKind): number => entries.filter((e) => e.kind === kind).length;
  return {
    change: of('change'),
    clean: of('clean'),
    skipped: of('skipped'),
    refused: of('refused'),
    moved: of('moved')
  };
}

export function files(count: number): string {
  return `${count} ${count === 1 ? 'file' : 'files'}`;
}

export function checkMessage(c: BatchCounts): string {
  return (
    `Tidy check: ${files(c.change)} ${c.change === 1 ? 'needs' : 'need'} formatting, ` +
    `${c.clean} ${c.clean === 1 ? 'is' : 'are'} clean, ${c.skipped} skipped, ${c.refused} refused.`
  );
}

export function nothingMessage(c: BatchCounts): string {
  return `Tidy: nothing to format. ${c.clean} already formatted, ${c.skipped} skipped, ${c.refused} refused.`;
}

export function recapTitle(count: number): string {
  return `Format ${files(count)} with Tidy?`;
}

export function recapDetail(
  c: BatchCounts,
  paths: readonly string[],
  unsaved: number
): string {
  const more = paths.length - RECAP_PATHS;
  return [
    `${c.change} to format`,
    `${c.clean} already formatted`,
    `${c.skipped} skipped (ignored, disabled, too large, unsupported)`,
    `${c.refused} refused (not proven equivalent, or could not be read)`,
    '',
    'Files are edited, not saved: review them, then save.',
    'Saving runs your own on-save settings.',
    ...(unsaved > 0 ? [`${unsaved} of them already have unsaved changes.`] : []),
    '',
    ...paths.slice(0, RECAP_PATHS).map(oneLine),
    ...(more > 0 ? [`and ${more} more`] : [])
  ].join('\n');
}

/** A path on one line: a file name may hold line breaks on some systems. */
function oneLine(path: string): string {
  return path.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, '?');
}

/** A Markdown code span that shows the path as it is, backticks included. */
function codeSpan(path: string): string {
  const runs: readonly string[] = path.match(/`+/g) ?? [];
  let fence = '`';
  while (runs.includes(fence)) fence += '`';
  // A span that starts or ends with a backtick needs one space on each side.
  const pad = path.startsWith('`') || path.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${oneLine(path)}${pad}${fence}`;
}

export type ReportMode = 'check' | 'preview' | 'formatted';

const CHANGE_HEADINGS: Readonly<Record<ReportMode, string>> = {
  check: 'Needs formatting',
  preview: 'To format',
  formatted: 'Formatted'
};

/** Path, status (the section) and reason. Never anything of a file's content. */
export function buildReport(entries: readonly BatchEntry[], mode: ReportMode): string {
  const sections: readonly (readonly [BatchKind, string])[] = [
    ['change', CHANGE_HEADINGS[mode]],
    ['moved', 'Changed during the check'],
    ['refused', 'Refused'],
    ['skipped', 'Skipped'],
    ['clean', 'Already formatted']
  ];
  const body = sections.flatMap(([kind, heading]) => {
    const listed = entries.filter((e) => e.kind === kind);
    if (listed.length === 0) return [];
    return [
      '',
      `## ${heading} (${listed.length})`,
      '',
      ...listed.map((e) => `- ${codeSpan(e.path)}${e.reason ? `: ${e.reason}` : ''}`)
    ];
  });
  const title = mode === 'check' ? '# Tidy check' : '# Tidy format report';
  return [title, ...body, ''].join('\n');
}
