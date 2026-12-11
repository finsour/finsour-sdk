#!/usr/bin/env node
// Refuses a release that is not ready. Run as `npm run release:check` (the release workflow runs it
// first, and `prepublishOnly` runs it again before any `npm publish`).
//
//   node scripts/release-check.mjs [--tag vX.Y.Z]
//
// It prints every problem it finds, plainly, and exits 1 if there is one. It exits 2 when it is
// called wrongly. It reads files only: it runs no build, no test and no network call.
//
// WHAT IT REFUSES, AND WHY EACH ONE IS A RULE AND NOT A REMINDER
//   - `"private": true`. The owner removes it together with the licence decision (DECISIONS.md 11);
//     until then nothing may be published, by this script's workflow or by hand.
//   - No LICENSE file or no `license` field. A package on a public registry without a licence
//     grants its users nothing.
//   - `spec/SOURCE.json` saying `uncommittedChanges: true`. The SDK is generated from the platform's
//     published API description; a release built from a working tree that was never committed
//     cannot be traced to a platform commit, and nobody can regenerate it later.
//   - A version with no CHANGELOG entry. The GitHub release text is cut from that entry.
//   - A staging `DEFAULT_BASE_URL` on a version that is not a prerelease. A 1.0 that defaults to the
//     staging gateway would send every customer's first call to a host that is not production.
//   - `SDK_VERSION` in src/contract.ts differing from package.json. It is sent in `User-Agent`, so
//     a mismatch makes every support trace lie about which release made the call.
//   - A tag that is not `v` plus the version, when `--tag` is given (the workflow gives it on a tag).
//
// The package root is resolved from this file's location, never from the working directory.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const problems = []

function fail(message) {
  problems.push(message)
}

function readText(relativePath) {
  return readFileSync(join(packageRoot, relativePath), 'utf8')
}

function readJson(relativePath) {
  try {
    return JSON.parse(readText(relativePath))
  } catch {
    return null
  }
}

function parseTag(argv) {
  const index = argv.findIndex((arg) => arg === '--tag' || arg.startsWith('--tag='))
  if (index === -1) return null
  const arg = argv[index]
  const value = arg.startsWith('--tag=') ? arg.slice('--tag='.length) : argv[index + 1]
  if (!value || value.startsWith('--')) {
    console.error('release-check: --tag needs a value, for example --tag v0.1.0-beta.0')
    process.exit(2)
  }
  return value
}

// The version a CHANGELOG heading names: `## [0.1.0-beta.0] - 2026-10-13` gives `0.1.0-beta.0`.
function headingVersion(line) {
  if (!line.startsWith('## ')) return null
  const first = line.slice(3).trim().split(' ')[0] ?? ''
  return first.replace(/^\[/, '').replace(/\]$/, '')
}

const pkg = readJson('package.json')
if (pkg === null || typeof pkg.version !== 'string') {
  console.error('release-check: package.json is missing or has no version')
  process.exit(2)
}
const version = pkg.version
const isPrerelease = version.includes('-')

if (pkg.private === true) {
  fail('package.json has "private": true. Remove it when the licence is chosen (RELEASING.md).')
}

const licenceFiles = ['LICENSE', 'LICENCE'].flatMap((n) => [n, `${n}.md`, `${n}.txt`])
if (!licenceFiles.some((name) => existsSync(join(packageRoot, name)))) {
  fail('There is no LICENSE file. Add one when the licence is chosen (RELEASING.md).')
}
if (typeof pkg.license !== 'string' || pkg.license.trim() === '') {
  fail('package.json has no "license" field. Add the licence identifier (RELEASING.md).')
}

if (typeof pkg.repository?.url !== 'string' || !pkg.repository.url.includes('github.com/')) {
  fail('package.json "repository.url" is not a GitHub URL (provenance needs the repository).')
}

const source = readJson('spec/SOURCE.json')
if (source === null) {
  fail('spec/SOURCE.json is missing or unreadable. Run npm run spec:sync.')
} else if (source.uncommittedChanges === true) {
  fail('spec/SOURCE.json has uncommittedChanges: true. Re-sync from a committed platform tree.')
} else if (source.uncommittedChanges !== false) {
  fail('spec/SOURCE.json does not say whether the spec was committed. Run npm run spec:sync.')
}

if (!existsSync(join(packageRoot, 'CHANGELOG.md'))) {
  fail('There is no CHANGELOG.md.')
} else {
  const lines = readText('CHANGELOG.md').split('\n')
  if (!lines.some((line) => headingVersion(line) === version)) {
    fail(`CHANGELOG.md has no entry for ${version}. Add a "## [${version}] - date" section.`)
  }
}

const contract = readText('src/contract.ts')
const baseUrl = /export const DEFAULT_BASE_URL\s*=\s*'([^']+)'/.exec(contract)
const sdkVersion = /export const SDK_VERSION\s*=\s*'([^']+)'/.exec(contract)

if (baseUrl === null) {
  fail('DEFAULT_BASE_URL was not found in src/contract.ts. Update this check to match.')
} else if (baseUrl[1].includes('staging') && !isPrerelease) {
  fail(`DEFAULT_BASE_URL is still the staging gateway (${baseUrl[1]}) on a release version.`)
}

if (sdkVersion === null) {
  fail('SDK_VERSION was not found in src/contract.ts. Update this check to match.')
} else if (sdkVersion[1] !== version) {
  fail(`SDK_VERSION is ${sdkVersion[1]} in src/contract.ts but package.json says ${version}.`)
}

const tag = parseTag(process.argv.slice(2))
if (tag !== null && tag !== `v${version}`) {
  fail(`The tag is ${tag} but package.json says ${version}. The tag must be v${version}.`)
}

if (problems.length > 0) {
  console.error(`release-check: ${problems.length} problem(s) stop this release:`)
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

console.log(`release-check: ok (${pkg.name} ${version})`)
