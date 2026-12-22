// The public documentation the claim tests read: the listing (README.md) and the
// pages it links to (docs/*.md).
import { readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../../..');

/** docs/*.md, alphabetical, as repo-relative paths. */
export function docPages(): string[] {
  return readdirSync(path.join(REPO_ROOT, 'docs'))
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => `docs/${name}`);
}

/** README.md followed by every docs page. */
export function readPublicDocs(): string {
  return ['README.md', ...docPages()]
    .map((file) => readFileSync(path.join(REPO_ROOT, file), 'utf8'))
    .join('\n');
}
