import { readFile, appendFile, mkdtemp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exportCatalog } from './export-catalog.mjs';

export function validateRelease(tag, pkg, lock) {
  if (pkg.name !== '@muneris/sts-cli') throw new Error('Unexpected npm package name');
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) throw new Error('This workflow publishes stable SemVer releases only');
  if (tag !== `v${pkg.version}`) throw new Error(`Release tag must be v${pkg.version}`);
  if (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version) {
    throw new Error('package.json and package-lock.json versions must match');
  }
  return `muneris-sts-cli-${pkg.version}.tgz`;
}

// After npm publication, publish-catalog.yml runs the release tag's own exporter and
// commits the result to MunerisTools. A tree that cannot be exported would leave the
// site without this release until another one is published. Run the real exporter on
// the real tree for the version being released, into a throwaway directory, and fail
// the release if it throws.
export async function validateCatalogExport(root, pkg, sourceCommit, date = new Date().toISOString().slice(0, 10)) {
  const temp = await mkdtemp(path.join(tmpdir(), 'sts-release-check-'));
  try {
    await exportCatalog(root, path.join(temp, 'export'), { name: pkg.name, version: pkg.version, date, sourceCommit });
  } catch (error) {
    throw new Error(`Catalog export fails for ${pkg.version}: ${error.message}`);
  } finally { await rm(temp, { recursive: true, force: true }); }
}

async function main() {
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
  const archive = validateRelease(process.env.STS_RELEASE_TAG, pkg, lock);
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  await validateCatalogExport(process.cwd(), pkg, commit);
  const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(pkg.name)}/${pkg.version}`, {
    signal: AbortSignal.timeout(20000), headers: { 'Cache-Control': 'no-cache' },
  });
  if (response.ok) throw new Error(`${pkg.name}@${pkg.version} is already published; do not republish`);
  if (response.status !== 404) throw new Error(`Cannot establish version availability: registry HTTP ${response.status}`);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `archive=${archive}\n`);
  console.log(`Validated ${process.env.STS_RELEASE_TAG}; catalog export succeeds; ${pkg.name}@${pkg.version} is not published.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
