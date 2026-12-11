# Releasing @finsour/sdk

A release is a tag. Push `vX.Y.Z` and `.github/workflows/release.yml` checks the tree, publishes to npm by trusted publishing (provenance is added automatically from a public repository) and creates the GitHub release from `CHANGELOG.md`. This file is the owner's one-time setup, the steps of each release, the 1.0 checklist and the order with the other two packages.

No session ever sees an npm token, and the repository never holds one. Nothing here is done by a script that has a credential.

## Publishing to npm: how it works now (since 1.0.0, 11 December 2026)

This section is the current truth and wins over anything older further down. Both packages follow it.

**Where things are**

| What                             | Value                                                                                                                                                                                                                                    |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| npm account                      | user `finsour` (owns the `@finsour` scope; no npm organisation is needed). Account email `tech@finsour.io`, which npm publishes in package metadata.                                                                                     |
| 2FA                              | on, mode "Authorization and writes", with a security key / authenticator held by the owner.                                                                                                                                              |
| Packages                         | `@finsour/sdk` and `@finsour/mcp`, both public, Apache-2.0, `latest` = 1.0.0. npm also lists a `0.0.0-stage` version it made itself during publishing; ignore it.                                                                        |
| Publishing access (each package) | "Require two-factor authentication and disallow bypass 2fa tokens". No npm token exists anywhere.                                                                                                                                        |
| Trusted publisher (each package) | GitHub Actions, user `finsour`, repository `finsour-sdk` / `finsour-mcp`, workflow `release.yml`, no environment, label `release`. **Stage only**: "Allow npm publish" is off, as npm recommends.                                        |
| Repositories                     | public, github.com/finsour/finsour-sdk and github.com/finsour/finsour-mcp, branch `main`. Pushes use the GitHub account `finsour` (not a personal account). Commits are authored `FinSour <315647220+finsour@users.noreply.github.com>`. |
| Order                            | the MCP depends on `@finsour/sdk` from npm (`^1.0.0`), so an SDK change the MCP needs is released first.                                                                                                                                 |

**A normal release (the workflow stages, a person approves)**

1. Make the change on `main`, with `npm run verify` green.
2. Bump the version in every place `npm run release:check` checks (for the MCP: `package.json`, `src/contract.ts` `SERVER_VERSION`, `server.json` twice, `manifest.json`, the `CHANGELOG.md` heading; for the SDK: `package.json`, `SDK_VERSION` in `src/contract.ts`, the `CHANGELOG.md` heading). Run `npm run release:check -- --tag vX.Y.Z`.
3. If the MCP needs a new SDK version, release the SDK first, then in finsour-mcp run `npm install --package-lock-only` **from inside the finsour-mcp folder** (never with `--prefix`: that once added the package to itself as a dependency), then `npm ci` and `npm run verify`, and commit `package-lock.json`.
4. Commit, push `main`, then push the tag: `git tag vX.Y.Z && git push origin vX.Y.Z`. The `Release` workflow verifies, builds and runs `npm stage publish` through OIDC (npm 11.15 or later). Nothing is installable yet.
5. Approve: on npmjs.com, avatar menu, Staged Packages, approve the version with 2FA (or `npm stage approve <stage-id>` in a terminal; `npm stage list` shows the id). Reject a bad one with `npm stage reject <stage-id>`.
6. Check: `npm view @finsour/<name> version` and, for the MCP, `npx -y @finsour/mcp@X.Y.Z --help` from an empty folder.

The two trusted-publisher links were saved on 11 December 2026 as "pending validation". npm asks for a release through the workflow before 13 December 2026 to validate them. If they have lapsed, add them again with the values in the table (package page, Settings, Trusted Publisher).

**By hand (only if the workflow cannot run)**

From a terminal where the person can answer the 2FA prompt (a non-interactive shell fails with `EOTP`):

```
npm login                    # web sign-in; npm emails a code on a new computer
npm whoami                   # finsour
npm publish --access public  # in the package folder; npm prints an auth URL, approve it with 2FA
```

For the SDK, `prepublishOnly` runs `release:check` and a fresh build first. For the MCP, run `release:check` and `verify` yourself first. Provenance is attached only to releases made by the workflow.

**How 1.0.0 went out (11 December 2026, for reference)**

1. Both histories were replaced by one clean commit each, authored by FinSour, with `CLAUDE.md` and `PLAN.md` left out (kept locally through `.git/info/exclude`). The full history is in the local branch `backup/pre-public-history`, which is never pushed. Then both repositories were made public.
2. A scan of both trees, both full histories, `dist/` and the API contract found no data-vendor names.
3. `@finsour/sdk` 1.0.0 was published by hand (above), then the MCP lockfile was regenerated against it, `npm audit fix` (in-range only) brought the MCP's runtime audit to 0, `verify` passed (546 tests), and `@finsour/mcp` 1.0.0 was published by hand.
4. The trusted publishers and the publishing-access setting were then set on both packages, and both `release.yml` files were switched from `npm publish` to `npm stage publish`.
5. The docs guide went live at https://docs.finsour.io/getting-started/mcp (finsour-suite #267, release #268).

## One-time setup (the owner's)

1. **Reserve the npm organisation `finsour`** on npmjs.com (a public organisation is free), and turn on two-factor authentication for every member. The package is `@finsour/sdk`.
2. **Create the GitHub repository** `finsour/finsour-sdk` and push this folder to it. npm attaches provenance only to a public repository, so make it public before the first release that should carry provenance. The address in `package.json` (`repository`, `homepage`, `bugs`) must be that repository: npm refuses provenance when `repository.url` is not the repository that ran the workflow, and `release:check` refuses a repository that is not on GitHub.
3. **The licence is Apache-2.0** (done: `LICENSE`, `"license": "Apache-2.0"` in `package.json`, `"private": true` removed). `npm run release:check` refuses a tree without them. The owner may still change it before the first publish (DECISIONS.md 11).
4. **Publish the first release, 1.0.0, by hand** with two-factor authentication, from the owner's own shell (see the next section): `npm publish --access public`, with no provenance. npm attaches a trusted publisher only to a package that already exists. If npm by then lets you configure one before the first publish, skip to step 5 and a tag.
5. **Configure the trusted publisher for later releases** on npmjs.com: the package, then Settings, then Trusted Publisher, then GitHub Actions. Organisation `finsour`, repository `finsour-sdk`, workflow filename `release.yml`, environment left empty. Then set the package to require two-factor authentication and disallow tokens, so the workflow is the only way in. Renaming `release.yml` breaks the trust: change the setting in the same move.
6. **Protect the tags.** A tag push publishes. In the repository settings, add a ruleset on the tag pattern `v*` so that only maintainers can create one.
7. **Pin the actions by SHA** before the repository goes public. The workflows use major-version tags (`actions/checkout@v4`) and say so in a comment.

### The first version, by hand

From the owner's own shell, on a clean checkout of the commit to release:

```bash
npm ci
npm run release:check
npm run verify
npm publish --access public
```

The first version is published by hand, so it has **no provenance**: say so in its CHANGELOG notes (`SECURITY.md` promises that). `publishConfig` no longer asks for provenance, so no flag is needed. For a prerelease add `--tag <name>`.

## Each release

1. In the platform repository (`../finsour`), make sure the API contract changes are **committed**. The check refuses a spec copied from a working tree.
2. Run `npm run spec:sync`, then `npm run generate`. Read the diff in `spec/` and `src/generated/`. `spec/SOURCE.json` must say `"uncommittedChanges": false` and name the platform commit.
3. Choose the version (SemVer; before 1.0 a minor version may still change names and types). Set it in `package.json` **and** as `SDK_VERSION` in `src/contract.ts`: `release:check` compares them, because `SDK_VERSION` is sent in `User-Agent`. Update the version in the README's Status section.
4. In `CHANGELOG.md`, move the `Unreleased` items into a new `## [x.y.z] - YYYY-MM-DD` section and leave an empty `## [Unreleased]` above it. Preview the release text with `node scripts/release-notes.mjs x.y.z`.
5. Run `npm run release:check` and `npm run verify`. Then run the live smoke with your own sandbox key, set in your own shell: `npm run build`, then `npm run smoke`.
6. Commit, open a pull request (CI runs on Node 20, 22 and 24) and merge it.
7. Tag the merge commit and push the tag: `git tag vX.Y.Z`, then `git push origin vX.Y.Z`. The tag must be `v` followed by the version in `package.json`, or the workflow's release check fails.
8. Watch the workflow. `verify` runs the checks and the build, `publish` publishes, `github-release` writes the release. A prerelease is published under the dist-tag named by its prerelease part (`0.1.0-beta.1` goes to `beta`) and never to `latest`. A stable version goes to `latest`.
9. Check it from a scratch folder, not from this one: `npm view @finsour/sdk dist-tags`, `npm install @finsour/sdk@beta`, `npm audit signatures`, and one example against the sandbox.

A dry run, from any branch: Actions, Release, Run workflow, with `dry_run` left on. It runs `release:check`, `verify` and `npm pack --dry-run` (which lists the files the package would hold), and publishes nothing. While the package is private it stops at the first check, which is the point.

If a release is wrong, do not unpublish it. Publish the next version, and run `npm deprecate @finsour/sdk@x.y.z "reason"` on the bad one.

## Order with the MCP server and Python

1. **This SDK first.** The MCP server, `@finsour/mcp`, depends on `"@finsour/sdk": "file:../finsour-sdk"` until this package is on npm (DECISIONS.md 2).
2. Then in `../finsour-mcp`, replace that dependency with a version range, and release the MCP server by its own `RELEASING.md`.
3. The Python SDK, `finsour`, is released on its own (`../finsour-python/RELEASING.md`). The two SDKs are one SDK in two languages, so a change in behaviour lands in both before either ships it.

## Moving to 1.0

- [x] **Production is deployed.** `DEFAULT_BASE_URL` is `https://gateway.finsour.io`; the staging fallback warning, the README sentences and the tests that asserted the staging default are gone (checked: no staging-default text remains in README, src or test; the staging host is named only in a `contract.ts` comment as not for customers). DECISIONS.md 10 is closed. `release:check` still refuses a stable version whose default is the staging gateway.
- [ ] **Platform follow-ups F-1 to F-6 have landed**. Each lets the SDK delete a client-side workaround that DECISIONS.md lists:
      1.0 ships with these client-side workarounds in place; each is deleted in a later release once its follow-up lands.
  - F-1, the retry table moves into the platform's contract: read the rules from the spec and delete `src/core/retry-policy.ts` (DECISIONS.md 4).
  - F-2, api-edge reads an inbound client request id: send that header and drop `X-Request-Id` (DECISIONS.md 7).
  - F-3, the spec gaps are expressed in the spec: delete the SDK's own "exactly one of" rules, the consent literal check, the refused document JSON body and the known response headers (DECISIONS.md 5).
  - F-4, webhook events are in the spec: generate the event types and delete the hand-written ones (DECISIONS.md 8).
  - F-5, `Retry-After` is sent on `REQUEST_IN_PROGRESS`: delete the one-second floor and its README note.
  - F-6, Node samples on the API pages: documentation only, nothing to delete here.
- [x] **The spec is re-synced from a committed platform tree** at the release commit: `spec/SOURCE.json` says `uncommittedChanges: false`, branch `development`, commit `304701b8` (the check enforces it).
- [ ] **The development dependencies are upgraded** (not done for 1.0): `vitest`, with its `tinypool` and `esbuild`. `npm audit --omit=dev` reports 0 vulnerabilities, and the package has no runtime dependencies. `npm audit` (development tools only) reports 4: 1 low, 1 moderate, 2 critical (`vitest`, `tinypool`, `esbuild`; the fix is `vitest@5`, a breaking change). They run only in development and CI, never in the published package.
- [ ] **One live smoke against production**, by the owner, with a production key: `npm run smoke -- --allow-production`. Those calls are real and charged. It is the owner's step in the publish procedure above, not done here.
- [x] **The CI extras** that DECISIONS.md 12 deferred to 1.0 (a push trigger, a scheduled spec drift check, changesets) are deferred past 1.0. None is a default.
- [x] **The README says 1.0**: remove the beta wording from Status, and set `1.0.0` in each place step 3 of Each release names.
