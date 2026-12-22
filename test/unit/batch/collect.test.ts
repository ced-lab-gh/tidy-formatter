// Which files a batch run looks at.
import assert from 'node:assert/strict';
import {
  changedUris,
  compileExclusions,
  isBatchFile,
  uniqueUris
} from '../../../src/batch/collect';

describe('batch/collect : supported files', () => {
  it('keeps the extensions Tidy formats, whatever their case', () => {
    for (const path of ['a.js', 'a.MJS', 'x/y.tsx', 'a.jsonc', 'a.vue', 'a.htm', 'a.less']) {
      assert.equal(isBatchFile(path), true, path);
    }
    for (const path of ['a.md', 'a.js.map', 'js', 'a.png', 'a.yaml']) {
      assert.equal(isBatchFile(path), false, path);
    }
  });
});

describe('batch/collect : exclusions', () => {
  it('always leaves node_modules, .git and dist out, at any depth', () => {
    const excluded = compileExclusions();
    assert.equal(excluded('node_modules/a.js'), true);
    assert.equal(excluded('pkg/node_modules/b/a.js'), true);
    assert.equal(excluded('.git/a.json'), true);
    assert.equal(excluded('web/dist/a.css'), true);
    assert.equal(excluded('src/distance.css'), false);
    assert.equal(excluded('src/dist.js'), false);
  });

  it('leaves minified files and npm lock files out of a walk, and nothing that looks like them', () => {
    const excluded = compileExclusions();
    for (const path of ['jquery.min.js', 'web/lib/a.min.css', 'package-lock.json', 'app/package-lock.json', 'npm-shrinkwrap.json']) {
      assert.equal(excluded(path), true, path);
    }
    for (const path of ['src/admin.js', 'min.js', 'package.json', 'src/a.minimal.css']) {
      assert.equal(excluded(path), false, path);
    }
  });

  it('honours files.exclude and search.exclude, a when clause included', () => {
    const excluded = compileExclusions(
      { '**/*.min.js': true, out: { when: '$(basename).ts' }, 'src/kept': false },
      { '**/{build,vendor}/**': true, 'gen/**': true }
    );
    assert.equal(excluded('a/b.min.js'), true);
    assert.equal(excluded('out/a.js'), true);
    assert.equal(excluded('src/kept/a.js'), false);
    assert.equal(excluded('x/build/a.js'), true);
    assert.equal(excluded('vendor/a.js'), true);
    assert.equal(excluded('gen/a.js'), true);
  });

  it('anchors a pattern without a leading globstar at the folder root, as VS Code does', () => {
    const excluded = compileExclusions({ out: true, '*.json': true });
    assert.equal(excluded('out/a.js'), true);
    assert.equal(excluded('src/out/a.js'), false);
    assert.equal(excluded('a.json'), true);
    assert.equal(excluded('src/a.json'), false);
  });
});

describe('batch/collect : Git changes', () => {
  const uri = (path: string) => ({ path, toString: () => `file://${path}` });
  const change = (path: string) => ({ uri: uri(path) });

  it('unites the four lists of every repository without repeating a file', () => {
    const found = changedUris([
      {
        workingTreeChanges: [change('/a.js'), change('/b.js')],
        indexChanges: [change('/a.js')],
        mergeChanges: [change('/c.js')],
        untrackedChanges: [change('/d.js')]
      },
      { workingTreeChanges: [change('/e.js')], indexChanges: [], mergeChanges: [] }
    ]);
    assert.deepEqual(
      found.map((u) => u.path),
      ['/a.js', '/b.js', '/c.js', '/d.js', '/e.js']
    );
  });

  it('uniqueUris keeps the first of each', () => {
    assert.equal(uniqueUris([uri('/a'), uri('/a'), uri('/b')]).length, 2);
  });
});
