// JSON schema of .soukformatrc, generated from the option catalogue and committed
// as schemas/soukformatrc.schema.json (see soukformatrcSchema.test.ts). PURE.
import { SUPPORTED_LANG_IDS } from '../types';
import { appliesToLanguage, type OptionEntry } from './optionCatalog';

type Json = Record<string, unknown>;

/** The names one option may take in a file: as the parser indexes them. */
function namesOf(entry: OptionEntry): string[] {
  const bare = entry.settingKey.replace(/^tidy\./, '');
  return entry.engine === 'prettier' ? [bare, entry.engineKey] : [bare];
}

function definitionOf(entry: OptionEntry): Json {
  const type =
    entry.type === 'string-list'
      ? { type: 'array', items: { type: 'string' } }
      : { type: entry.type, ...(entry.enum ? { enum: [...entry.enum] } : {}) };
  return { ...type, default: entry.default, description: entry.description };
}

function sectionOf(entries: readonly OptionEntry[]): Json {
  const refs = entries.flatMap((entry) =>
    namesOf(entry).map((name) => [name, { $ref: `#/definitions/${name}` }])
  );
  return { type: 'object', additionalProperties: false, properties: Object.fromEntries(refs) };
}

export function buildSoukformatrcSchema(catalog: readonly OptionEntry[]): Json {
  const sections = SUPPORTED_LANG_IDS.map((lang) => [
    lang,
    sectionOf(catalog.filter((entry) => appliesToLanguage(entry, lang)))
  ]);
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'Tidy Formatter project config (.soukformatrc)',
    // The reader accepts both, so the editor must not underline them.
    allowComments: true,
    allowTrailingCommas: true,
    type: 'object',
    additionalProperties: false,
    properties: {
      $schema: { type: 'string' },
      ...Object.fromEntries(sections),
      overrides: {
        type: 'array',
        description:
          'Options for the files a glob matches, applied after the language sections.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['files', 'options'],
          properties: {
            files: { type: 'string', minLength: 1 },
            options: sectionOf(catalog)
          }
        }
      }
    },
    definitions: Object.fromEntries(
      catalog.flatMap((entry) => namesOf(entry).map((name) => [name, definitionOf(entry)]))
    )
  };
}
