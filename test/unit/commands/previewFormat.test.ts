// Unit tests for the PURE part of the "Preview format" command (Axe 4 / 4.T6):
// its constants and the mapping from computeFormat's answer to the message shown
// instead of a diff. No VS Code handler and no host: the module has no
// top-level 'vscode' import, and a regression that adds one would make this file
// fail to load. The gates themselves and their order are computeFormat's, shared
// with the providers (test/unit/providers/formattingProvider.test.ts).
import assert from 'node:assert/strict';
import {
  previewRefusal,
  PREVIEW_FORMAT_COMMAND_ID,
  PREVIEW_SCHEME,
  APPLY_BUTTON_LABEL,
  GUARD_REJECTED_REASON,
  NO_CHANGE_REASON,
  previewDisabledReason,
  previewTooLargeReason,
  PREVIEW_IGNORED_FILE_REASON,
  PREVIEW_IGNORED_MARKER_REASON,
  TEMPLATE_COLLISION_MESSAGE,
  RESTORE_FAILED_MESSAGE
} from '../../../src/commands/previewFormat';
import { resolveSizeLimit } from '../../../src/config/sizeLimit';
import type { FormatStatus } from '../../../src/diagnostics/lastFormat';
import type { ComputedFormat } from '../../../src/pipeline/formatDocument';

function computed(
  status: FormatStatus,
  extra: Partial<ComputedFormat> = {}
): ComputedFormat {
  return Object.freeze({
    status,
    languageId: 'css',
    scope: 'document',
    startOffset: 0,
    endOffset: 0,
    notices: [],
    ...extra
  });
}

describe('commands/previewFormat : constants', () => {
  it('exposes the stable command id', () => {
    assert.equal(PREVIEW_FORMAT_COMMAND_ID, 'tidy.previewFormat');
  });

  it('exposes the read-only preview scheme', () => {
    assert.equal(PREVIEW_SCHEME, 'tidy-preview');
  });

  it('exposes the explicit apply-button label', () => {
    assert.equal(APPLY_BUTTON_LABEL, 'Apply');
  });
});

// Audit #16 (v0.3.0 string migration): every user-facing string this module can
// surface must be English. These constants are the only ones the pure planner
// emits; the handler's own toasts are covered by the source scan in
// test/unit/commands/englishStrings.test.ts.
describe('commands/previewFormat : user-facing strings are English', () => {
  const FRENCH_TOKENS =
    /\b(aucun|aucune|apercu|le document|deja|formate|casse|la sortie|impossible|ouvrez|pris en charge)\b/i;

  it('GUARD_REJECTED_REASON is English and mentions the equivalence failure', () => {
    assert.doesNotMatch(GUARD_REJECTED_REASON, FRENCH_TOKENS);
    assert.match(GUARD_REJECTED_REASON, /no change applied/i);
    assert.match(GUARD_REJECTED_REASON, /equivalent/i);
  });

  it('NO_CHANGE_REASON is English and says the document is already formatted', () => {
    assert.doesNotMatch(NO_CHANGE_REASON, FRENCH_TOKENS);
    assert.match(NO_CHANGE_REASON, /already formatted/i);
  });

  it('no user-facing constant contains an em dash or a non-ASCII character', () => {
    for (const text of [GUARD_REJECTED_REASON, NO_CHANGE_REASON, APPLY_BUTTON_LABEL]) {
      assert.ok(!text.includes('\u2014'), `em dash in: ${text}`);
      // Accented characters are the tell-tale of a leftover French string.
      assert.match(text, /^[\x20-\x7E]*$/, `non-ASCII character in: ${text}`);
    }
  });

  it('a composed rejection reason stays English end to end', () => {
    const refusal = previewRefusal(
      computed('guard-rejected', { detail: 'AST structure changed after formatting' })
    );
    assert.equal(
      refusal?.message,
      `Tidy: ${GUARD_REJECTED_REASON} : AST structure changed after formatting`
    );
  });
});

describe('commands/previewFormat : previewRefusal', () => {
  it('an applied result is not refused', () => {
    assert.equal(previewRefusal(computed('applied', { output: 'x' })), undefined);
  });

  it('says why nothing is shown, status by status', () => {
    const tooLarge = computed('too-large', {
      sizeLimit: resolveSizeLimit({ languageId: 'css' })
    });
    const cases: ReadonlyArray<readonly [ComputedFormat, string]> = [
      [computed('already-tidy'), `Tidy: ${NO_CHANGE_REASON}`],
      [computed('guard-rejected'), `Tidy: ${GUARD_REJECTED_REASON}`],
      [computed('disabled'), `Tidy: ${previewDisabledReason('css')}`],
      [tooLarge, `Tidy: ${previewTooLargeReason(5120, 'tidy.maxFileSizeKB')}`],
      [computed('ignored-file'), `Tidy: ${PREVIEW_IGNORED_FILE_REASON}`],
      [computed('ignored-marker'), `Tidy: ${PREVIEW_IGNORED_MARKER_REASON}`],
      [computed('restore-failed'), RESTORE_FAILED_MESSAGE],
      [computed('restore-failed', { maskRefused: true }), TEMPLATE_COLLISION_MESSAGE],
      [computed('cancelled'), 'Tidy: preview cancelled, nothing was changed.'],
      [
        computed('unsupported', { languageId: 'go' }),
        'Tidy does not format "go" files. Supported: CSS, SCSS, LESS, HTML, JSON, JSONC, JavaScript, TypeScript, TSX, JSX and Vue.'
      ]
    ];
    for (const [result, message] of cases) {
      assert.deepEqual(previewRefusal(result), { message, isError: false }, result.status);
    }
  });

  it('a .soukformatrc that could not be evaluated keeps its own sentence', () => {
    const refusal = previewRefusal(
      computed('ignored-file', { configFailClosed: true })
    );
    assert.match(refusal?.message ?? '', /left this file unchanged.*\.soukformatrc/);
  });

  it('an engine or config failure is an error, with the bare first line', () => {
    assert.deepEqual(
      previewRefusal(computed('engine-error', { detail: 'engine error: boom\n> 1 | x' })),
      { message: 'Tidy: could not prepare the preview (boom).', isError: true }
    );
    assert.deepEqual(
      previewRefusal(computed('config-error', { detail: 'bad' })),
      { message: 'Tidy: could not prepare the preview (bad).', isError: true }
    );
  });

  it('every refusal reason is English and em-dash free', () => {
    const reasons = [
      previewDisabledReason('scss'),
      previewTooLargeReason(5120, 'tidy.maxFileSizeKB'),
      PREVIEW_IGNORED_FILE_REASON,
      PREVIEW_IGNORED_MARKER_REASON
    ];
    for (const reason of reasons) {
      assert.ok(!reason.includes('\u2014'));
      assert.ok(reason.startsWith('no preview: '));
    }
  });
});
