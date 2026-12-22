// Native .jsbeautifyrc reader: a project layer above the VS Code settings and
// below .editorconfig, .prettierrc and .soukformatrc.
//
// PURE: no 'vscode'. Same bounded walk, size cap and identity memo as
// .soukformatrc. The file is parsed as JSONC DATA, never executed. A key is
// honoured when the option catalogue (or the migration table) can carry it, and
// reported otherwise: nothing is approximated.
import { readFileSync } from 'node:fs';
import { coerceValue, isMappedKey, LONEFY_KEYS, type KeyDomain } from '../migration/lonefyKeys';
import { describeValue, parseConfigText } from '../migration/lonefyOptions';
import { canProveFreshness, sameIdentity, type FileIdentity } from './fileIdentity';
import {
  OPTION_CATALOG,
  appliesToLanguage,
  findBySettingKey,
  validateValue,
  type CatalogLang,
  type OptionEntry
} from './optionCatalog';
import type { ConfigLayer } from './resolver';
import { locateProjectFile, MAX_SOUKFORMATRC_BYTES } from './soukformatrc';

export const JSBEAUTIFYRC_FILENAME = '.jsbeautifyrc';

/** Which section of the file each language reads. */
const SECTION_OF: Readonly<Partial<Record<CatalogLang, 'css' | 'html' | 'js'>>> = {
  css: 'css',
  scss: 'css',
  less: 'css',
  html: 'html',
  vue: 'html',
  javascript: 'js'
};
const SECTION_NAMES: ReadonlySet<string> = new Set(['css', 'html', 'js']);

export const JSBEAUTIFYRC_LANGS = Object.keys(SECTION_OF) as readonly CatalogLang[];

/** Tidy only ever ADDS these to its own lists, so this layer adds to the lower ones too. */
const ADDITIVE_LISTS = ['content_unformatted', 'void_elements'] as const;

const BOOLEAN: KeyDomain = { type: 'boolean' };
/** A .jsbeautifyrc is read by several tools and may spell booleans as strings. */
const LENIENT = { stringBooleans: true };

export interface JsbeautifyrcResult {
  /** The file that was found, if any. */
  readonly path?: string;
  readonly layer?: ConfigLayer;
  /** What the file holds that was not applied. */
  readonly warnings: string[];
  /** Set when a file was found but none of it could be used. */
  readonly unreadable?: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The catalogue entry a js-beautify option name stands for, if Tidy has one. */
function entryFor(key: string): OptionEntry | undefined {
  if (isMappedKey(key)) {
    return findBySettingKey(LONEFY_KEYS[key].tidyKey);
  }
  return OPTION_CATALOG.find((e) => e.engine !== 'prettier' && e.engineKey === key);
}

/** The value to apply for a catalogued key, or undefined when it is out of domain. */
function coerceFor(key: string, entry: OptionEntry, raw: unknown): unknown {
  const domain = isMappedKey(key)
    ? LONEFY_KEYS[key].domain
    : entry.type === 'boolean'
      ? BOOLEAN
      : undefined;
  if (domain !== undefined) {
    const coerced = coerceValue(domain, raw, LENIENT);
    return coerced.kind === 'value' ? coerced.value : undefined;
  }
  // js-beautify also accepts a list written as one string.
  const value =
    entry.type === 'string-list' && typeof raw === 'string'
      ? raw.split(/[\s,]+/).filter(Boolean)
      : raw;
  return validateValue(entry, value);
}

/**
 * Turn a parsed file into the values one language gets: flat keys, overlaid with
 * that family's section (js-beautify's own merge). PURE.
 */
export function mapJsbeautifyrc(
  root: Readonly<Record<string, unknown>>,
  lang: CatalogLang
): { values: Record<string, unknown>; warnings: string[] } {
  const warnings: string[] = [];
  const invalid = (key: string, raw: unknown): void => {
    warnings.push(
      `${JSBEAUTIFYRC_FILENAME}: invalid value for "${key}" (${describeValue(raw)}); ignored.`
    );
  };

  const flat = Object.entries(root).filter(([key]) => !SECTION_NAMES.has(key));
  let section: Record<string, unknown> = {};
  for (const name of SECTION_NAMES) {
    const value = root[name];
    if (value !== undefined && !isObject(value)) {
      warnings.push(`${JSBEAUTIFYRC_FILENAME}: section "${name}" must be an object; ignored.`);
    } else if (value !== undefined && name === SECTION_OF[lang]) {
      section = value as Record<string, unknown>;
    }
  }
  const merged: Record<string, unknown> = { ...Object.fromEntries(flat), ...section };

  const values: Record<string, unknown> = {};
  // js-beautify indents with tabs when EITHER spelling asks for them.
  let tabs: boolean | undefined;
  for (const [key, raw] of Object.entries(merged)) {
    if (key === 'indent_with_tabs' || key === 'end_with_newline') {
      const coerced = coerceValue(BOOLEAN, raw, LENIENT);
      if (coerced.kind !== 'value') {
        invalid(key, raw);
      } else if (key === 'end_with_newline') {
        values.insertFinalNewline = coerced.value;
      } else {
        tabs = tabs === true || coerced.value === true;
      }
    } else if (key === 'indent_char') {
      if (raw === '\t' || raw === ' ') {
        tabs = tabs === true || raw === '\t';
      } else {
        invalid(key, raw);
      }
    } else {
      const entry = entryFor(key);
      if (entry === undefined) {
        warnings.push(
          `${JSBEAUTIFYRC_FILENAME}: unknown or unsupported option "${key}" ignored.`
        );
      } else if (appliesToLanguage(entry, lang)) {
        // A known option of another family is skipped without a word: one file
        // is shared by every language.
        const value = coerceFor(key, entry, raw);
        if (value === undefined) {
          invalid(key, raw);
        } else {
          values[entry.engineKey] = value;
        }
      }
    }
  }
  if (tabs !== undefined) {
    values.indent_with_tabs = tabs;
  }
  return { values, warnings: capped(warnings) };
}

const MAX_WARNINGS = 20;

function capped(warnings: string[]): string[] {
  const more = warnings.length - MAX_WARNINGS;
  return more <= 0
    ? warnings
    : [...warnings.slice(0, MAX_WARNINGS), `${JSBEAUTIFYRC_FILENAME}: and ${more} more warnings.`];
}

/** The layer with its additive tag lists joined to what the lower layers already hold. */
export function addToLowerLists(layer: ConfigLayer, lower: readonly ConfigLayer[]): ConfigLayer {
  const values = { ...layer.values };
  for (const key of ADDITIVE_LISTS) {
    const own = values[key];
    const below = lower.reduce<unknown>((found, l) => l.values[key] ?? found, undefined);
    if (Array.isArray(own) && Array.isArray(below)) {
      values[key] = [...new Set([...below, ...own])];
    }
  }
  return { source: layer.source, values };
}

type Parsed = ReturnType<typeof parseConfigText>;

const MAX_CACHED = 32;
const cache = new Map<string, { identity: FileIdentity; parsed: Parsed }>();

/** The parsed file, from the memo only when its freshness can be proved. */
function load(path: string, identity: FileIdentity): Parsed | undefined {
  const cached = cache.get(path);
  if (cached !== undefined && sameIdentity(cached.identity, identity)) {
    return cached.parsed;
  }
  cache.delete(path);
  let parsed: Parsed;
  try {
    // The parser is recursive: a file nested deep enough overflows the stack.
    parsed = parseConfigText(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''), path);
  } catch {
    return undefined; // the caller reports it as unreadable.
  }
  if (canProveFreshness(identity, Date.now())) {
    if (cache.size >= MAX_CACHED) {
      cache.delete(cache.keys().next().value as string);
    }
    cache.set(path, { identity, parsed });
  }
  return parsed;
}

/**
 * Read the nearest .jsbeautifyrc between a file and its workspace folder
 * (inclusive) and build the layer for one language. Never throws.
 */
export function readJsbeautifyrcLayer(
  fsPath: string,
  lang: CatalogLang,
  stopDir: string
): JsbeautifyrcResult {
  const located = locateProjectFile(fsPath, stopDir, JSBEAUTIFYRC_FILENAME);
  if (located === undefined) {
    return { warnings: [] };
  }
  const { path } = located;
  const ignored = (why: string): JsbeautifyrcResult => ({
    path,
    unreadable: true,
    warnings: [`${JSBEAUTIFYRC_FILENAME} at ${path}: ${why}; file ignored.`]
  });
  if (located.size > MAX_SOUKFORMATRC_BYTES) {
    return ignored(`file too large (${located.size} bytes; the limit is ${MAX_SOUKFORMATRC_BYTES})`);
  }
  const parsed = load(path, located);
  if (parsed === undefined) {
    return ignored('unreadable');
  }
  if (!parsed.ok || !isObject(parsed.value)) {
    return ignored(parsed.ok ? 'root must be a JSON object' : 'malformed JSONC');
  }
  const { values, warnings } = mapJsbeautifyrc(parsed.value, lang);
  return {
    path,
    warnings,
    layer: { source: JSBEAUTIFYRC_FILENAME, values }
  };
}
