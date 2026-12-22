// Which files a batch run looks at: the supported extensions, the exclusions and
// the union of Git's change lists. PURE: the search itself is the command's.
import { compileFilesGlob, patternMatches, preparePath } from '../ignore/glob';

export const BATCH_EXTENSIONS: readonly string[] = [
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'mts',
  'cts',
  'tsx',
  'css',
  'scss',
  'less',
  'html',
  'htm',
  'json',
  'jsonc',
  'vue'
];

export const FIND_INCLUDE = `**/*.{${BATCH_EXTENSIONS.join(',')}}`;

/** Never walked, whatever the settings say. */
export const FIND_EXCLUDE = '**/{node_modules,.git,dist}/**';

/**
 * Generated files a walk leaves out: nobody means to reformat them with a folder.
 * A file picked by name in the Explorer is still taken.
 */
const GENERATED: readonly string[] = [
  '**/*.min.*',
  '**/package-lock.json',
  '**/npm-shrinkwrap.json'
];

export const FILE_LIMIT = 5000;

export function isBatchFile(path: string): boolean {
  const extension = /\.([^./\\]+)$/.exec(path)?.[1];
  return extension !== undefined && BATCH_EXTENSIONS.includes(extension.toLowerCase());
}

/** `a{b,c}d` as `abd` and `acd`: VS Code globs have braces, the matcher has not. */
function expandBraces(glob: string): readonly string[] {
  const braces = /\{([^{}]*)\}/.exec(glob);
  if (braces === null) return [glob];
  const head = glob.slice(0, braces.index);
  const tail = glob.slice(braces.index + braces[0].length);
  return braces[1].split(',').flatMap((part) => expandBraces(`${head}${part}${tail}`));
}

/**
 * A test on a path relative to its workspace folder, from `files.exclude` and
 * `search.exclude`. A `{ when }` entry counts as excluded: leaving a file alone
 * is the safe reading.
 */
export function compileExclusions(
  ...settings: readonly (Readonly<Record<string, unknown>> | undefined)[]
): (relativePath: string) => boolean {
  const globs = settings.flatMap((entries) =>
    Object.entries(entries ?? {})
      .filter(([, value]) => value !== false)
      .map(([glob]) => glob)
  );
  const patterns = [FIND_EXCLUDE, ...GENERATED, ...globs]
    .flatMap(expandBraces)
    // VS Code anchors at the folder root; a bare gitignore name matches anywhere.
    .map((glob) => compileFilesGlob(glob.startsWith('**') ? glob : `/${glob}`))
    .flatMap((pattern) => (pattern === undefined ? [] : [pattern]));

  return (relativePath) => {
    const prepared = preparePath(relativePath);
    return patterns.some((pattern) => patternMatches(pattern, prepared));
  };
}

export function uniqueUris<U extends { toString(): string }>(uris: readonly U[]): U[] {
  return [...new Map(uris.map((uri) => [uri.toString(), uri])).values()];
}

/** The part of the Git extension's repository state read here. */
export interface GitChanges<U> {
  readonly workingTreeChanges: readonly { readonly uri: U }[];
  readonly indexChanges: readonly { readonly uri: U }[];
  readonly mergeChanges: readonly { readonly uri: U }[];
  readonly untrackedChanges?: readonly { readonly uri: U }[];
}

export function changedUris<U extends { toString(): string }>(
  repositories: readonly GitChanges<U>[]
): U[] {
  return uniqueUris(
    repositories.flatMap((state) =>
      [
        ...state.workingTreeChanges,
        ...state.indexChanges,
        ...state.mergeChanges,
        ...(state.untrackedChanges ?? [])
      ].map((change) => change.uri)
    )
  );
}
