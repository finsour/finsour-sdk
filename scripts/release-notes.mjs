#!/usr/bin/env node
// Prints one version's section of CHANGELOG.md, without its heading, for the GitHub release text.
//
//   node scripts/release-notes.mjs [version]     (default: the version in package.json)
//
// The release workflow writes this output to a file and gives it to `gh release create`. It exits 1
// when the CHANGELOG has no section for the version, or the section is empty: a release with no
// notes is a release nobody can read about, and release-check.mjs refuses it earlier for the same
// reason. Nothing here touches the network.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// The version a CHANGELOG heading names: `## [0.1.0-beta.0] - 2026-10-13` gives `0.1.0-beta.0`.
function headingVersion(line) {
  if (!line.startsWith('## ')) return null
  const first = line.slice(3).trim().split(' ')[0] ?? ''
  return first.replace(/^\[/, '').replace(/\]$/, '')
}

function isLinkDefinition(line) {
  return line.startsWith('[') && line.includes(']: ')
}

let version = process.argv[2]
if (!version) {
  const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'))
  version = pkg.version
}

const lines = readFileSync(join(packageRoot, 'CHANGELOG.md'), 'utf8').split('\n')
const start = lines.findIndex((line) => headingVersion(line) === version)
if (start === -1) {
  console.error(`release-notes: CHANGELOG.md has no section for ${version}`)
  process.exit(1)
}

const body = []
for (const line of lines.slice(start + 1)) {
  if (line.startsWith('## ') || isLinkDefinition(line)) break
  body.push(line)
}

const text = body.join('\n').trim()
if (text === '') {
  console.error(`release-notes: the CHANGELOG section for ${version} is empty`)
  process.exit(1)
}

console.log(text)
