// The engine half of the pipeline: one span through the printer, the restore of
// its protected bytes, the edge rules and the guard, with the CSS second attempt.
// computeFormat (formatDocument.ts) decides what span and whether to run it.
import type * as vscode from 'vscode';
import type { FormatOutcome, FormatRequest, LangId, ResolvedOptions } from '../types';
import {
  dispatchFormat,
  pickEngine,
  resolveEngineIdForSource,
  dispatchCssFallback,
  CSS_FALLBACK_LANGS
} from '../engine/dispatcher';
import { guard } from '../safety/guard';
import { engineSpanFor, engineTextFor, type EngineMask } from '../engine/maskPlan';
import {
  JS_BEAUTIFY_ENGINE_ID,
  JSON_ENGINE_ID,
  reportedEngineIdFor
} from '../engine/jsbeautify';
import { withSliceEdges } from '../engine/sliceEdges';
import type { FormatScope } from '../diagnostics/lastFormat';
import { reindent } from './baseIndent';

/** The id the dispatcher reports for the Prettier engine (PrettierEngine.id). */
export const PRETTIER_ENGINE_ID = 'prettier';

/** What a selection needs to know about the document around it. */
export interface SelectionFrame {
  readonly documentText: string;
  readonly baseIndent: string;
  readonly startsMidLine: boolean;
}

/**
 * First line of an error message only. Engine/parser errors (Prettier, babel, ...)
 * can embed a multi-line code frame containing the user's SOURCE after the first
 * line; we must never surface that in a stored/logged/displayed record. The detail
 * is sanitized again downstream (sanitizeDetail); we also strip at the source.
 */
export function firstLineOf(error: unknown): string {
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
export function reportedEngineId(languageId: LangId, code: string): string {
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
export function reportedEngineIdForLanguage(languageId: LangId): string {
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
export interface GuardContext {
  readonly prefix: string;
  readonly suffix: string;
}

/** Context of a whole-document format: the span already IS the document. */
export const WHOLE_DOCUMENT_CONTEXT: GuardContext = { prefix: '', suffix: '' };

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
export async function runFormat(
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
    baseIndent: frame?.baseIndent,
    startsMidLine: frame?.startsMidLine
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
