// The whole format chain of one document, or one selection of it, WITHOUT any of
// its surfaces: no toast, no record, no channel line, no edit. The provider
// (providers/formattingProvider.ts, whose header documents the steps), Preview
// Format and any batch use call computeFormat and decide what to do with the
// answer. It needs no open editor: a document, indentation options and a token.
import type * as vscode from 'vscode';
import { Range, workspace } from 'vscode';
import type { FormatOutcome, LangId, ResolvedOptions } from '../types';
import { SUPPORTED_LANG_IDS } from '../types';
import { readResolvedOptions, readSizeLimit } from '../config/vscodeConfig';
import {
  findTemplateSpans,
  isTemplateDocument,
  templateRefusal,
  TEMPLATE_SETTING
} from '../config/templateGate';
import { describeSizeLimit, type EffectiveSizeLimit } from '../config/sizeLimit';
import { scanMarkers } from '../ignore/markers';
import { cutsThroughMarkup } from '../engine/sliceEdges';
import { INLINE_JOINS_REASON } from '../safety/inlineJoins';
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
import { buildMaskPlan, type EngineMask } from '../engine/maskPlan';
import { baseIndentOf } from './baseIndent';
import {
  firstLineOf,
  reportedEngineId,
  reportedEngineIdForLanguage,
  runFormat,
  PRETTIER_ENGINE_ID,
  WHOLE_DOCUMENT_CONTEXT,
  type GuardContext
} from './runFormat';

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

/** Prefix of every refusal of the template entry conditions (templateGate). */
export const TEMPLATE_REFUSED_PREFIX = 'template left as is: ';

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
 * Map an aborted FormatOutcome's reason (produced in runFormat.ts) to a
 * FormatStatus, which the record and the messages key off.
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
  // Refused before any engine ran, like the tag split.
  if (reason.startsWith(TEMPLATE_REFUSED_PREFIX)) return 'engine-error';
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
  languageId: string,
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

  // A template runs through the html chain but keeps its own name in every
  // message. Opt-in, and whole documents only.
  const template = isTemplateDocument(document.languageId, document.uri.path);
  if (
    template &&
    (range !== undefined ||
      !workspace.getConfiguration('tidy', document.uri).get<boolean>(TEMPLATE_SETTING, false))
  ) {
    return stop('unsupported');
  }
  const languageId = template ? 'html' : toSupportedLangId(document.languageId);
  if (!languageId) {
    return stop('unsupported');
  }

  // Respect per-language opt-out: if disabled, behave as if not registered.
  if (!template && !isLanguageEnabled(document, languageId)) {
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

  // Entry conditions of a template, before any mask or engine work.
  const refusal = template ? templateRefusal(fullText, document.uri.path) : undefined;
  if (refusal !== undefined) {
    return stop('engine-error', {
      engineId: reportedEngineIdForLanguage(languageId),
      detail: refusal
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
    documentText: fullText,
    findIslands: template ? findTemplateSpans : undefined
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
    toComputed(document.languageId, scope, startOffset, endOffset, outcome, notices);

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
          baseIndent: baseIndentOf(fullText, startOffset, endOffset),
          startsMidLine: !/(^|[\r\n])$/.test(fullText.slice(Math.max(0, startOffset - 1), startOffset))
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
    // The guard itself now sees the break a cut tag lets in: same advice.
    cutsMarkup && (outcome.applied || outcome.reason === INLINE_JOINS_REASON)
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
