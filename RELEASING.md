# Releasing @finsour/sdk

A release is a tag. Push `vX.Y.Z` and `.github/workflows/release.yml` checks the tree, publishes to npm by trusted publishing (provenance is added automatically from a public repository) and creates the GitHub release from `CHANGELOG.md`. This file is the owner's one-time setup, the steps of each release, the 1.0 checklist and the order with the other two packages.

No session ever sees an npm token, and the repository never holds one. Nothing here is done by a script that has a credential.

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
