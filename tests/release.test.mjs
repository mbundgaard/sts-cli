import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateRelease, validateCatalogExport } from '../scripts/release-check.mjs';
import { documents } from '../scripts/export-catalog.mjs';

const pkg = { name: '@muneris/sts-cli', version: '1.2.3' };
const lock = { version: '1.2.3', packages: { '': { version: '1.2.3' } } };
test('release gate returns archive name for a matching stable tag', () => {
  assert.equal(validateRelease('v1.2.3', pkg, lock), 'muneris-sts-cli-1.2.3.tgz');
});
test('release gate rejects missing or mismatched tags', () => {
  for (const tag of [undefined, 'main', '1.2.3', 'v1.2.4']) assert.throws(() => validateRelease(tag, pkg, lock), /Release tag/);
});
test('release gate rejects inconsistent lockfile versions', () => {
  assert.throws(() => validateRelease('v1.2.3', pkg, { ...lock, version: '1.2.2' }), /versions must match/);
  assert.throws(() => validateRelease('v1.2.3', pkg, { ...lock, packages: {} }), /versions must match/);
});
test('release gate refuses unexpected packages and prerelease versions', () => {
  assert.throws(() => validateRelease('v1.2.3', { ...pkg, name: 'other' }, lock), /package name/);
  assert.throws(() => validateRelease('v1.2.3-beta.1', { ...pkg, version: '1.2.3-beta.1' }, lock), /stable SemVer/);
});

const commit = 'a'.repeat(40);
async function tree(t, changelog) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sts-release-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'docs')); await mkdir(path.join(root, 'catalog'));
  await writeFile(path.join(root, 'package.json'), JSON.stringify(pkg));
  await writeFile(path.join(root, 'catalog/tool.json'), await readFile('catalog/tool.json', 'utf8'));
  for (const [input] of documents) await writeFile(path.join(root, input), '# Public docs\n');
  await writeFile(path.join(root, 'CHANGELOG.md'), changelog);
  return root;
}
test('release gate runs the catalog exporter on the tree and leaves nothing behind', async t => {
  const root = await tree(t, '# Changelog\n\n## Unreleased\n\n- None.\n\n## 1.2.3 - 2026-01-01\n\n- Public release\n');
  const before = (await readdir(root, { recursive: true })).sort();
  await validateCatalogExport(root, pkg, commit);
  assert.deepEqual((await readdir(root, { recursive: true })).sort(), before);
});
test('release gate fails when the tree cannot be exported for the released version', async t => {
  const unpublished = await tree(t, '# Changelog\n\n## Unreleased\n\n- Not published\n\n## 1.2.3 - 2026-01-01\n\n- Public release\n');
  await assert.rejects(validateCatalogExport(unpublished, pkg, commit), /Catalog export fails for 1\.2\.3: .*unreleased notes/);
  const unlisted = await tree(t, '# Changelog\n\n## Unreleased\n\n## 1.2.2 - 2026-01-01\n\n- Older release\n');
  await assert.rejects(validateCatalogExport(unlisted, pkg, commit), /Catalog export fails for 1\.2\.3: .*does not identify this release/);
  await assert.rejects(validateCatalogExport(unpublished, pkg, 'not-a-commit'), /Catalog export fails/);
});
// The catalog tests above and in catalog.test.mjs use synthetic changelogs. This one runs
// the real exporter on this repository as it stands, for the version in package.json,
// so a release commit that cannot be exported fails before it is tagged. While real
// notes are pending under Unreleased the tree is not a release yet and the test is
// skipped; scripts/release-check.mjs applies the same gate without that exception.
test('this repository exports as a catalog release for its package version', async t => {
  const changelog = await readFile('CHANGELOG.md', 'utf8');
  const section = changelog.split(/^## /m).find(part => /^Unreleased\s*\n/.test(part)) ?? '';
  const pending = section.split('\n').slice(1).map(line => line.trim()).filter(line => line && line !== '- None.');
  if (pending.length) { t.skip('Notes are pending under Unreleased; not a release commit'); return; }
  await validateCatalogExport(process.cwd(), JSON.parse(await readFile('package.json', 'utf8')), commit);
});
