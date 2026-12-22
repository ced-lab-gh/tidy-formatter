// The whole format chain of one document, or one selection of it, WITHOUT any of
// its surfaces: no toast, no record, no channel line, no edit. The provider
// (providers/formattingProvider.ts, whose header documents the steps), Preview
// Format and any batch use call computeFormat and decide what to do with the
// answer. It needs no open editor: a document, indentation options and a token.
import type * as vscode from 'vscode';
import { Range, workspace } from 'vscode';
import type { FormatOutcome, FormatRequest, LangId, ResolvedOptions } from '../types';
import { SUPPORTED_LANG_IDS } from '../types';
import {
  dispatchFormat,
  pickEngine,
  resolveEngineIdForSource,
  dispatchCssFallback,
  CSS_FALLBACK_LANGS
} from '../engine/dispatcher';
import { guard } from '../safety/guard';
import { readResolvedOptions, readSizeLimit } from '../config/vscodeConfig';
import { describeSizeLimit, type EffectiveSizeLimit } from '../config/sizeLimit';
import { scanMarkers } from '../ignore/markers';
import {
  buildMaskPlan,
  engineSpanFor,
  engineTextFor,
  type EngineMask
} from '../engine/maskPlan';
import {
  JS_BEAUTIFY_ENGINE_ID,
  JSON_ENGINE_ID,
  reportedEngineIdFor
} from '../engine/jsbeautify';
import { cutsThroughMarkup, withSliceEdges } from '../engine/sliceEdges';
import {
  checkSelectionAgainstPrettierIgnore,
  isPrettierIgnoreLanguage,
  widenSelectionOverIgnored,
  type CoveredSpan,
  type SelectionIgnoreCheck
} from '../engine/prettierIgnore';
import { resolveDocumentIgnore } from '../ignore/ignoreGate';
import { ignoreRecordDetail } from '../ignore/soukformatignore';
import type { FormatStatus, FormatScope } from '../diagnostics/lastFormat';
import { baseIndentOf, reindent } from './baseIndent';

/**
 * Reason recorded for that abort. A CONSTANT, because both the status mapping
 * and the message choice key off it: prefix-matched exactly like the engine /
 * guard / restore reasons that runFormat produces.
 */
export const TAG_SPLIT_REASON = 'selection boundary inside a tag';

/**
 * Reason recorded for that refusal. A CONSTANT for the same two reasons as
 * TAG_SPLIT_REASON: the status mapping and the message choice both prefix-match
 * it. It is also what "Explain last format" prints after "Detail:", so it reads
 * as a sentence fragment.
 */
export const IGNORE_OUTSIDE_SELECTION_REASON =
  'the selection covers code protected by a prettier-ignore comment outside it';

/**
 * Notice for the one case where the refusal could not be decided: the document
 * mentions `prettier-ignore` but the check could not read it (the file would not
 * parse as a whole, or the parser could not be loaded), so which node a comment
 * governs is unknown. The format proceeds exactly as it did before this rule
 * existed, and the user is told rather than left guessing. The check reads the
 * document with the equivalence guard's own parser settings and only runs once
 * the guard has accepted the write, so this is a fail-safe that should stay
 * silent in practice. One line, plain ASCII, content-free.
 */
export const IGNORE_UNCHECKED_NOTICE =
  'a prettier-ignore comment in this file could not be checked, so the selection was formatted as before';

/** The id the dispatcher reports for the Prettier engine (PrettierEngine.id). */
const PRETTIER_ENGINE_ID = 'prettier';

/** What a selection needs to know about the document around it. */
interface SelectionFrame {
  readonly documentText: string;
  readonly baseIndent: string;
}

/** Above this size a format takes long enough to be announced first. */
export const LONG_FORMAT_BYTES = 256 * 1024;

/** What one attempt concluded, for whoever has to show or write it. */
export interface ComputedFormat {
  readonly status: FormatStatus;
  readonly languageId: string;
  readonly scope: FormatScope;
  /** The span of the document `output` replaces. */
  readonly startOffset: number;
  readonly endOffset: number;
  /** The text to write, present only when status is 'applied'. */
  readonly output?: string;
  readonly engineId?: string;
  /** For an abort, its reason. Content-free, sanitized again by the record. */
  readonly detail?: string;
  /** Content-free lines for the output channel, in order. */
  readonly notices: readonly string[];
  /** Present only when status is 'too-large'. */
  readonly sizeLimit?: EffectiveSizeLimit;
  /** 'ignored-file' because of a .soukformatrc that could not be fully evaluated. */
  readonly configFailClosed?: boolean;
  /** Declined before any engine ran: no protected-span plan could be built. */
  readonly maskRefused?: boolean;
}

const SUPPORTED_LANGUAGE_SET: ReadonlySet<string> = new Set(SUPPORTED_LANG_IDS);

/**
 * Narrow a raw VS Code languageId to a supported LangId, or return undefined if
 * Tidy does not handle it. Never trust the document's languageId blindly.
 */
function toSupportedLangId(languageId: string): LangId | undefined {
  return SUPPORTED_LANGUAGE_SET.has(languageId)
    ? (languageId as LangId)
    : undefined;
}

/**
 * Read `tidy.<lang>.enable` (default true) for the given document/language. The
 * config is read scoped to the document so workspace/folder overrides apply.
 */
function isLanguageEnabled(
  document: vscode.TextDocument,
  languageId: LangId
): boolean {
  const config = workspace.getConfiguration('tidy', document.uri);
  return config.get<boolean>(`${languageId}.enable`, true);
}

/**
 * Best-effort byte size of the text using UTF-8 (matches on-disk encoding for
 * the common case and keeps the guard cheap : no document re-read).
 */
function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * First line of an error message only. Engine/parser errors (Prettier, babel, ...)
 * can embed a multi-line code frame containing the user's SOURCE after the first
 * line; we must never surface that in a stored/logged/displayed record. The detail
 * is sanitized again downstream (sanitizeDetail); we also strip at the source.
 */
function firstLineOf(error: unknown): string {
  const message = error instanceof Error ? error.message : 'unknown error';
  return message.split('\n', 1)[0].trim();
}

/**
 * Turn the adapter id that will really print into the id to SHOW the user: the
 * js-beautify adapter routes json/jsonc to the jsonc-parser printer, so its
 * adapter id would name a library that never ran. Reporting only: routing still
 * compares the adapter's own `id`.
 */
function displayNameForEngine(engineId: string, languageId: LangId): string {
  return engineId === JS_BEAUTIFY_ENGINE_ID
    ? reportedEngineIdFor(languageId)
    : engineId;
}

/**
 * The engine id to SHOW the user for a language AND the exact source the engine
 * will be handed.
 *
 * Content matters: `pickEngine` is content-blind and always answers js-beautify
 * for `javascript`, but a .js file containing JSX is re-routed to Prettier by
 * the dispatcher, so the status bar, the output channel and "Explain Last
 * Format" all named an engine that did not run. `resolveEngineIdForSource` is
 * the dispatcher's OWN routing answer, so the reported name and the printer that
 * really runs cannot drift.
 *
 * `code` must be the very text handed to the engine (masked text for a masked
 * format, the selection for a selection): the dispatcher routes on that string,
 * so reporting from anything else would re-open the same gap.
 *
 * Known cost, accepted deliberately: for a .js whose content must be inspected,
 * the JSX detector's parse runs here and again inside dispatchFormat (measured
 * at ~12-21 % on top of a JSX .js format, and at nothing at all for every other
 * language, where the answer is O(1)). Naming an engine that did not run is the
 * worse defect of the two. Removing the second parse means memoising the
 * detection inside the dispatcher, which owns that routing.
 */
function reportedEngineId(languageId: LangId, code: string): string {
  return displayNameForEngine(
    resolveEngineIdForSource(languageId, code),
    languageId
  );
}

/**
 * The engine id to SHOW when the source must NOT be inspected: the only caller
 * is the too-large branch, where Tidy has just declined to process the file
 * BECAUSE of its size. Routing a multi-megabyte file through the JSX detector's
 * full Babel parse there, purely to label a format that will not happen, would
 * spend exactly the work the size cap exists to refuse. No engine runs on that
 * path, so the language's default adapter is the honest answer.
 */
function reportedEngineIdForLanguage(languageId: LangId): string {
  return displayNameForEngine(pickEngine(languageId).id, languageId);
}

/**
 * The text surrounding the span being formatted, inside the document it lives
 * in. Empty on both sides for a whole-document format.
 *
 * This exists because a verdict must not depend on how much of the file the user
 * happened to select. `htmlShape` starts its walk with "not inside a verbatim
 * element", which is true of a document root and FALSE of a selection sitting
 * inside <pre>, <textarea> or <pre><code>: judged as a context-free fragment,
 * a collapse of rendered whitespace looked like insignificant whitespace, the
 * guard said equivalent, and the edit was applied. The very same textual change
 * was correctly rejected when the whole document was formatted.
 *
 * Splicing the candidate back into its document before the guard runs restores
 * the context the ancestors provide, so document scope and selection scope ask
 * the guard the SAME question and can only get the same answer. It is never
 * weaker than the fragment comparison: the fragment's own tree is still fully
 * compared, with the ancestors added on top.
 */
interface GuardContext {
  readonly prefix: string;
  readonly suffix: string;
}

/** Context of a whole-document format: the span already IS the document. */
const WHOLE_DOCUMENT_CONTEXT: GuardContext = { prefix: '', suffix: '' };

/** Place a candidate span back into the document it will be written into. */
function inDocumentContext(context: GuardContext, span: string): string {
  return context.prefix + span + context.suffix;
}

/**
 * Give a SELECTION back its own leading and trailing whitespace runs, byte for
 * byte, before anything else looks at the candidate.
 *
 * Every printer trims the edges of the slice it is handed. At document scope
 * that is the file's own edges, and the final-newline policy governs them. At
 * selection scope the bytes on either side of the slice stay in the buffer, so
 * a trimmed edge silently JOINS the slice to its neighbour:
 *
 *   DOC  "<p>hello <b>x</b> \n<i>y</i></p>"   selection [0,19)
 *   the engine prints "<p>hello <b>x</b>", the splice writes
 *   "<p>hello <b>x</b><i>y</i></p>", which RENDERS "hello x y" -> "hello xy".
 *
 * The guard cannot catch that and must not be asked to: a whitespace-only text
 * node between two inline elements is exactly what it normalises away, so it
 * says "equivalent" and the edit is applied (defect G3-4). Teaching the guard to
 * care would mean giving it a render model (inline vs block); stopping the
 * provider from handing it a trimmed slice closes the reachable path instead.
 * The same trim is what let a selection whose last character is a line break
 * drift without bound (defect M3-3).
 *
 * This runs AFTER the mask restore, so it works in the CALLER's coordinate
 * space and never the engine's: it composes with engineSpanFor untouched, and a
 * selection that starts or ends inside a protected span already has its
 * protected bytes back in place when the edges are re-attached. It is
 * idempotent, so an engine that already obeys the rule (the js-beautify range
 * branch does) passes through unchanged, while every other printer on this seam
 * -- the Prettier path and the ADD-01 postcss fallback -- is held to it too.
 *
 * Applied to a whole document it would fight the final-newline policy, so it is
 * deliberately scoped to a selection.
 *
 * The RESOLVED endOfLine and the two document halves travel with the call. An
 * explicit `files.eol` is the user saying what every line ending in the span
 * should be, including the ones in a restored edge; leaving those verbatim while
 * the engine converted the interior is what made a full-span Format Selection
 * write a MIXED slice (C-04's shape). The halves let the rule leave a line
 * ending that straddles the boundary alone. Both decisions live in
 * src/engine/sliceEdges.ts; this seam only supplies the facts.
 *
 * THE MASK'S PROTECTED SPANS TRAVEL WITH IT TOO, and they are the third fact.
 * This runs after the restore, so an edge run can contain bytes the mask just
 * handed back VERBATIM from an ignore region, a front matter block or a template
 * island; normalising those to an explicit `files.eol` rewrote line endings
 * INSIDE a protected span, which README and CHANGELOG both promise never
 * happens. It changed no meaning, so the guard accepted it and nothing else
 * could have caught it. The spans are in the input's own coordinate space,
 * which is the space this seam works in (see EngineMask.protectedSpans).
 */
function honourSliceEdges(
  scope: FormatScope,
  input: string,
  output: string,
  options: ResolvedOptions,
  guardContext: GuardContext,
  mask: EngineMask | undefined
): string {
  return scope === 'selection'
    ? withSliceEdges(input, output, {
        endOfLine: options.endOfLine,
        before: guardContext.prefix,
        after: guardContext.suffix,
        protectedSpans: mask?.protectedSpans
      })
    : output;
}

/** Combine two content-free details into one single-line string. */
function joinDetail(
  first: string | undefined,
  second: string | undefined
): string | undefined {
  if (first === undefined) return second;
  if (second === undefined) return first;
  return `${first}; ${second}`;
}

/**
 * Map an aborted FormatOutcome's reason (produced in runFormat, this file) to a
 * FormatStatus. Kept beside runFormat so the two never drift.
 */
function statusFromReason(reason: string): FormatStatus {
  // No engine ran and no guard verdict exists, which is what 'engine-error'
  // means for every consumer of the record; the toast above says the precise
  // thing, and the recorded detail names the reason. No new FormatStatus, so the
  // Explain command's exhaustive switch keeps compiling.
  if (reason.startsWith(TAG_SPLIT_REASON)) return 'engine-error';
  // Same family as the tag split: a refusal the provider decided itself, so no
  // guard verdict is being reported. No new FormatStatus either.
  if (reason.startsWith(IGNORE_OUTSIDE_SELECTION_REASON)) return 'engine-error';
  if (reason.startsWith('engine error')) return 'engine-error';
  if (reason.startsWith('guard error')) return 'engine-error';
  if (reason.startsWith('ignore-region restore failed')) return 'restore-failed';
  // Template-island collision (pre-engine) and island restore failure (ADD-02):
  // both are "a protected span could not be guaranteed verbatim", the exact
  // meaning of the existing 'restore-failed' status. No new FormatStatus, so the
  // Explain command's exhaustive switch keeps compiling.
  if (reason.startsWith('template-island')) return 'restore-failed';
  return 'guard-rejected';
}

/**
 * Run the full safe format pipeline for a given input span and return a
 * FormatOutcome. Pure orchestration over the 'vscode'-free modules; the caller
 * translates the outcome into VS Code edits / notifications.
 *
 * `input` is the ORIGINAL span text and is always what the safety guard compares
 * the final output against. When `mask` is provided, the engine instead formats
 * `mask.engineInput` (with ignore regions replaced by placeholders) and the
 * output is restored verbatim via `mask.restore` BEFORE the guard runs : so a
 * region splice can never apply a non-equivalent or non-parsable result.
 *
 * `scope` decides whether the engine is given a RANGE. A selection is formatted
 * as a range covering the whole engine-facing text (which keeps the engines'
 * "not the end of the document" rules, e.g. no final-newline policy). Both the
 * text and the range are derived HERE from the same (input, mask) pair, so the
 * engine can never be handed a range expressed in a different string's
 * coordinate space (see engineSpanFor).
 *
 * `guardContext` carries the text on either side of the span inside the real
 * document, so the guard judges the EDIT in the document it lands in rather than
 * an out-of-context fragment (see GuardContext). It is empty for a whole
 * document, where the span already is the document.
 *
 * Never throws: any engine/guard failure is captured and reported as a
 * non-applied outcome so VS Code leaves the file untouched.
 */
async function runFormat(
  languageId: LangId,
  input: string,
  options: ResolvedOptions,
  scope: FormatScope,
  token: vscode.CancellationToken,
  guardContext: GuardContext,
  mask?: EngineMask,
  frame?: SelectionFrame
): Promise<FormatOutcome> {
  // The reported name is derived from the very text the dispatcher routes on
  // (the whole document for a selection), never from the language alone.
  const engineText = engineTextFor(input, mask);
  const engineId = reportedEngineId(languageId, frame?.documentText ?? engineText);

  if (token.isCancellationRequested) {
    return { applied: false, aborted: true, reason: 'cancelled', engineId };
  }

  const range =
    scope === 'selection' ? engineSpanFor(input, mask) : undefined;

  const request: FormatRequest = {
    languageId,
    code: engineText,
    options,
    range,
    routingSource: frame?.documentText,
    baseIndent: frame?.baseIndent
  };

  let rawOutput: string;
  try {
    rawOutput = await dispatchFormat(request);
  } catch (error: unknown) {
    return {
      applied: false,
      aborted: true,
      reason: `engine error: ${firstLineOf(error)}`,
      engineId
    };
  }

  if (token.isCancellationRequested) {
    return { applied: false, aborted: true, reason: 'cancelled', engineId };
  }

  // These two printers start a selection at column 0 (js-beautify is given an
  // indent level instead). Before the restore, so protected bytes never move.
  if (frame && (engineId === PRETTIER_ENGINE_ID || engineId === JSON_ENGINE_ID)) {
    rawOutput = reindent(languageId, rawOutput, frame.baseIndent);
  }

  // Restore protected spans verbatim (template islands first, then ignore
  // regions). A failed restore (placeholder dropped or duplicated by the engine)
  // is fail-safe: abort so the file is left intact.
  let output = rawOutput;
  if (mask) {
    const restored = mask.restore(rawOutput);
    if (!restored.ok) {
      return {
        applied: false,
        aborted: true,
        reason: restored.reason,
        engineId
      };
    }
    output = restored.text;
  }

  // A range format may reprint the slice's CONTENT, never the slice's own edge
  // whitespace. Applied here, before the no-op check and before the guard, so
  // the guard judges exactly the bytes that would be written. The mask travels
  // with the call so the rule can tell the slice's own whitespace from bytes the
  // restore above put back verbatim.
  output = honourSliceEdges(scope, input, output, options, guardContext, mask);

  // No textual change: nothing to apply, but this is a success (not an abort).
  if (output === input) {
    return { applied: false, output, engineId };
  }

  // Yield once so the cancellation RPC macrotask can be processed, THEN check
  // the token: on the synchronous engine path the await continuation is a
  // microtask, so without this yield isCancellationRequested can never turn
  // true before the CPU-bound guard runs. On a 5-10 MB JSON document the guard
  // is the second largest cost after the engine; skipping it on cancel keeps
  // the extension host responsive. Cancelling here writes NOTHING: without an
  // `equivalent` verdict no edit is ever produced (see outcomeToEdits).
  await new Promise<void>((resolve) => setImmediate(resolve));
  if (token.isCancellationRequested) {
    return { applied: false, aborted: true, reason: 'cancelled', engineId };
  }

  // Safety guard: never apply output that is not semantically equivalent to the
  // ORIGINAL input (modulo whitespace/style). This is the product's core promise,
  // and it validates the restored output : corruption is therefore impossible.
  // Both sides are put back into the surrounding document first, so a selection
  // is judged with the ancestors it really sits under (GuardContext).
  let verdict;
  try {
    verdict = guard.check(
      languageId,
      inDocumentContext(guardContext, input),
      inDocumentContext(guardContext, output)
    );
  } catch (error: unknown) {
    return {
      applied: false,
      aborted: true,
      reason: `guard error: ${firstLineOf(error)}`,
      engineId
    };
  }

  if (!verdict.equivalent) {
    const primaryReason =
      verdict.reason ?? 'output not semantically equivalent to input';
    // ADD-01: ONE independent second chance for the CSS family, still fully
    // under the guard. Any fallback failure keeps the primary rejection
    // untouched, so today's behaviour is the worst case, never worse.
    const fallback = await tryCssFallback(
      languageId,
      input,
      options,
      scope,
      token,
      guardContext,
      mask,
      frame
    );
    if (fallback) {
      return fallback;
    }
    return {
      applied: false,
      aborted: true,
      reason: primaryReason,
      engineId
    };
  }

  return { applied: true, output, engineId };
}

/**
 * Second-chance format for the CSS family (ADD-01): called ONLY after the guard
 * rejected the js-beautify candidate. Re-runs the SAME (possibly masked) input
 * through the Prettier postcss engine, restores protected spans verbatim, and
 * re-runs the guard on the result. The guard therefore stays the single final
 * judge on BOTH candidates.
 *
 * Return contract:
 *  - applied outcome (engineId 'prettier', detail 'fallback-postcss') when the
 *    guard accepted a CHANGED second candidate;
 *  - no-op success outcome when the second candidate is byte-identical to the
 *    input (the file already IS the fallback engine's canonical form; this keeps
 *    the pipeline idempotent: formatting a fallback-formatted file again is a
 *    clean 'already-tidy', not a warning toast);
 *  - cancelled outcome when the token fired around the second pass;
 *  - undefined for EVERY other failure (engine error, restore failure, guard
 *    rejection, guard exception): the caller keeps the primary guard-rejected
 *    outcome with its original reason.
 */
async function tryCssFallback(
  languageId: LangId,
  input: string,
  options: ResolvedOptions,
  scope: FormatScope,
  token: vscode.CancellationToken,
  guardContext: GuardContext,
  mask?: EngineMask,
  frame?: SelectionFrame
): Promise<FormatOutcome | undefined> {
  if (!CSS_FALLBACK_LANGS.has(languageId)) {
    return undefined;
  }
  if (token.isCancellationRequested) {
    return {
      applied: false,
      aborted: true,
      reason: 'cancelled',
      engineId: 'prettier'
    };
  }

  let rawOutput: string;
  try {
    // Same coordinate-space rule as runFormat: the range is derived from the
    // very text handed to the fallback engine, never from the caller's input.
    rawOutput = await dispatchCssFallback({
      languageId,
      code: engineTextFor(input, mask),
      options,
      range: scope === 'selection' ? engineSpanFor(input, mask) : undefined,
      baseIndent: frame?.baseIndent
    });
  } catch {
    return undefined;
  }
  if (frame) {
    rawOutput = reindent(languageId, rawOutput, frame.baseIndent);
  }

  if (token.isCancellationRequested) {
    return {
      applied: false,
      aborted: true,
      reason: 'cancelled',
      engineId: 'prettier'
    };
  }

  let output = rawOutput;
  if (mask) {
    const restored = mask.restore(rawOutput);
    if (!restored.ok) {
      return undefined;
    }
    output = restored.text;
  }

  // Same edge rule as the primary candidate, mask included: the second chance is
  // held to the promise the first one is held to, never a laxer one.
  output = honourSliceEdges(scope, input, output, options, guardContext, mask);

  if (output === input) {
    return {
      applied: false,
      output,
      engineId: 'prettier',
      detail: 'fallback-postcss'
    };
  }

  let verdict;
  try {
    // Same document context as the primary check: the second candidate is asked
    // exactly the same question, never a laxer one.
    verdict = guard.check(
      languageId,
      inDocumentContext(guardContext, input),
      inDocumentContext(guardContext, output)
    );
  } catch {
    return undefined;
  }
  if (!verdict.equivalent) {
    return undefined;
  }

  return {
    applied: true,
    output,
    engineId: 'prettier',
    detail: 'fallback-postcss'
  };
}

/**
 * M3-1: would this SELECTION write over a node that a `// prettier-ignore`
 * comment outside it protects? Asked only when the answer can matter: a
 * selection, on the JS family, printed by Prettier, and only for a format that
 * would really WRITE (a no-op writes nothing to lose, an abort already has its own
 * reason), so every other attempt pays nothing and behaves exactly as before. The
 * engine id is the one the outcome carries, i.e. the printer that really ran on
 * the selected text (a .js is on Prettier only when that text holds JSX).
 *
 * A node the mask layer puts back byte for byte is not exposed, so the spans the
 * mask protects are handed over, moved into document coordinates (only a .js
 * selection has a mask on the Prettier path: it masks the marker line and the
 * first line of the node it marks).
 *
 * The check parses the whole document once and only when it mentions the
 * directive (see engine/prettierIgnore.ts). Anything that stops it from looking,
 * a chunk that cannot load included, is answered "unchecked", never "safe": the
 * caller then reports it instead of staying silent.
 */
function checkPrettierIgnoreExposure(
  scope: FormatScope,
  languageId: LangId,
  outcome: FormatOutcome,
  documentText: string,
  startOffset: number,
  endOffset: number,
  mask: EngineMask | undefined
): SelectionIgnoreCheck {
  if (
    scope !== 'selection' ||
    !outcome.applied ||
    outcome.engineId !== PRETTIER_ENGINE_ID ||
    !isPrettierIgnoreLanguage(languageId)
  ) {
    return 'safe';
  }
  const covered: CoveredSpan[] = (mask?.protectedSpans ?? []).map((span) => ({
    start: span.start + startOffset,
    end: span.end + startOffset
  }));
  try {
    return checkSelectionAgainstPrettierIgnore(
      languageId,
      documentText,
      startOffset,
      endOffset,
      covered
    );
  } catch {
    return 'unchecked';
  }
}

/** Turn a pipeline outcome into the answer computeFormat gives. */
function toComputed(
  languageId: LangId,
  scope: FormatScope,
  startOffset: number,
  endOffset: number,
  outcome: FormatOutcome,
  notices: readonly string[]
): ComputedFormat {
  const base = { languageId, scope, startOffset, endOffset, notices };
  if (outcome.applied && typeof outcome.output === 'string') {
    return {
      ...base,
      status: 'applied',
      output: outcome.output,
      engineId: outcome.engineId,
      detail: outcome.detail
    };
  }
  if (outcome.aborted) {
    const engineId = outcome.engineId ?? 'unknown';
    const reason = outcome.reason ?? 'aborted';
    return reason === 'cancelled'
      ? { ...base, status: 'cancelled', engineId }
      : { ...base, status: statusFromReason(reason), engineId, detail: reason };
  }
  // No-op: the engine produced output identical to the input.
  return {
    ...base,
    status: 'already-tidy',
    engineId: outcome.engineId,
    detail: outcome.detail
  };
}

/**
 * Run the whole chain: enable and size gates, ignore layer, options, masks,
 * engine, CSS fallback, guard and edge rules. `range` formats a selection.
 * Writes nothing and records nothing. `onLongFormat` is told the size of a
 * large document just before its format starts.
 */
export async function computeFormat(
  document: vscode.TextDocument,
  formattingOptions: vscode.FormattingOptions,
  token: vscode.CancellationToken,
  range?: vscode.Range,
  onLongFormat?: (bytes: number) => void
): Promise<ComputedFormat> {
  const result = await computeSpan(
    document,
    formattingOptions,
    token,
    range,
    onLongFormat
  );
  if (range === undefined || result.detail !== IGNORE_OUTSIDE_SELECTION_REASON) {
    return result;
  }
  return (
    (await computeWidened(document, formattingOptions, token, range, result)) ??
    result
  );
}

/**
 * A selection a prettier-ignore directive outside it would be lost on, formatted
 * again with the directive taken in. Undefined (the refusal stands) unless that
 * succeeds and every byte added around the selection comes back verbatim.
 */
async function computeWidened(
  document: vscode.TextDocument,
  formattingOptions: vscode.FormattingOptions,
  token: vscode.CancellationToken,
  range: vscode.Range,
  refused: ComputedFormat
): Promise<ComputedFormat | undefined> {
  const text = document.getText();
  const start = document.offsetAt(range.start);
  const end = document.offsetAt(range.end);
  const wide = widenSelectionOverIgnored(
    refused.languageId as LangId,
    text,
    start,
    end
  );
  if (wide === undefined) {
    return undefined;
  }
  const retry = await computeSpan(
    document,
    formattingOptions,
    token,
    new Range(document.positionAt(wide.start), document.positionAt(wide.end))
  );
  if (retry.status === 'already-tidy' || retry.status === 'cancelled') {
    return retry;
  }
  return retry.status === 'applied' &&
    retry.output?.startsWith(text.slice(wide.start, start)) &&
    retry.output.endsWith(text.slice(end, wide.end))
    ? retry
    : undefined;
}

async function computeSpan(
  document: vscode.TextDocument,
  formattingOptions: vscode.FormattingOptions,
  token: vscode.CancellationToken,
  range: vscode.Range | undefined,
  onLongFormat?: (bytes: number) => void
): Promise<ComputedFormat> {
  const scope: FormatScope = range ? 'selection' : 'document';

  // Every way out but the last one: nothing to write.
  const stop = (
    status: FormatStatus,
    extra?: Partial<ComputedFormat>
  ): ComputedFormat => ({
    status,
    languageId: document.languageId,
    scope,
    startOffset: 0,
    endOffset: 0,
    notices: [],
    ...extra
  });

  const languageId = toSupportedLangId(document.languageId);
  if (!languageId) {
    return stop('unsupported');
  }

  // Respect per-language opt-out: if disabled, behave as if not registered.
  if (!isLanguageEnabled(document, languageId)) {
    return stop('disabled');
  }

  if (token.isCancellationRequested) {
    return stop('cancelled');
  }

  // Size guard, resolved PER FAMILY and BEFORE any work proportional to the
  // document (ignore lookup, marker scan, engine, guard). json/jsonc get their
  // own, higher cap because their format path is linear and their guard is a
  // cheap value equality (see src/config/sizeLimit.ts). A rejected document
  // costs O(1) beyond getText().
  const fullText = document.getText();
  const sizeLimit = readSizeLimit(document, languageId);
  if (
    sizeLimit.limitBytes !== undefined &&
    byteLength(fullText) > sizeLimit.limitBytes
  ) {
    return stop('too-large', {
      engineId: reportedEngineIdForLanguage(languageId),
      detail: describeSizeLimit(sizeLimit),
      sizeLimit
    });
  }

  // Ignore layer (Axe 4) : consulted BEFORE any formatting work:
  //   (a) .soukformatignore matches this file -> Tidy does nothing here;
  //   (b) an in-source FILE-ignore marker (tidy-ignore-file / a head
  //       tidy-ignore / prettier-ignore) is present -> leave the file verbatim.
  // Both return [] so VS Code applies no edit and the file is byte-identical.
  // (REGION-level ignore is handled later, around the engine call, via masking.)
  // Capture the lookup so the record carries WHICH .soukformatignore excluded the
  // file: "Explain last format" turns that into a one-click "Open" action. Same
  // call, same position in the pipeline: the formatting decision is unchanged.
  const ignoreLookup = resolveDocumentIgnore(document);
  if (ignoreLookup.ignored) {
    return stop('ignored-file', { detail: ignoreRecordDetail(ignoreLookup) });
  }
  // ONE marker scan per attempt, over the WHOLE document: it answers the
  // file-level question here and is handed to the mask plan below, so a
  // selection sees the region markers that live outside it and no document is
  // ever scanned twice.
  const markerScan = scanMarkers(fullText, languageId);
  if (markerScan.ignoreFile) {
    return stop('ignored-marker');
  }
  let options: ResolvedOptions;
  try {
    options = readResolvedOptions(document, languageId, formattingOptions);
  } catch (error: unknown) {
    // Same content-free discipline as the engine/guard paths: keep the first line
    // only, so a multi-line payload can never reach the record or the channel.
    // Cannot safely format without resolved options: leave the file intact.
    return stop('config-error', { engineId: 'config', detail: firstLineOf(error) });
  }
  // A .soukformatrc whose overrides could not be fully evaluated may have given the
  // wrong options: nothing is formatted, and the reason is reported exactly like a
  // fail-closed .soukformatignore (history, Explain Last Format, status bar, channel).
  if (options.failClosed !== undefined) {
    return stop('ignored-file', {
      detail: options.failClosed,
      configFailClosed: true
    });
  }

  // Determine the input span and offsets. For range formatting we feed only the
  // selection to the engine and replace exactly that span.
  const startOffset = range ? document.offsetAt(range.start) : 0;
  const endOffset = range ? document.offsetAt(range.end) : fullText.length;
  const input = range ? document.getText(range) : fullText;

  // A one-line selection has no line ending of its own for the printer to keep,
  // and the lines it is about to gain must end like the document's.
  if (
    range !== undefined &&
    options.endOfLine === undefined &&
    !/[\r\n]/.test(input) &&
    fullText.includes('\r\n')
  ) {
    options = { ...options, endOfLine: 'crlf' };
  }

  // A selection whose boundary lands INSIDE A TAG is not a formattable unit, so
  // Tidy declines it here, before any engine or mask work, with zero edits and a
  // sentence that says which selection to make instead. Deliberate where it used
  // to be accidental: the guard rejected such a request only because the engine
  // had to repair the half tag it was handed, and restoring the slice's own edge
  // whitespace (step 5b) repairs it first, leaving a break between two adjacent
  // inline elements that the guard normalises away and therefore ACCEPTS.
  // Measured over four ordinary snippets, 14 of 10141 selections turned from a
  // rejection into a write that changed the rendered text. Scoped to HTML and to
  // a range: this is a statement about markup, and a whole document has no
  // boundary of its own to cut anything.
  // NOTE ON WHERE THIS IS DECIDED. The refusal is computed here but APPLIED
  // after the format, against the result: refusing up front was over-broad,
  // because most boundaries that land inside markup produce no edit at all.
  // Selecting the word "layout" inside an HTML comment, or an attribute VALUE,
  // cuts a tag by this test and used to be a silent no-op; refusing early turned
  // those into a warning toast whose sentence ("the selection cuts through a
  // tag") is not even accurate for a comment. Measured over an exhaustive
  // boundary sweep, 33 874 of 80 433 selections went from silent already-tidy to
  // a warning. Only a format that would really WRITE can carry the defect, so
  // only that one is refused.
  const cutsMarkup =
    range !== undefined &&
    languageId === 'html' &&
    cutsThroughMarkup(fullText, startOffset, endOffset);

  // Build the protect-and-restore plan:
  //   - in-source ignore REGIONS: the js-beautify path, BOTH scopes. The marker
  //     ranges come from the document scan above and are clipped to the span
  //     being formatted, so a selection is protected by the same mechanic as a
  //     whole document (a region opened above the selection still protects the
  //     part of it that reaches inside);
  //   - HTML TEMPLATE ISLANDS ({{ }}, {% %}, <% %>) and the head FRONT MATTER
  //     block: both scopes, because an engine reflow INSIDE an island is
  //     whitespace-only in a text node and therefore invisible to the guard
  //     (CFG-04). BOTH are located in the DOCUMENT and clipped to the span
  //     exactly like a region range: an island is only self-delimiting while
  //     both delimiters are visible, so a selection cutting between `<%` and
  //     `%>` used to find nothing and let the engine reflow the interior, and
  //     the guard accepted it. Passing `fullText` here is what makes the promise
  //     scope-invariant, so Format Selection and formatOnSaveMode
  //     "modifications" protect exactly what Format Document protects.
  // A placeholder collision means no clean restore can be guaranteed, so the
  // only safe move is to decline formatting entirely (zero edits, file intact).
  const plan = buildMaskPlan(languageId, input, scope, {
    markerScan,
    inputOffset: startOffset,
    documentText: fullText
  });

  // A tidy-ignore marker the active path cannot apply is reported, never passed
  // over in silence: the notice lands whatever the outcome below is, and the
  // same sentence is carried into the detail so "Explain Last Format" and "Show
  // Format History" repeat it.
  const planNotices =
    plan.unhonouredIgnore !== undefined ? [plan.unhonouredIgnore] : [];
  const conclude = (
    outcome: FormatOutcome,
    notices: readonly string[]
  ): ComputedFormat =>
    toComputed(languageId, scope, startOffset, endOffset, outcome, notices);

  if (plan.abortReason !== undefined) {
    const declined: FormatOutcome = {
      applied: false,
      aborted: true,
      reason: plan.abortReason,
      // The mask could not be built, so the engine text does not exist: the span
      // the user asked for is the closest honest basis for the routing answer.
      engineId: reportedEngineId(languageId, input)
    };
    return { ...conclude(declined, planNotices), maskRefused: true };
  }

  // A selection is judged inside its document, never as a free-standing fragment
  // (GuardContext). For a whole document both sides are empty, so the guard is
  // handed byte-for-byte what it was handed before.
  const guardContext: GuardContext =
    range === undefined
      ? WHOLE_DOCUMENT_CONTEXT
      : {
          prefix: fullText.slice(0, startOffset),
          suffix: fullText.slice(endOffset)
        };

  const bytes = byteLength(fullText);
  if (onLongFormat !== undefined && bytes > LONG_FORMAT_BYTES) {
    onLongFormat(bytes);
    // Let the announcement leave the host before the synchronous work.
    await new Promise<void>((resolve) => setImmediate(resolve));
  }

  const outcome = await runFormat(
    languageId,
    input,
    options,
    scope,
    token,
    guardContext,
    plan.mask,
    range === undefined
      ? undefined
      : {
          documentText: fullText,
          baseIndent: baseIndentOf(fullText, startOffset, endOffset)
        }
  );

  if (token.isCancellationRequested) {
    return stop('cancelled', {
      engineId: outcome.engineId,
      notices: planNotices
    });
  }

  // The selection covers a node that a prettier-ignore comment OUTSIDE it
  // protects, on the Prettier path, and the pipeline wants to write (M3-1). Same
  // discipline as the tag split: only a write is refused.
  const ignoreCheck = checkPrettierIgnoreExposure(
    scope,
    languageId,
    outcome,
    fullText,
    startOffset,
    endOffset,
    plan.mask
  );
  const uncheckedNotice =
    ignoreCheck === 'unchecked' ? IGNORE_UNCHECKED_NOTICE : undefined;

  // The selection cut through markup AND the pipeline wants to write: that is
  // the only shape that carries the defect this rule exists for, so it is the
  // only one refused. A no-op stays a silent no-op and an abort keeps its own,
  // more specific reason. The prettier-ignore refusal follows the same rule (the
  // two never overlap: one is HTML, the other the JS family). New object, never a
  // mutation.
  const refusalReason: string | undefined =
    cutsMarkup && outcome.applied
      ? TAG_SPLIT_REASON
      : ignoreCheck === 'exposes'
        ? IGNORE_OUTSIDE_SELECTION_REASON
        : undefined;
  const judged: FormatOutcome =
    refusalReason === undefined
      ? outcome
      : {
          applied: false,
          aborted: true,
          reason: refusalReason,
          engineId: outcome.engineId
        };

  // New object, never a mutation of the outcome the pipeline returned.
  const notices = joinDetail(plan.unhonouredIgnore, uncheckedNotice);
  const reported: FormatOutcome =
    notices === undefined
      ? judged
      : { ...judged, detail: joinDetail(judged.detail, notices) };

  return conclude(
    reported,
    uncheckedNotice === undefined
      ? planNotices
      : [...planNotices, uncheckedNotice]
  );
}
