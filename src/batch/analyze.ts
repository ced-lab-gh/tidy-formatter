// The dry run of a batch, file by file, and the gate each file passes again just
// before the single write. PURE: opening and formatting are handed in.
import type { ComputedFormat } from '../pipeline/formatDocument';
import { evaluateApplyGate } from '../commands/previewFormat';
import { sanitizeDetail, type FormatStatus } from '../diagnostics/lastFormat';
import { isFailClosedDetail } from '../ignore/soukformatignore';

export interface BatchDocument {
  readonly version: number;
  getText(): string;
}

export type BatchKind = 'change' | 'clean' | 'skipped' | 'refused' | 'moved';

export interface BatchEntry<U = unknown> {
  readonly uri: U;
  /** Relative path, as shown. */
  readonly path: string;
  readonly kind: BatchKind;
  /** Never a byte of the file. */
  readonly reason?: string;
  /** For a 'change': what was read, what to write, and where they came from. */
  readonly input?: string;
  readonly output?: string;
  readonly version?: number;
  readonly document?: BatchDocument;
}

export interface AnalyzeDeps<U, D extends BatchDocument> {
  readonly open: (uri: U) => Promise<D>;
  readonly compute: (document: D, path: string) => Promise<ComputedFormat>;
}

const PARSER_DETAIL =
  /^(engine error|guard error|input did not parse|formatted output did not parse|could not verify JSX integrity)/;

/**
 * The reason a report may carry. A parser message names the token it choked on,
 * so only its family and its line:column are kept.
 */
function reportReason(status: FormatStatus, detail: string | undefined): string {
  if (status === 'config-error') return 'the options could not be read';
  // The detail of a plain exclusion is the absolute path of the ignore file.
  if (status === 'ignored-file' && !isFailClosedDetail(detail)) {
    return 'excluded by .soukformatignore';
  }
  if (status === 'ignored-marker') return 'excluded by a comment in the file';
  if (detail === undefined) return status.replace(/-/g, ' ');
  const family = PARSER_DETAIL.exec(detail)?.[0];
  if (family === undefined) return sanitizeDetail(detail);
  const position = /\(\d+:\d+\)/.exec(detail)?.[0];
  return position === undefined ? family : `${family} ${position}`;
}

function classify(result: ComputedFormat): { kind: BatchKind; reason?: string } {
  const { status, detail } = result;
  switch (status) {
    case 'applied':
      return { kind: 'change' };
    case 'already-tidy':
      return { kind: 'clean' };
    case 'guard-rejected':
    case 'engine-error':
    case 'restore-failed':
    case 'config-error':
      return { kind: 'refused', reason: reportReason(status, detail) };
    default:
      return { kind: 'skipped', reason: reportReason(status, detail) };
  }
}

/**
 * A byte the editor could not decode arrives as U+FFFD, and saving would write
 * that character over it. A batch edits files nobody has looked at, so such a
 * file is left alone (one that really holds U+FFFD is left alone too).
 */
export const UNDECODABLE_REASON = 'has undecodable characters (check files.encoding)';

/**
 * Format every file in memory, one at a time, yielding between files so the host
 * stays responsive. Undefined once cancelled: a half analysis is never acted on.
 */
export async function analyzeFiles<U, D extends BatchDocument>(
  files: readonly { readonly uri: U; readonly path: string }[],
  deps: AnalyzeDeps<U, D>,
  token: { readonly isCancellationRequested: boolean },
  onFile?: (path: string) => void
): Promise<BatchEntry<U>[] | undefined> {
  const entries: BatchEntry<U>[] = [];
  for (const { uri, path } of files) {
    // Yield before each file, so a cancel click can be seen.
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (token.isCancellationRequested) return undefined;
    onFile?.(path);
    try {
      const document = await deps.open(uri);
      const input = document.getText();
      if (input.includes('\uFFFD')) {
        entries.push({ uri, path, kind: 'refused', reason: UNDECODABLE_REASON });
        continue;
      }
      const version = document.version;
      const result = await deps.compute(document, path);
      if (result.status === 'cancelled') return undefined;
      const verdict = classify(result);
      entries.push({
        uri,
        path,
        ...verdict,
        ...(verdict.kind === 'change'
          ? { input, version, document, output: result.output }
          : {})
      });
    } catch {
      // The message of a failed read or parse can quote the file: a fixed one.
      entries.push({ uri, path, kind: 'refused', reason: 'could not be read' });
    }
  }
  return token.isCancellationRequested ? undefined : entries;
}

/**
 * May this file still be written? `current` is the document as it stands now. The
 * host may have closed and reopened it, which restarts its version counter: the
 * text alone then decides.
 */
export function stillAsAnalysed(entry: BatchEntry, current: BatchDocument): boolean {
  return (
    entry.input !== undefined &&
    evaluateApplyGate({
      previewVersion: current === entry.document ? entry.version : current.version,
      currentVersion: current.version,
      previewInput: entry.input,
      currentText: current.getText()
    }).ok
  );
}
