#!/usr/bin/env node
// Copies the platform's published API description into this repository, unchanged, and records
// where it came from.
//
//   node scripts/spec-sync.mjs [--from <platform checkout>] [--ref <git ref>]     (default: ../finsour, its working tree)
//
// With `--ref` (for example `origin/development`) the two files are read from that ref with `git show`, so the
// platform's working tree is neither read nor touched and `uncommittedChanges` is false by construction.
//
// Writes spec/api-edge.yaml, spec/api-edge.products.schemas.json and spec/SOURCE.json.
//
// WHY A COPY AND NOT A DEPENDENCY. Every `@finsour/*` package in the platform is private and never
// published, so this repository cannot depend on one. `api-edge.yaml` (with the products schema
// fragment emitted beside it) is the only artifact customers are allowed to code against — it is
// the contract the public documentation is generated from. Generating the SDK from that document
// alone keeps the SDK honest: it can do nothing a customer could not do with curl, and it cannot
// import an internal type by accident. The cost is that the copy goes stale, which is why
// SOURCE.json records the platform commit, whether the copy came from a dirty working tree, and
// when; `npm run generate:check` then fails when src/generated no longer matches spec/.
//
// The package root is resolved from this file's location, never from the working directory, so the
// script gives the same answer from any directory it is invoked in.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// The newest published dated version this SDK speaks (also `API_VERSION` in src/contract.ts). The spec's
// `FinSourVersionHeader` enum also lists 2027-01-01, whose document result the spec itself marks "not yet published";
// the SDK does not send it (DECISIONS.md 16).
const API_VERSION = '2026-11-01'
const SPEC_FILES = [
  'packages/api-contracts/openapi/api-edge.yaml',
  'packages/api-contracts/openapi/api-edge.products.schemas.json',
]

function parseFrom(argv) {
  const i = argv.indexOf('--from')
  if (i === -1) return resolve(packageRoot, '..', 'finsour')
  const value = argv[i + 1]
  if (!value || value.startsWith('--')) {
    console.error('spec-sync: --from needs a directory')
    process.exit(2)
  }
  return resolve(value)
}

function parseRef(argv) {
  const i = argv.indexOf('--ref')
  if (i === -1) return null
  const value = argv[i + 1]
  if (!value || value.startsWith('--')) {
    console.error('spec-sync: --ref needs a git ref')
    process.exit(2)
  }
  return value
}

function git(from, ...args) {
  return execFileSync('git', ['-C', from, ...args], { encoding: 'utf8' }).trim()
}

function gitShow(from, object) {
  return execFileSync('git', ['-C', from, 'show', object], { maxBuffer: 256 * 1024 * 1024 })
}

const from = parseFrom(process.argv.slice(2))
const ref = parseRef(process.argv.slice(2))

for (const rel of SPEC_FILES) {
  if (ref === null && !existsSync(join(from, rel))) {
    console.error(`spec-sync: ${join(from, rel)} does not exist; is --from a platform checkout?`)
    process.exit(1)
  }
}

const specDir = join(packageRoot, 'spec')
mkdirSync(specDir, { recursive: true })

for (const rel of SPEC_FILES) {
  const name = rel.slice(rel.lastIndexOf('/') + 1)
  if (ref === null) copyFileSync(join(from, rel), join(specDir, name))
  else writeFileSync(join(specDir, name), gitShow(from, `${ref}:${rel}`))
  console.log(`spec-sync: copied ${name}`)
}

const source = {
  repository: 'finsour',
  commit: git(from, 'rev-parse', ref ?? 'HEAD'),
  branch:
    ref === null ? git(from, 'rev-parse', '--abbrev-ref', 'HEAD') : ref.replace(/^origin\//, ''),
  uncommittedChanges:
    ref === null && git(from, 'status', '--porcelain', '--', ...SPEC_FILES) !== '',
  syncedAt: new Date().toISOString(),
  apiVersion: API_VERSION,
  note: 'When uncommittedChanges is true the spec was copied from a working tree; re-run npm run spec:sync once the platform commits it.',
}

writeFileSync(join(specDir, 'SOURCE.json'), `${JSON.stringify(source, null, 2)}\n`)
console.log(`spec-sync: wrote SOURCE.json (${source.commit.slice(0, 8)} on ${source.branch})`)
