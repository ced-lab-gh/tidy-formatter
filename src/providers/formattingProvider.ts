// Formatting providers: the ONLY integration surface with VS Code's format
// lifecycle. We never hook save/focus/change and never set a defaultFormatter.
//
// Each provider follows the same safe pipeline:
//   1. respect `tidy.<lang>.enable` (disabled -> [] so VS Code does nothing);
//   2. respect the per-family size cap (tidy.json.maxFileSizeKB for json/jsonc,
//      tidy.maxFileSizeKB otherwise; oversized -> [] + non-blocking notice);
//   3. consult the IGNORE layer (Axe 4): if .soukformatignore matches the file OR
//      an in-source FILE-ignore marker is present -> [] (Tidy does nothing here);
//   4. read the resolved options via vscodeConfig (precedence layers);
//   5. dispatch the format off the UI thread : for the js-beautify path, in-source
//      ignore REGIONS are protected with mask/restore (whole document AND
//      selection), and for HTML, TEMPLATE ISLANDS ({{ }}, {% %}, <% %>, head
//      front matter '---') are masked too so the engine can never reflow inside
//      them (CFG-04); every protected byte is put back VERBATIM, with a checked
//      restore (a dropped or duplicated placeholder aborts with zero edits); for
//      the Prettier path, Prettier honours `// prettier-ignore` natively, so no
//      region masking is done, and a tidy-ignore marker found there is REPORTED
//      to the user (output channel + Explain) instead of being ignored silently;
//   4b. for an HTML SELECTION only, refuse outright when a selection BOUNDARY
//      falls inside a tag: such a slice is not a well-formed fragment at its
//      edges and not a formattable unit. It used to be refused by accident (the
//      engine repaired the half tag, the guard saw a changed tree and rejected
//      it); once step 5b restores the slice's own leading whitespace that repair
//      is invisible again and a break between two adjacent INLINE elements got
//      written instead. Zero edits, and the user is told which selection to make;
//   4c. for a SELECTION on the Prettier path only, when the format would WRITE
//      and the selection overlaps a node that a `// prettier-ignore` comment
//      OUTSIDE the selection protects (M3-1): Prettier is handed only the
//      selected text, would reprint the node as if it had no directive, and the
//      guard could not object (the change is whitespace). The selection is
//      widened to take the directive in and formatted again; unless every added
//      byte comes back verbatim, zero edits and the user is told to use Format
//      Document for that code;
//   5b. for a SELECTION only, put the slice's own leading and trailing
//      whitespace runs back around whatever the engine printed. Every
//      printer trims the edges of the slice it is handed, and at range scope
//      the bytes on either side stay in the buffer, so the trim JOINS the
//      slice to its neighbour: "hello x y" was written as "hello xy", and a
//      selection ending in a line break drifted without bound (G3-4 / M3-3).
//      The guard cannot see either, because a whitespace-only text node
//      between two inline elements is exactly what it normalises away. An
//      explicit files.eol owns those restored runs, EXCEPT where they reach
//      into a span step 5 just restored VERBATIM: a line ending inside an
//      ignore region, a front matter block or a template island is never
//      rewritten, which is the byte-for-byte promise README and CHANGELOG
//      both make;
//   6. run the safety Guard (semantic equivalence modulo whitespace) on the
//      ORIGINAL input vs the (restored) output : so neither a region splice nor
//      an island restore can ever slip a non-equivalent result through. A
//      SELECTION is spliced back into its document first, so the guard judges
//      the edit with the ancestors it really sits under and a verdict cannot
//      depend on how much of the file the user happened to select;
//   6b. for css/scss/less ONLY, a guard REJECTION triggers one independent
//      second attempt through Prettier's postcss parser, whose output is put
//      through the same restore and the same fresh guard check (ADD-01). Any
//      failure of that second attempt keeps the original rejection verbatim;
//   7. ONLY if equivalent, return a single TextEdit replacing the formatted span;
//      otherwise return [] (file stays intact) + a non-blocking warning and a
//      detailed entry in the Tidy output channel.
//
// The steps themselves live in src/pipeline/formatDocument.ts (computeFormat),
// shared with Preview Format; this file owns the surfaces and the TextEdit. All
// the engine/safety/config/ignore logic lives behind 'vscode'-free modules (the
// .soukformatignore lookup is gated by a tiny Workspace-Trust seam, ignoreGate).
import * as vscode from 'vscode';
import type { LangId } from '../types';
import { SUPPORTED_LANG_IDS } from '../types';
import {
  computeFormat,
  TAG_SPLIT_REASON,
  IGNORE_OUTSIDE_SELECTION_REASON,
  TEMPLATE_REFUSED_PREFIX
} from '../pipeline/formatDocument';
import { getTidyOutputChannel } from '../diagnostics/outputChannel';
import {
  recordLastFormat,
  formatChannelLine,
  sanitizeDetail,
  type FormatStatus,
  type FormatScope,
  type LastFormatRecord
} from '../diagnostics/lastFormat';
import {
  EXPLAIN_LAST_FORMAT_COMMAND_ID,
  OPEN_SETTINGS_COMMAND_ID,
  ACTION_OPEN_SETTINGS_LABEL
} from '../commands/explainLastFormat';
import { REPORT_ISSUE_COMMAND_ID } from '../commands/reportIssue';

export {
  TAG_SPLIT_REASON,
  IGNORE_OUTSIDE_SELECTION_REASON,
  IGNORE_UNCHECKED_NOTICE
} from '../pipeline/formatDocument';

/**
 * Supported document selectors (one languageId each) for registration.
 */
export const SUPPORTED_LANGUAGES: readonly LangId[] = SUPPORTED_LANG_IDS;

/**
 * Exact, user-facing message shown when the equivalence guard RETURNED A
 * VERDICT and that verdict was "not equivalent" (and for a failed protected-span
 * restore, which is the same statement about the bytes that would be written).
 * Kept as a constant so the wording stays consistent (and matches the product
 * spec). English per the v0.3.0 string migration (ADD-06); no em dash, ever.
 *
 * It must NOT be shown when the guard never ran: see ENGINE_ERROR_WARNING_MESSAGE.
 */
export const ABORT_WARNING_MESSAGE =
  'Tidy did not apply the format: the result could not be proven equivalent to your original. Your file is intact.';

/**
 * Message for an abort whose status is 'engine-error': the PRINTER failed
 * (Prettier/js-beautify could not parse the text, or the chunk carrying it could
 * not be loaded), or the guard itself threw. In every one of those cases NO
 * equivalence verdict exists.
 *
 * Splitting this out of ABORT_WARNING_MESSAGE fixes a false accusation. A
 * TypeScript SELECTION that straddles a template literal is not a standalone
 * parse unit, Prettier throws "Unterminated template literal", and the output
 * channel recorded engine-error correctly, while the toast told the user their
 * file "could not be proven equivalent to your original": a statement about
 * THEIR CODE that the verifier never made, because the verifier never ran. That
 * is the same defect class v0.4.0 fixed for chunk-load failures in guard.ts
 * (rethrowIfChunkLoadFailure), and this product's whole identity is not
 * overstating what it knows.
 *
 * Zero edits happen on either branch, so this is a WORDING fix, not a behaviour
 * change. Content-free like every other surfaced string: the engine's own
 * message names the offending token from the user's file, so it goes to the
 * output channel through sanitizeDetail and NEVER into this toast.
 */
export const ENGINE_ERROR_WARNING_MESSAGE =
  'Tidy did not apply the format: the formatter could not read this code, so no equivalence check ran and nothing was changed. A selection that is not a complete piece of code is a common cause. Your file is intact.';

/**
 * Message for the one abort this provider decides ON ITS OWN, before any engine
 * runs: an HTML selection whose BOUNDARY falls inside a tag (see
 * cutsThroughMarkup). Same family as ENGINE_ERROR_WARNING_MESSAGE : no
 * equivalence verdict exists, because nothing was formatted. It is split out for
 * ONE reason, that here Tidy knows exactly what is wrong and can say what to do
 * instead, which "the formatter could not read this code" cannot.
 *
 * Why this is a refusal and not a format: the slice starts or ends mid-tag, so
 * the printer has to repair a half tag it was never given whole. That repair
 * used to change the tree and the guard rejected it, which is the only reason
 * such a request was safe. Restoring the slice's own leading whitespace run
 * (step 5b) repairs the split first, and what reaches the guard is a line break
 * inserted between two ADJACENT INLINE elements: a whitespace-only text node,
 * exactly what the HTML guard normalises away. Accept, write, and the rendered
 * text changes ("SaveCancel" becomes "Save Cancel"). Refusing the ill-formed
 * request is the deliberate version of the protection that was there by luck.
 *
 * Content-free like every other surfaced string: it names no part of the file.
 */
export const TAG_SPLIT_WARNING_MESSAGE =
  'Tidy did not apply the format: the selection cuts through a tag, so it is not a complete piece of markup, no equivalence check ran and nothing was changed. Select whole elements and try again. Your file is intact.';

/**
 * Message for the second abort the pipeline decides ON ITS OWN (M3-1): a
 * SELECTION on the Prettier path that would write, over a node that a
 * `// prettier-ignore` comment OUTSIDE the selection protects. Prettier is handed
 * only the selected text, so it cannot see that comment and would reprint the
 * protected node; Format Document hands it the whole file, where the comment is
 * in view, so that is the remedy named. Shown only when widening the selection
 * over the directive was not enough (computeWidened).
 *
 * Unlike the tag-split sentence it does not claim that no check ran: the format
 * and the guard did run, and the guard would have passed, because the lost
 * protection is whitespace. What is refused is the write, and the sentence says
 * why. Content-free like every other surfaced string.
 */
export const IGNORE_OUTSIDE_SELECTION_WARNING_MESSAGE =
  'Tidy did not apply the format: the selection covers code that a // prettier-ignore comment outside the selection protects, and a selection format cannot see that comment, so the protection would have been lost. Use Format Document for that code. Your file is intact.';

/**
 * The toast to show for an aborted outcome.
 *
 * Two steps, in this order. First the aborts that carry their OWN sentence
 * because the provider knows precisely what happened and what the user should do
 * instead; today that is the tag-split refusal and the prettier-ignore refusal,
 * matched on their reason constants. Then the same one switch as before on the
 * status, so a future FormatStatus still cannot silently inherit the wrong claim:
 * only a status that really carries a guard verdict may use ABORT_WARNING_MESSAGE.
 *
 * Every branch keeps the SAME shape ("Tidy did not apply the format: ... Your
 * file is intact."), the same two action buttons and the same sanitisation.
 */
function abortMessageFor(status: FormatStatus, reason: string): string {
  if (reason.startsWith(TAG_SPLIT_REASON)) {
    return TAG_SPLIT_WARNING_MESSAGE;
  }
  if (reason.startsWith(IGNORE_OUTSIDE_SELECTION_REASON)) {
    return IGNORE_OUTSIDE_SELECTION_WARNING_MESSAGE;
  }
  // The gate's own sentence: content-free, and no check ran.
  if (reason.startsWith(TEMPLATE_REFUSED_PREFIX)) {
    return `Tidy did not apply the format: ${reason}. Your file is intact.`;
  }
  return status === 'engine-error'
    ? ENGINE_ERROR_WARNING_MESSAGE
    : ABORT_WARNING_MESSAGE;
}

/** Button captions on the abort toast (exact labels from the ADD-06 spec). */
const ABORT_ACTION_EXPLAIN = 'Explain';
const ABORT_ACTION_REPORT_ISSUE = 'Report Issue';

/**
 * Build the TextEdit that replaces a span [startOffset, endOffset) with `output`.
 */
function buildReplaceEdit(
  document: vscode.TextDocument,
  startOffset: number,
  endOffset: number,
  output: string
): vscode.TextEdit {
  const range = new vscode.Range(
    document.positionAt(startOffset),
    document.positionAt(endOffset)
  );
  return vscode.TextEdit.replace(range, output);
}

/** Basename of a URI path (no 'vscode' path util needed). */
function basenameFromPath(p: string): string {
  const i = p.lastIndexOf('/');
  return i >= 0 ? p.slice(i + 1) : p;
}

/**
 * Record the outcome of a format attempt (the single most-recent record) AND append
 * a concise, content-free line to the shared "Tidy Formatter" output channel. Every
 * exit point below calls this, so a no-op always has a stored, explainable reason:
 * that is what powers "Tidy: Explain last format".
 */
function recordOutcome(
  document: vscode.TextDocument,
  languageId: string,
  scope: FormatScope,
  status: FormatStatus,
  extra?: { engineId?: string; detail?: string }
): void {
  const record: LastFormatRecord = {
    uri: document.uri.toString(),
    fileName: basenameFromPath(document.uri.path),
    languageId,
    status,
    scope,
    engineId: extra?.engineId,
    detail: extra?.detail !== undefined ? sanitizeDetail(extra.detail) : undefined,
    at: new Date().toISOString()
  };
  recordLastFormat(record);
  getTidyOutputChannel().appendLine(formatChannelLine(record));
}

/** The (status, document) pairs already shown a message this session. */
const toldOnce = new Set<string>();

/**
 * True the first time only. With format on save or on paste the same skip or
 * refusal comes back at every keystroke pause: after one message, the status bar
 * and the channel carry it.
 */
function firstTimeTold(document: vscode.TextDocument, status: FormatStatus): boolean {
  const key = `${status} ${document.uri.toString()}`;
  if (toldOnce.has(key)) return false;
  toldOnce.add(key);
  return true;
}

/** Start the session over. For tests. */
export function resetToldMessages(): void {
  toldOnce.clear();
}

/**
 * Append a content-free notice line to the Tidy output channel, in the same
 * shape as a format record line. Used when a documented directive present in the
 * text is NOT applied by the active path: staying silent there would be the
 * defect, so this is written whatever the format outcome turns out to be.
 */
function appendChannelNotice(
  document: vscode.TextDocument,
  languageId: string,
  notice: string
): void {
  getTidyOutputChannel().appendLine(
    `[${new Date().toISOString()}] ${basenameFromPath(document.uri.path)} ` +
      `[${languageId}] notice: ${sanitizeDetail(notice)}`
  );
}

/**
 * Common entry used by both providers. Surfaces what computeFormat concluded:
 * the channel notices, the record (for "Explain last format"), a non-blocking
 * message for a skip or an abort, and the single TextEdit of a real change.
 */
async function provideEdits(
  document: vscode.TextDocument,
  formattingOptions: vscode.FormattingOptions,
  token: vscode.CancellationToken,
  range: vscode.Range | undefined
): Promise<vscode.TextEdit[]> {
  const result = await computeFormat(
    document,
    formattingOptions,
    token,
    range,
    (bytes) =>
      appendChannelNotice(
        document,
        document.languageId,
        `formatting ${Math.round(bytes / 1024)} KB, this can take a while`
      )
  );
  const { status, languageId, scope, engineId, detail } = result;

  for (const notice of result.notices) {
    appendChannelNotice(document, languageId, notice);
  }
  recordOutcome(document, languageId, scope, status, { engineId, detail });

  if (status === 'applied' && result.output !== undefined) {
    return [
      buildReplaceEdit(document, result.startOffset, result.endOffset, result.output)
    ];
  }

  if (status === 'too-large' && result.sizeLimit !== undefined) {
    if (!firstTimeTold(document, status)) return [];
    const sizeLimit = result.sizeLimit;
    const maxKb = sizeLimit.limitKB;
    // English per the v0.3.0 string migration; the button opens the Settings UI
    // filtered to the cap that actually applied (opens UI only, never writes).
    void vscode.window
      .showInformationMessage(
        `Tidy skipped this file: it is larger than ${maxKb} KB ` +
          `(${sizeLimit.settingKey}). Raise that setting, or set it to 0, to format it.`,
        ACTION_OPEN_SETTINGS_LABEL
      )
      .then((picked: string | undefined) => {
        if (picked === ACTION_OPEN_SETTINGS_LABEL) {
          void vscode.commands.executeCommand(
            OPEN_SETTINGS_COMMAND_ID,
            sizeLimit.settingKey
          );
        }
      });
    return [];
  }

  if (
    (status === 'guard-rejected' ||
      status === 'engine-error' ||
      status === 'restore-failed') &&
    firstTimeTold(document, status)
  ) {
    // Non-blocking, non-modal: the file is intact, we just inform. Only the
    // WORDING depends on whether an equivalence verdict actually exists
    // (abortMessageFor). ADD-06 added the one-click remedies. recordOutcome ran
    // just above, so 'Explain' explains exactly THIS abort. Fire-and-forget:
    // never blocks the provider, never hangs a headless host.
    void vscode.window
      .showWarningMessage(
        abortMessageFor(status, detail ?? 'aborted'),
        ABORT_ACTION_EXPLAIN,
        ABORT_ACTION_REPORT_ISSUE
      )
      .then((picked: string | undefined) => {
        if (picked === ABORT_ACTION_EXPLAIN) {
          void vscode.commands.executeCommand(EXPLAIN_LAST_FORMAT_COMMAND_ID);
        } else if (picked === ABORT_ACTION_REPORT_ISSUE) {
          void vscode.commands.executeCommand(REPORT_ISSUE_COMMAND_ID);
        }
      });
  }
  return [];
}

/**
 * Provider for full-document formatting.
 */
export class TidyDocumentFormattingProvider
  implements vscode.DocumentFormattingEditProvider
{
  public async provideDocumentFormattingEdits(
    document: vscode.TextDocument,
    options: vscode.FormattingOptions,
    token: vscode.CancellationToken
  ): Promise<vscode.TextEdit[]> {
    return provideEdits(document, options, token, undefined);
  }
}

/**
 * Provider for range (selection) formatting.
 */
export class TidyRangeFormattingProvider
  implements vscode.DocumentRangeFormattingEditProvider
{
  public async provideDocumentRangeFormattingEdits(
    document: vscode.TextDocument,
    range: vscode.Range,
    options: vscode.FormattingOptions,
    token: vscode.CancellationToken
  ): Promise<vscode.TextEdit[]> {
    return provideEdits(document, options, token, range);
  }
}
