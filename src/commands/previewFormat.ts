// Command: "Tidy: Preview format" (Axe 4 / 4.T6).
//
// Shows a READ-ONLY side-by-side diff of what Tidy WOULD do to the active
// document, without touching the file, and offers an "Apply" button that writes
// the formatted text in a SINGLE undo entry (one WorkspaceEdit). This is the
// power-feature lonefy never had: see-before-you-format with an atomic undo.
//
// SAFETY / ANTI-HIJACK (NON-NEGOTIABLE):
//   - The diff is the SAME pipeline the providers use: computeFormat (gates,
//     masks, engine, CSS fallback, semantic guard). If the guard rejects the output (it would have broken the
//     syntax), NO diff is shown and the file is left intact : we surface a
//     non-blocking message instead. Corruption is therefore impossible here too.
//   - The preview side is served by a read-only TextDocumentContentProvider
//     (scheme 'tidy-preview'); the user can never edit it, and nothing is written
//     to disk by opening the diff.
//   - Applying happens ONLY on an explicit "Apply" click, via a single
//     applyEdit(WorkspaceEdit) so one Ctrl+Z fully reverts it. No save hook, no
//     auto-apply, no defaultFormatter write.
//   - The text offered by "Apply" was proven equivalent to the buffer AS IT WAS
//     when the preview was computed. The diff is read-only, but the ORIGINAL
//     document is not: the user can keep typing in it while the diff is open.
//     Applying then would overwrite their edits with text the guard never
//     compared against the current buffer. So the document's version + text are
//     captured with the preview and re-checked at the very last moment before
//     the write (evaluateApplyGate): on ANY mismatch we write NOTHING and ask
//     for a fresh preview.
//
// Split of concerns (so the decision logic is unit-testable without an Electron
// host): this module's TOP LEVEL imports NO 'vscode' : neither directly nor
// transitively. The pure `previewRefusal` takes computeFormat's plain answer and
// is covered by a plain mocha+tsx test. The VS Code surface ('vscode', the
// pipeline) is required lazily INSIDE the handler, which only ever runs inside
// the extension host. A regression that re-introduces a top-level 'vscode'
// import would make the pure test fail to load (which is the point: commands/*
// touch 'vscode', but the mapping stays testable).
// Type-only: erased at compile time, so the pipeline's own imports stay out.
import type { ComputedFormat } from '../pipeline/formatDocument';
// The shared, 'vscode'-free detail sanitizer: engine/parser errors (Prettier,
// babel, ...) embed a multi-line code frame carrying the user's SOURCE, which must
// never reach a notification. Every error surfaced below goes through it.
import { sanitizeDetail } from '../diagnostics/lastFormat';
import { unsupportedLanguageMessage } from '../types';

/** Command id (registered by extension.ts; this module owns only the constant). */
export const PREVIEW_FORMAT_COMMAND_ID = 'tidy.previewFormat';

/** URI scheme of the read-only virtual document holding the formatted preview. */
export const PREVIEW_SCHEME = 'tidy-preview';

/* -------------------------------------------------------------------------- */
/* Preview URI identity (pure; the fix for C-10)                               */
/* -------------------------------------------------------------------------- */

/**
 * WHY EVERY PREVIEW GETS ITS OWN URI (v0.4.1, C-10).
 *
 * VS Code resolves a TextDocumentContentProvider ONCE per URI: the virtual
 * document is then cached, and only an `onDidChange` event naming that exact URI
 * makes the editor ask again. Until v0.4.1 every preview of a given file reused
 * one URI and there was no event at all, so previewing the same file twice showed
 * the FIRST preview's text in the diff while "Apply" wrote the second, current
 * one : the one thing this command exists to prevent (measured: preview 2
 * displayed ".a {\n  color: red\n}" while Apply wrote the whole two-rule file).
 *
 * Of the two available fixes, this is the URI-uniqueness one, chosen over an
 * EventEmitter + onDidChange because it cannot race: a URI that has never been
 * resolved before MUST be resolved now, so the diff cannot open on cached text no
 * matter when the host delivers events, whether an older preview of the same file
 * is still open in another tab, or how aggressively the host caches. It also adds
 * no event surface and nothing to dispose. The cost is a small bounded store of
 * recent previews (see {@link PREVIEW_STORE_LIMIT}) instead of exactly one entry.
 */

/**
 * How many recent previews the read-only provider keeps addressable. The diff
 * only ever reads the newest one; older entries are kept so a preview tab the
 * user left open still renders, and evicted beyond that so a long session cannot
 * accumulate document copies. Nothing here feeds "Apply": the text Apply writes
 * is the one captured with the preview, never a store lookup.
 */
export const PREVIEW_STORE_LIMIT = 8;

/**
 * Build the read-only preview URI for ONE invocation. PURE.
 *
 * `token` is what makes it unique, and it rides in the QUERY so the path keeps
 * naming the real file (the diff title and the preview pane's syntax highlighting
 * both read better for it). VS Code keys TextDocuments by the WHOLE URI, query
 * included, so a new token is a new document and therefore a fresh provider call.
 */
export function buildPreviewUriString(
  documentPath: string,
  languageId: string,
  token: number
): string {
  return `${PREVIEW_SCHEME}:${documentPath}?lang=${encodeURIComponent(
    languageId
  )}&v=${token}`;
}

/**
 * The provider's store key for a preview URI. PURE. It must distinguish two URIs
 * that share a path and differ only in query : keying on the path alone is
 * exactly what let one stale entry serve every preview of a file.
 */
export function previewContentKey(uri: {
  readonly path: string;
  readonly query?: string;
}): string {
  return `${uri.path}?${uri.query ?? ''}`;
}

/** Label of the single action button shown on the diff (explicit apply only). */
export const APPLY_BUTTON_LABEL = 'Apply';

/**
 * Surfaced verbatim when the guard rejects the formatted output: the file is
 * left intact and no diff is opened. Mirrors the provider's wording so the user
 * sees one consistent message across the format and preview paths.
 */
export const GUARD_REJECTED_REASON =
  'no change applied: the formatted output was not provably equivalent to your original';

/**
 * Surfaced verbatim when formatting would change nothing: the document is
 * already tidy, so there is nothing to preview or apply.
 */
export const NO_CHANGE_REASON =
  'this document is already formatted, so there is nothing to change';

/**
 * Surfaced when the document already contains the template-island placeholder
 * text: masking cannot guarantee a byte-identical restore, so no preview is
 * produced and nothing is ever written (ADD-02).
 */
export const TEMPLATE_COLLISION_MESSAGE =
  "Tidy left this file unchanged: its text clashes with Tidy's internal placeholders, so no safe format is possible. Your file is intact.";

/**
 * Surfaced when the engine dropped or duplicated a protected placeholder (an
 * ignore region or a template island): the restore cannot be trusted, so no
 * preview is produced and nothing is ever written (ADD-02).
 */
export const RESTORE_FAILED_MESSAGE =
  'Tidy left this file unchanged: a protected section could not be restored exactly. Your file is intact.';

/* -------------------------------------------------------------------------- */
/* Pure mapping: why no diff is shown                                          */
/* -------------------------------------------------------------------------- */

/** English reasons; the mapping below prefixes them with "Tidy: ". */
export const PREVIEW_IGNORED_FILE_REASON =
  'no preview: this file is excluded by .soukformatignore';

export const PREVIEW_IGNORED_MARKER_REASON =
  'no preview: a top-of-file ignore marker excludes this file';

/** Refusal reason when tidy.<lang>.enable is false. */
export function previewDisabledReason(languageId: string): string {
  return `no preview: formatting for '${languageId}' is disabled (tidy.${languageId}.enable is false)`;
}

/**
 * Refusal reason when the document exceeds the effective size cap. Names the
 * cap that ACTUALLY applied (tidy.json.maxFileSizeKB for json/jsonc, the
 * generic key otherwise, ADD-08) so the user turns the right knob.
 */
export function previewTooLargeReason(
  limitKB: number,
  settingKey: string
): string {
  return `no preview: the document is larger than ${limitKB} KB (${settingKey})`;
}

/** What is shown instead of a diff. */
export interface PreviewRefusal {
  readonly message: string;
  readonly isError: boolean;
}

/**
 * Compose the user-facing rejection message. The guard's `reason` is a SHORT,
 * single-line summary : it keeps the parser's own first line and drops the
 * multi-line code frame under it, which is where a parser prints an excerpt of
 * the file. It is NOT source-free, and this comment used to claim it was.
 * A parser routinely NAMES the token it choked on in that first line, so the
 * reason really can quote a few characters of the user's document, for example:
 *   "input did not parse: Identifier 'CLIENT_SECRET_abc123' has already been
 *   declared. (2:7)" (babel), or
 *   "input did not parse: <css input>:1:9: Unknown word CLIENT_SECRET_abc123"
 *   (postcss).
 * README ("No silent failures") discloses exactly this, and the two statements
 * must stay in agreement : nothing ELSE of the document is ever recorded, and
 * `sanitizeDetail` still caps the whole thing at one line of 200 characters.
 * Making the redaction stronger would be a behaviour change, not a comment fix.
 *
 * We prepend a stable, consistent prefix so the message reads the same
 * regardless of which guard strategy fired, while still surfacing the specific
 * cause when present.
 */
function guardRejectionReason(reason: string | undefined): string {
  const detail = reason?.trim();
  return detail && detail.length > 0
    ? `${GUARD_REJECTED_REASON} (${detail})`
    : GUARD_REJECTED_REASON;
}

/**
 * Why computeFormat's answer opens no diff, or undefined when it does. PURE.
 * The gates and their order are computeFormat's own, shared with Format
 * Document, so both surfaces always agree on WHY nothing happens.
 */
export function previewRefusal(
  result: ComputedFormat
): PreviewRefusal | undefined {
  const say = (reason: string): PreviewRefusal => ({
    message: `Tidy: ${reason}`,
    isError: false
  });
  const { status, languageId, detail } = result;
  switch (status) {
    case 'applied':
      return undefined;
    case 'unsupported':
      return { message: unsupportedLanguageMessage(languageId), isError: false };
    case 'disabled':
      return say(previewDisabledReason(languageId));
    case 'too-large':
      return say(
        previewTooLargeReason(
          result.sizeLimit?.limitKB ?? 0,
          result.sizeLimit?.settingKey ?? 'tidy.maxFileSizeKB'
        )
      );
    case 'ignored-file':
      return result.configFailClosed
        ? {
            message:
              'Tidy left this file unchanged: the overrides in .soukformatrc could not be fully evaluated. ' +
              'Simplify their glob patterns, or run Tidy: Show Effective Configuration.',
            isError: false
          }
        : say(PREVIEW_IGNORED_FILE_REASON);
    case 'ignored-marker':
      return say(PREVIEW_IGNORED_MARKER_REASON);
    case 'already-tidy':
      return say(NO_CHANGE_REASON);
    case 'cancelled':
      return say('preview cancelled, nothing was changed.');
    case 'guard-rejected':
      return say(guardRejectionReason(detail));
    case 'restore-failed':
      return {
        message: result.maskRefused
          ? TEMPLATE_COLLISION_MESSAGE
          : RESTORE_FAILED_MESSAGE,
        isError: false
      };
    case 'engine-error':
    case 'config-error':
      // First line only, never the code frame under it (sanitizeDetail).
      return {
        message: `Tidy: could not prepare the preview (${sanitizeDetail(
          (detail ?? 'unknown error').replace(/^(engine|guard) error: /, '')
        )}).`,
        isError: true
      };
  }
}

/* -------------------------------------------------------------------------- */
/* Pure staleness gate: the last check before ANY write                         */
/* -------------------------------------------------------------------------- */

/**
 * Surfaced verbatim when the document moved on while the read-only diff was
 * open. Nothing is written in that case: the safe action is a fresh preview of
 * the text as it is now.
 */
export const STALE_PREVIEW_MESSAGE =
  'Tidy: the document changed while the preview was open, so nothing was applied. Run the preview again to check and apply a diff of the current text.';

/** What the preview captured, and what the document looks like at Apply time. */
export interface PreviewApplyGateInput {
  /** document.version when the preview was computed (undefined if unavailable). */
  readonly previewVersion: number | undefined;
  /** document.version at the moment "Apply" was clicked. */
  readonly currentVersion: number | undefined;
  /** The exact text the guard proved the formatted output equivalent to. */
  readonly previewInput: string;
  /** The document's text at the moment "Apply" was clicked. */
  readonly currentText: string;
}

/** ok, or a refusal carrying the user-facing reason. */
export type PreviewApplyDecision =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

/**
 * Decide whether the previewed text may still be written. PURE: no I/O, no
 * 'vscode' import, fully unit-testable.
 *
 * The guard proved `formatted` equivalent to `previewInput`, NOT to whatever the
 * buffer holds now. So this gate refuses unless BOTH still hold:
 *   1. the version counter is unchanged (VS Code's authoritative "did this
 *      document change" signal, which also catches an edit that was typed and
 *      undone), and
 *   2. the text is byte-identical to what was verified (belt and braces: it
 *      stands on its own if a host ever reports no version at all, in which case
 *      both versions are undefined and only the text comparison speaks).
 *
 * A refusal means ZERO edits. Never a partial write, never a "best effort".
 */
export function evaluateApplyGate(
  input: PreviewApplyGateInput
): PreviewApplyDecision {
  if (input.previewVersion !== input.currentVersion) {
    return { ok: false, reason: STALE_PREVIEW_MESSAGE };
  }
  if (input.previewInput !== input.currentText) {
    return { ok: false, reason: STALE_PREVIEW_MESSAGE };
  }
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* VS Code handler (loads 'vscode' lazily; runs only in the extension host)     */
/* -------------------------------------------------------------------------- */

// The handler types VS Code values loosely: the module must not import 'vscode'
// statically (that would break the pure test), so it and the pipeline are loaded
// lazily via require() inside the handler. The integration suite (real host)
// exercises this path end to end.
/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires */

/**
 * A read-only content provider for the 'tidy-preview' scheme. It serves the
 * formatted text of the most recent previews, keyed by the preview URI's FULL
 * identity (path + query, see {@link previewContentKey}), so the diff's
 * right-hand side is virtual and never written to disk. The user cannot edit it
 * (VS Code treats provider-backed documents as read-only).
 */
interface PreviewContentProvider {
  set(key: string, content: string): void;
  provideTextDocumentContent(uri: { path: string; query?: string }): string;
}

let previewProvider: (PreviewContentProvider & { registered: boolean }) | undefined;

/**
 * Monotonic per-session counter making each preview URI unique (C-10). A counter
 * rather than a clock: two previews within the same millisecond must still get
 * different URIs, and a deterministic sequence is testable.
 */
let previewToken = 0;

/**
 * Lazily create + register the read-only preview content provider, once per
 * session. Subsequent previews reuse it and add their own entry: entries are
 * never overwritten (each preview owns a unique URI) and the oldest are evicted
 * past {@link PREVIEW_STORE_LIMIT}.
 */
function ensurePreviewProvider(vscode: any): PreviewContentProvider {
  if (previewProvider && previewProvider.registered) {
    return previewProvider;
  }

  const store = new Map<string, string>();
  const provider: PreviewContentProvider & { registered: boolean } = {
    registered: false,
    set(key: string, content: string): void {
      store.set(key, content);
      // Map iterates in insertion order, so the first key is the oldest preview.
      while (store.size > PREVIEW_STORE_LIMIT) {
        const oldest = store.keys().next();
        if (oldest.done === true) {
          break;
        }
        store.delete(oldest.value);
      }
    },
    provideTextDocumentContent(uri: { path: string; query?: string }): string {
      return store.get(previewContentKey(uri)) ?? '';
    }
  };

  // The disposable is owned by VS Code for the session; we never unregister
  // mid-session (one provider serves every preview). This adds no save/change
  // hook : a content provider only answers reads for its own scheme.
  vscode.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, provider);
  provider.registered = true;
  previewProvider = provider;
  return provider;
}

/**
 * Read a document's version counter defensively. VS Code always provides a
 * number; anything else becomes undefined so the gate falls back to comparing
 * the text rather than silently trusting a bogus value.
 */
function readDocumentVersion(document: any): number | undefined {
  return typeof document?.version === 'number' ? document.version : undefined;
}

/**
 * Apply the formatted text to the document as a SINGLE undo entry: one
 * WorkspaceEdit replacing the whole document range. One Ctrl+Z fully reverts it.
 * Returns whether the edit was applied.
 *
 * `verifiedInput` is the text the caller has just re-proved the document still
 * holds (evaluateApplyGate). The replaced range is derived from ITS length, not
 * from a fresh read of the document, so the span written is exactly the span
 * that was verified. There is no await between the gate and this call, so no
 * edit can interleave.
 */
async function applyFormatted(
  vscode: any,
  document: any,
  verifiedInput: string,
  formatted: string
): Promise<boolean> {
  const fullRange = new vscode.Range(
    document.positionAt(0),
    document.positionAt(verifiedInput.length)
  );
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, fullRange, formatted);
  return vscode.workspace.applyEdit(edit);
}

/**
 * Open a read-only side-by-side diff (original vs. formatted) and, on an explicit
 * "Apply" click, write the formatted text in one undo entry. The original side
 * is the real document URI; the formatted side is the virtual 'tidy-preview' URI.
 */
async function showDiffAndOfferApply(
  vscode: any,
  document: any,
  languageId: string,
  input: string,
  formatted: string,
  previewVersion: number | undefined
): Promise<void> {
  const provider = ensurePreviewProvider(vscode);

  // A per-document preview path keeps the served content addressable and keeps
  // the diff title readable. We carry the languageId as a query so VS Code picks
  // the right syntax highlighting for the preview pane, plus a per-invocation
  // token so THIS preview is a document the host has never resolved before and
  // must therefore read from us now (C-10: without it, preview 2 of a file showed
  // preview 1's cached text while Apply wrote preview 2's).
  const baseName = basenameOf(document.uri.path) || 'document';
  previewToken += 1;
  const previewUri = vscode.Uri.parse(
    buildPreviewUriString(document.uri.path, languageId, previewToken)
  );
  provider.set(previewContentKey(previewUri), formatted);

  const title = `Tidy preview: ${baseName} (read-only)`;
  await vscode.commands.executeCommand(
    'vscode.diff',
    document.uri,
    previewUri,
    title,
    { preview: true }
  );

  const picked = await vscode.window.showInformationMessage(
    `Tidy: preview ready for ${baseName}. Select ${APPLY_BUTTON_LABEL} to write the formatted result. ` +
      'Undo (Ctrl+Z, Cmd+Z on macOS) reverts it in one step.',
    APPLY_BUTTON_LABEL
  );

  if (picked !== APPLY_BUTTON_LABEL) {
    return; // dismissed : nothing written, file intact.
  }

  // LAST CHECK BEFORE ANY WRITE. The diff is read-only, the ORIGINAL document is
  // not: the user may have kept typing while it was open. `formatted` was proven
  // equivalent to `input`, so applying it over a buffer that has moved on would
  // destroy their edits with text the guard never validated against it. On any
  // mismatch we write NOTHING and ask for a fresh preview.
  const gate = evaluateApplyGate({
    previewVersion,
    currentVersion: readDocumentVersion(document),
    previewInput: input,
    currentText: document.getText()
  });
  if (!gate.ok) {
    void vscode.window.showWarningMessage(gate.reason);
    return; // ZERO edits.
  }

  let applied = false;
  try {
    applied = await applyFormatted(vscode, document, input, formatted);
  } catch (error: unknown) {
    const detail =
      error instanceof Error ? sanitizeDetail(error.message) : 'unknown error';
    void vscode.window.showErrorMessage(
      `Tidy could not apply the preview (${detail}). ` +
        'Your file was not changed. Run Preview Format (Diff) again.'
    );
    return;
  }

  if (!applied) {
    void vscode.window.showWarningMessage(
      'Tidy could not apply the preview because VS Code refused the edit. ' +
        'Your file was not changed. Run Preview Format (Diff) again.'
    );
  }
}

/** The trailing path segment of a URI path, for a human-readable diff title. */
function basenameOf(path: string): string {
  const segments = path.split('/');
  return segments[segments.length - 1] ?? '';
}

/**
 * Handler for "Tidy: Preview format".
 *
 * Flow (every apply step user-initiated; opening the diff writes nothing):
 *   1. computeFormat on the whole document, exactly what Format Document runs
 *      (ADD-03), with a progress notification for a large one. READ-ONLY: a
 *      preview records nothing, so "Explain last format" is not falsified;
 *   2. nothing to show (`previewRefusal`) -> non-blocking message;
 *   3. otherwise open a read-only diff + offer a single "Apply" button writing
 *      one WorkspaceEdit (one undo entry), AFTER re-checking that the document
 *      is still exactly the text the guard validated; if it moved on, nothing
 *      is written and the user is asked to preview again.
 *
 * Never throws: any failure is surfaced as a non-blocking message so the command
 * can't break the editor and the file stays intact.
 */
export async function previewFormat(): Promise<void> {
  const vscode = require('vscode');
  const { computeFormat, LONG_FORMAT_BYTES } = require('../pipeline/formatDocument');

  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage(
      'Tidy: open a file to preview how it would be formatted.'
    );
    return;
  }

  const document = editor.document;

  // Synthesize the FormattingOptions VS Code would inject, from the editor.
  const tabSize =
    typeof editor.options.tabSize === 'number' ? editor.options.tabSize : 4;
  const insertSpaces =
    typeof editor.options.insertSpaces === 'boolean'
      ? editor.options.insertSpaces
      : true;
  const formattingOptions = { tabSize, insertSpaces };

  // `input` and `previewVersion` are captured in the same tick computeFormat
  // reads the text: the pair is what the verdict is about, and what
  // evaluateApplyGate re-checks just before writing.
  let input = '';
  let previewVersion: number | undefined;
  const compute = (token: unknown): Promise<ComputedFormat> => {
    input = document.getText();
    previewVersion = readDocumentVersion(document);
    return computeFormat(document, formattingOptions, token);
  };

  let result: ComputedFormat;
  try {
    if (Buffer.byteLength(document.getText(), 'utf8') > LONG_FORMAT_BYTES) {
      result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Tidy: preparing the preview of ${basenameOf(document.uri.path)}`,
          cancellable: true
        },
        async (_progress: unknown, token: unknown) => {
          // Yield so the notification is shown before the synchronous work.
          await new Promise<void>((resolve) => setImmediate(resolve));
          return compute(token);
        }
      );
    } else {
      result = await compute({ isCancellationRequested: false });
    }
  } catch (error: unknown) {
    // NEVER surface a raw engine message: a parse error carries a code frame with
    // the user's own source. sanitizeDetail keeps the first line only.
    const detail =
      error instanceof Error ? sanitizeDetail(error.message) : 'unknown error';
    void vscode.window.showErrorMessage(
      `Tidy: could not prepare the preview (${detail}).`
    );
    return;
  }

  const refusal = previewRefusal(result);
  if (refusal !== undefined || result.output === undefined) {
    const message = refusal?.message ?? `Tidy: ${NO_CHANGE_REASON}`;
    void (refusal?.isError
      ? vscode.window.showErrorMessage(message)
      : vscode.window.showInformationMessage(message));
    return;
  }

  await showDiffAndOfferApply(
    vscode,
    document,
    result.languageId,
    input,
    result.output,
    previewVersion
  );
}
/* eslint-enable @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires */
