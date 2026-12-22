// The shipped .soukformatrc JSON schema is generated from the option catalogue.
// This fails when they drift; `UPDATE_SCHEMA=1` rewrites the committed file.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OPTION_CATALOG } from '../../../src/config/optionCatalog';
import { parseSoukformatrc } from '../../../src/config/soukformatrc';
import { buildSoukformatrcSchema } from '../../../src/config/soukformatrcSchema';
import { SUPPORTED_LANG_IDS } from '../../../src/types';

const ROOT = join(__dirname, '..', '..', '..');
const SCHEMA_PATH = join(ROOT, 'schemas', 'soukformatrc.schema.json');

interface Section {
  additionalProperties: boolean;
  properties: Record<string, { $ref: string }>;
}

describe('config : the .soukformatrc JSON schema', () => {
  const schema = buildSoukformatrcSchema(OPTION_CATALOG);
  const properties = schema.properties as Record<string, Section>;
  const definitions = schema.definitions as Record<string, { default: unknown }>;

  it('matches the committed schemas/soukformatrc.schema.json', () => {
    if (process.env.UPDATE_SCHEMA === '1') {
      writeFileSync(SCHEMA_PATH, `${JSON.stringify(schema, null, 2)}\n`);
    }
    assert.deepStrictEqual(JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')), schema);
  });

  it('allows $schema, one section per language and overrides, nothing else', () => {
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(
      Object.keys(properties).sort(),
      ['$schema', 'overrides', ...SUPPORTED_LANG_IDS].sort()
    );
  });

  it('offers per language only keys the parser accepts without a warning', () => {
    for (const lang of SUPPORTED_LANG_IDS) {
      const section = properties[lang];
      assert.equal(section.additionalProperties, false);
      const keys = Object.keys(section.properties);
      assert.ok(keys.includes('indent'), lang);
      for (const key of keys) {
        const value = definitions[key].default;
        const text = JSON.stringify({ [lang]: { [key]: value } });
        assert.deepEqual(parseSoukformatrc(text, lang, '/x').warnings, [], `${lang}.${key}`);
      }
    }
    assert.ok(properties.typescript.properties.semi);
    assert.ok(properties.typescript.properties['prettier.semi']);
    assert.equal(properties.css.properties.semi, undefined);
  });

  it('is wired in the manifest', () => {
    const { contributes } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      contributes: { jsonValidation: unknown; languages: unknown };
    };
    assert.deepEqual(contributes.jsonValidation, [
      { fileMatch: '.soukformatrc', url: './schemas/soukformatrc.schema.json' }
    ]);
    assert.deepEqual(contributes.languages, [{ id: 'jsonc', filenames: ['.soukformatrc'] }]);
  });
});
