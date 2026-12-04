import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateTag, releaseMetadata, compareVersions, assertNotDowngrade, replaceBundle, slug } from '../scripts/publish-catalog.mjs';

const pkg = { name: '@muneris/sts-cli', version: '1.2.3' };
const commit = 'a'.repeat(40);
const release = { tag_name: 'v1.2.3', draft: false, prerelease: false, published_at: '2026-01-02T03:04:05Z' };

test('catalog publishing accepts only the stable tag of the package version', () => {
  assert.equal(validateTag('v1.2.3', pkg), '1.2.3');
  for (const tag of [undefined, '', 'main', '1.2.3', 'v1.2', 'v1.2.3-beta.1', 'v01.2.3', 'x1.2.3']) assert.throws(() => validateTag(tag, pkg), /stable release tag/);
  assert.throws(() => validateTag('v1.2.4', pkg), /does not match package version/);
  assert.throws(() => validateTag('v1.2.3', { ...pkg, name: 'other' }), /package name/);
});

test('catalog metadata comes from a published release and the tag commit', () => {
  assert.deepEqual(releaseMetadata('v1.2.3', pkg, release, commit), { name: '@muneris/sts-cli', version: '1.2.3', date: '2026-01-02', sourceCommit: commit });
  for (const bad of [undefined, { ...release, draft: true }, { ...release, prerelease: true }, { ...release, published_at: null }, { ...release, tag_name: 'v1.2.4' }]) {
    assert.throws(() => releaseMetadata('v1.2.3', pkg, bad, commit), /published GitHub release/);
  }
  assert.throws(() => releaseMetadata('v1.2.3', pkg, release, 'abc123'), /full commit hash/);
});

test('versions compare numerically, not as text', () => {
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
  assert.equal(compareVersions('1.10.0', '1.9.9'), 1);
  assert.equal(compareVersions('0.9.9', '0.10.0'), -1);
  assert.equal(compareVersions('2.0.0', '1.99.99'), 1);
});

test('an older release never replaces a newer catalog entry', () => {
  assert.throws(() => assertNotDowngrade({ version: '1.3.0' }, '1.2.3'), /Refusing to replace catalog version 1\.3\.0/);
  assertNotDowngrade({ version: '1.2.3' }, '1.2.3'); // repeating a failed run
  assertNotDowngrade({ version: '1.2.2' }, '1.2.3');
  assertNotDowngrade(undefined, '1.2.3');            // first publication
  assertNotDowngrade({ version: 'v9' }, '1.2.3');    // entry from an older numbering scheme
});

test('only this tool\'s folder is replaced, and stale files are removed', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sts-publish-catalog-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const tools = path.join(root, 'tools'), exported = path.join(root, 'export');
  await mkdir(path.join(tools, 'site/tools', slug), { recursive: true });
  await mkdir(path.join(tools, 'site/tools/other-tool'));
  await writeFile(path.join(tools, 'site/tools', slug, 'STALE.md'), 'old');
  await writeFile(path.join(tools, 'site/tools/other-tool/tool.json'), '{}');
  await mkdir(exported);
  await writeFile(path.join(exported, 'tool.json'), '{"name":"new"}');
  await replaceBundle(exported, tools);
  assert.deepEqual(await readdir(path.join(tools, 'site/tools', slug)), ['tool.json']);
  assert.equal(await readFile(path.join(tools, 'site/tools', slug, 'tool.json'), 'utf8'), '{"name":"new"}');
  assert.equal(await readFile(path.join(tools, 'site/tools/other-tool/tool.json'), 'utf8'), '{}');
  await assert.rejects(replaceBundle(exported, exported), /ENOENT|Not a MunerisTools checkout/);
});
