# Development

## Requirements and commands

Node.js 22+ and npm:

```sh
npm ci
npm test
npm run test:package
node bin/sts.js --help
npm pack --dry-run
```

`npm test` compiles TypeScript and runs isolated Node test-runner tests. They use synthetic local HTTP servers, not Oracle, and require no credentials. `npm run test:package` packs the project, checks its file allowlist, installs it in a temporary directory, and invokes npm's actual `sts` shim. Dependency installation can require registry access.

## Project layout

```text
.github/         GitHub CI and contribution templates
bin/sts.js       npm command entry point
catalog/         Public catalog frame and explicitly reviewed screenshots
docs/            User and developer guides
scripts/         Package validation and public catalog export utilities
src/             TypeScript implementation
tests/           Offline tests and mock servers
```

Generated `dist/`, `node_modules/`, and package archives are ignored. `StsCli.json` belongs in the platform user application-data directory, never in the project.
Tests inject isolated stores through an unpackaged test runner; production has no
directory flag. Package checks exercise the real shim for help/version/parser exits
and the installed modules with an isolated store for stateful checks.

## Implementation map

| Module | Responsibility |
|---|---|
| `cli.ts` | Command tree, help, handlers |
| `auth.ts` | PKCE, cookies, login, refresh |
| `state.ts` | Version-2 company registry, legacy migration, profile snapshots, paths and locked atomic saves |
| `companies.ts` | Exact-key company commands, guarded login, expiry cleanup and persisted per-profile renewal scheduling |
| `identity.ts` | Derive organization from the Base64 client ID without modifying the original ID |
| `endpoints.ts` | Declarative read endpoint catalog |
| `requests.ts` | Input validation and request construction |
| `json.ts` | Node 22+ source-aware request JSON parsing; preserve numeric precision, never parse STS responses |
| `transport.ts` | Shared HTTP(S) streaming and compression decoding; buffered internal auth/feedback/update API |
| `responses.ts` | Automatic verbatim inline/file delivery above 16 KiB or 500 lines; private storage and receipts |
| `examples.ts` | Minimal structured request templates |
| `output.ts` | Local JSON results, errors and exit codes |
| `diagnostics.ts` | Certificate-failure guidance, explicit user-confirmation requirement, write-uncertainty hints |
| `feedback.ts` | Separate unauthenticated feedback service, private outbox/history, local configurable reminders and agent guidance |
| `updates.ts` | Advisory npm lookup, SemVer comparison and daily post-success stderr notices; isolated schedule, no installation |

Keep STS response JSON parsing out of the transport/execution path. Test Buffer equality,
not just parsed JSON equivalence: whitespace, numeric representations and trailing
newlines must survive unchanged, either inline or in the referenced file. An interrupted
body must not look complete. Large-response tests stream 128 MiB plain/compressed data,
verify hashes, boundaries, private permissions, cancellation and disk-failure cleanup.
All STS reads/calculator/writes share this handler. Preserve TLS diagnostics and write
uncertainty for transport, storage and output failures. Never retry a write to recover
its response. Auth/feedback/update outputs are not exported through this mechanism.

Automatic update notices run after successful non-quiet STS delivery, with a
1-second registry timeout and a separate daily reservation file. Never couple
notification errors to an STS exit code or auth persistence. Test registry access
through injected checkers; unpackaged CLI test runners disable real registry calls.
Local/help/dry-run and failed STS calls must not trigger automatic checks.

## Company state and renewal

Production mutations use `mutateCompanies` and atomic whole-registry persistence.
Request/auth builders receive only one coherent profile, never the full registry.
The API wrapper captures the active key, validates the request without network,
runs due-only maintenance and rebuilds against that same key's refreshed profile.
A concurrent selection cannot change the invocation's company. No request is retried.

Normal config prepares login separately from saved profiles. Login commits/selects
only on success; a same-company/hostname/username duplicate reports saved expiry.
Selection discards prepared configuration; deletion clears it only if it matches.
Successful login/refresh schedules +24h; Oracle failure schedules +1h. Expiry is
checked first and removes the entire token set rather than attempting recovery.
Manual refresh bypasses schedules for all profiles. Missing expiry is not guessed.
Maintenance rechecks under the lock and persists each company before continuing.
Keep persistence errors outside the Oracle-failure catch so rotated-token recovery
is retained and local save failures cannot be treated as retry/backoff events.

Offline tests cover migration, exact-key collisions, login failure/duplicates,
selection/deletion, profile-isolated rotation, schedule/backoff boundaries, expiry,
unknown metadata, pinned selection and full-registry recovery after save failure.

## Testing boundaries

Tests cover auth against mocks, token persistence/rotation, raw response bytes, endpoint
addressing, request construction, and actual package installation. GitHub Actions is
configured for Windows, macOS and Linux on Node 22 and 24. A configured matrix is not
proof of a successful remote CI run; inspect the workflow results after pushing.

Mock tests are the default. Live testing needs explicit approval for its location and
operation. Check writes are real transactions; calculator calls are non-persisting but
still use the service. Never use organization-wide discovery under location-limited
authorization. Keep live state outside the repository and avoid concurrent refreshes in
other clients.

## API references

- [Oracle STS Gen2 guide](https://docs.oracle.com/en/industries/food-beverage/simphony/omsstsg2api/)
- [Oracle Swagger](https://docs.oracle.com/en/industries/food-beverage/simphony/omsstsg2api/swagger.json)

Endpoint paths, methods and addressing were checked against Oracle's
published specification. IDM authentication endpoints are not part of that STS Swagger;
the PKCE implementation follows the previously tested client flow. Fresh mocked login
and real token refresh are separate forms of validation.

## Feedback testing

Feedback uses its own locked state beneath the profile's `feedback/` directory;
reminder counts must never rewrite auth state or change raw STS output/exit codes.
Use local HTTP mocks with synthetic content only. Tests cover 204 without parsing,
400/413/503/unexpected statuses, redirects, timeout uncertainty, identical-content
and concurrent-submit guards, exact body/ID/destination reuse, private recovery,
UTF-8/code-unit limits, reminders and agent consent guidance. The installed-package
smoke test exercises feedback status and preview without a network request.

Do not run the production feedback smoke POST without explicit approval: every
accepted POST creates a real row. Health is liveness only, not storage validation.
Free-form messages are user-approved input, not automatically collected diagnostics.

## Packaging

The npm package contains the launcher, compiled modules, license, README, changelog and
selected documentation. It does not include source fixtures, development scripts,
credentials, response dumps, private references, or build history. Keep `package.json`
`files` and the allowlist in `scripts/package-smoke.mjs` synchronized.

The README should stand alone on npmjs.com. Command help, examples, exit codes and docs
must describe the implementation, not future plans. Read CLI version from package metadata.

## Releases

Ordinary CI (`ci.yml`) does not publish. The separate `publish.yml` workflow runs
only when a **stable GitHub release is published**, which is the explicit release action.
Pushing commits/tags alone and saving a draft release do not publish to npm.

### Trusted publishing (recommended)

Configure the npm package's trusted publisher as:

- Provider: GitHub Actions
- Organization/user: `mbundgaard`
- Repository: `sts-cli`
- Workflow filename: `publish.yml`
- Environment: leave blank (the workflow does not declare one)

No `NPM_TOKEN` or `NODE_AUTH_TOKEN` secret is required. The Ubuntu publishing job has
`id-token: write` and uses npm 11 with GitHub OIDC. npm requires version 11.5.1+ for
trusted publishing. Provenance is requested on publication. Only GitHub-hosted runners
are used. See [npm's trusted-publisher guide](https://docs.npmjs.com/trusted-publishers/).

Release steps:

1. Bump `package.json` and `package-lock.json` to a new stable version, update the
   changelog, test, and push the reviewed changes. Version `0.3.0` is already published.
   Before tagging, run the release gate locally with the intended tag, for example
   `STS_RELEASE_TAG=v1.2.3 node scripts/release-check.mjs`. It contacts the npm registry.
2. Create a tag `v<version>` on that reviewed commit and publish its GitHub release.
3. The workflow validates the tagged source on Windows/macOS/Linux with Node 22/24,
   checks that the tag matches both package version fields in the lockfile, runs the
   real catalog exporter on the tagged tree, and refuses a version already present on
   npm. Registry errors fail closed.
4. It builds and package-tests the publishing checkout, packs it, and publishes the
   archive with provenance using short-lived OIDC authentication.
5. It then publishes the catalog bundle to the tools site (see below).
6. Verify registry metadata and a clean registry install. If a publish outcome is
   uncertain, inspect the registry before re-running anything. Never blindly retry.

Prereleases are deliberately skipped. Published versions are immutable. To release
another build, bump the version; do not rerun publication for an existing version.
Protect release tags and restrict who can publish GitHub releases. A matching workflow
file must exist in the tagged commit. Trusted publishing was verified for `0.3.0`;
local tests alone do not establish that a subsequent remote publication succeeded.

### MunerisTools catalog publishing

STS owns its public content. `catalog/tool.json` supplies catalog-only metadata;
`scripts/export-catalog.mjs` exports a fixed allowlist of README, changelog and guides
with four tabs (Overview, Commands, Authentication, Changelog), plus generated npm
release metadata. Security, contributing and development guides remain in the source
repository and are not separate catalog tabs. Relative documentation
links are anchored to the matching release commit. No duplicate documentation tree is
maintained, and none of these development scripts/catalog inputs enter the npm package.

The tools site (https://tools.muneris.cloud/) is built from `site/tools/<slug>/` in
`mbundgaard/MunerisTools`. Each tool publishes its own folder; the site does not poll
for releases. For STS the last job of `publish.yml` does this, after npm publication
has succeeded, by calling `.github/workflows/publish-catalog.yml` with the release tag:

1. Check out the release tag, and separately the publishing tooling.
2. `scripts/publish-catalog.mjs` checks that the tag is `v<package version>`, that it
   has a published GitHub release (not a draft or prerelease) and that the version is
   on npm. The registry can lag a publish by a few minutes, so that check retries.
3. It runs the tag's own exporter and replaces `site/tools/sts-cli/` in a MunerisTools
   clone. It refuses to replace a newer catalog version with an older one.
4. The workflow commits as `muneris-ci` with `site: publish sts-cli v<version>` and
   pushes to MunerisTools `main`. That push triggers the site's Pages deployment.
   Nothing is committed when the site already has the same bundle.

A catalog failure does not undo the npm release. Fix the cause, then re-run the failed
job, or run **Publish catalog to MunerisTools > Run workflow** with the tag
(`gh workflow run publish-catalog.yml -f tag=v1.2.3`). Running it again for the
current version is safe. A manual run takes its tooling from the branch it is started
on and its content from the tag.

The workflow needs the repository secret `MUNERISTOOLS_DEPLOY_KEY`: the private half of
an SSH deploy key (ed25519, no passphrase) whose public half is a write-enabled deploy
key named `sts-cli catalog publish` on MunerisTools. The key can write to that
repository only and does not expire. To rotate it, add a new deploy key there, update
the secret here, then delete the old key. It is never passed to the exporter.

Our exporter supplies the exact install command, button labels/URLs and agent guidance.
The site merely renders `release.json.actions` (command text or HTTPS link). It does not
construct npm commands, infer versions or decide which STS docs to display.

The exporter runs from the release tag, so an export failure cannot be fixed on main:
the site stays without that release until another one is published. The `0.6.0`
exporter rejected its own `- None.` placeholder this way; `0.6.1` fixed it. A release's
changelog must have a matching version heading, and its `Unreleased` section may be
absent, empty, or hold exactly the `- None.` placeholder. Two checks run the real
exporter on the real tree for the package version: the test
`this repository exports as a catalog release for its package version` (skipped only
while real notes are pending under `Unreleased`) and `scripts/release-check.mjs`, which
has no such exception and runs before `npm publish`.

For optional images, add reviewed public PNG/JPEG/GIF/WebP/AVIF files under
`catalog/screenshots/` and list their filenames in `catalog/tool.json`'s `screenshots`
array. Only listed files are copied. Review pixels and metadata for credentials,
tenant/customer data and private paths. No screenshots are currently listed.
Private references, token state, logs, arbitrary repo files and old website screenshots
are not copied. Symlinks and traversing image paths are rejected.

Until `0.6.1`, MunerisTools pulled this content with an hourly workflow that ran
`scripts/sync-catalog.mjs` from main and opened a pull request. That workflow and
script have been removed.

### Manual fallback

With explicit approval and local npm authentication, a reviewed archive can still be
published using `npm publish <archive.tgz> --access public`. Keep tokens out of source
control and chat. Remove/revoke unneeded long-lived write tokens after trusted publishing
has been verified.

See [CONTRIBUTING.md](../CONTRIBUTING.md) and [SECURITY.md](../SECURITY.md).
