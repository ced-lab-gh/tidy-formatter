// Shared contracts for the Tidy Formatter extension.
// Every engine/*, safety/*, and pure config module respects these to the letter.
// This file must NOT import 'vscode' so it stays testable outside the Electron host.

export type LangId =
  | 'css'
  | 'scss'
  | 'less'
  | 'html'
  | 'json'
  | 'jsonc'
  | 'javascript'
  | 'typescript'
  | 'typescriptreact'
  | 'javascriptreact'
  | 'vue';

/**
 * The single source of truth for the languageIds Tidy handles. Both the formatting
 * provider (registration) and the "Explain last format" command (support check)
 * derive from this list so they can never drift apart. vscode-free.
 */
export const SUPPORTED_LANG_IDS: readonly LangId[] = [
  'css',
  'scss',
  'less',
  'html',
  'json',
  'jsonc',
  'javascript',
  'typescript',
  'typescriptreact',
  'javascriptreact',
  'vue'
];

export interface ResolvedOptions {
  tabSize: number;
  insertSpaces: boolean;
  endOfLine?: 'lf' | 'crlf';
  trimTrailingWhitespace?: boolean;
  insertFinalNewline?: boolean;
  engineOptions: Record<string, unknown>;
  sources: Record<string, string>;
  /** Set when the options may be wrong (a .soukformatrc that could not be fully evaluated): do not format. */
  failClosed?: string;
}

export interface FormatRequest {
  languageId: LangId;
  code: string;
  options: ResolvedOptions;
  range?: { startOffset: number; endOffset: number };
  /** Selection only: the text the engine is chosen on (the whole document). */
  routingSource?: string;
  /** Selection only: the indentation of the block the selection sits in. */
  baseIndent?: string;
  /** Selection only: it starts after the beginning of its first line. */
  startsMidLine?: boolean;
}

export interface Engine {
  id: string;
  supports(lang: LangId): boolean;
  format(req: FormatRequest): Promise<string>; // throws on engine error
}

export interface GuardVerdict {
  equivalent: boolean;
  reason?: string;
}

export interface Guard {
  // semantic-equivalence-modulo-whitespace
  check(lang: LangId, input: string, output: string): GuardVerdict;
}

export interface FormatOutcome {
  applied: boolean;
  output?: string;
  aborted?: boolean;
  reason?: string;
  engineId?: string;
  /**
   * Optional machine-readable qualifier for a SUCCESSFUL outcome, recorded into
   * LastFormatRecord.detail (e.g. 'fallback-postcss' when the CSS fallback
   * engine produced the result). Never contains document content.
   */
  detail?: string;
}

/** Shown by the commands run on a file of a language Tidy does not format. */
export function unsupportedLanguageMessage(languageId: string): string {
  return (
    `Tidy does not format "${languageId}" files. Supported: CSS, SCSS, LESS, HTML, JSON, JSONC, ` +
    'JavaScript, TypeScript, TSX, JSX and Vue.'
  );
}
