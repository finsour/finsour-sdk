#!/usr/bin/env node
// Generates src/generated/** from spec/.
//
//   node scripts/generate.mjs            write operations.ts, types.ts and aliases.ts
//   node scripts/generate.mjs --check    write nothing; exit 1 naming every file that is stale
//
// WHAT COMES OUT
//   operations.ts  the operation table: one `OperationMeta` (src/contract.ts) per customer API, with the input and
//                  output JSON Schemas dereferenced completely, so an MCP tool can take them as they are.
//   types.ts       openapi-typescript's reading of spec/api-edge.yaml, PRUNED (see below), then `<Operation>Input` /
//                  `<Operation>Output` aliases pointing at the right component types.
//   aliases.ts     `export type { ... } from './types'` for those aliases alone. src/index.ts re-exports this file
//                  rather than types.ts, because types.ts also exports `components`, which is the spec's shape and not
//                  the SDK's surface.
//
// WHY types.ts IS PRUNED. openapi-typescript writes four things: `paths` and `operations` (every route and its
// parameters, bodies and responses), `webhooks` and `$defs` (empty aliases) and `components`. The SDK reads only
// `components['schemas'][...]`, through the aliases, yet the unpruned file was 269 KB and tsup inlined all of it into
// `dist/index.d.ts` (459 KB), which every consumer's compiler then parsed. So the TypeScript nodes openapi-typescript
// returns are filtered BEFORE they are printed:
//   1. a top-level declaration survives only if something that survives refers to it (`paths` and `operations` are
//      referred to by nothing in `components`, so they go; so do `webhooks` and `$defs`);
//   2. inside `components`, a member survives only if it is reachable, through `components["..."]["..."]` references,
//      from a schema an alias names or from KEPT_SCHEMAS. The error `responses`, the `headers` and the `parameters`
//      are referenced by no kept schema, so they go, with the per-API `*Request` schemas and the other schemas
//      nothing in the SDK uses (160 of 238 schemas are kept at the time of writing).
// REJECTED: pruning the spec before openapi-typescript reads it. The schemas span two files and three levels of `$ref`
// (see below), and a pruner that gets one reference wrong silently changes a type; the node walk follows the
// references the printed types really contain, and a root that is missing from the spec fails the run.
//
// WHICH OPERATIONS. Every path operation whose operationId is `<family>.<name>` (`vehicle.rc`), minus `x-internal: true`
// and minus EXCLUDED_OPERATIONS. The unnamed routes (`readRequest`, `listProducts`, ...) have no dot, and the run routes
// (`composite.runs.read`, `flows.runs.start`, ...) have more than one: neither is an API in the catalogue, and the
// composite run routes are written by hand in src/resources/composite.ts (Finsour Flows have no resource yet). The family (the part before the dot) must be one of FAMILIES; a new family fails the
// run, because a new family needs a resource class and the contract's list updated first.
//
// WHY THE SCHEMAS ARE DEREFERENCED HERE AND NOT LEFT TO THE CONSUMER. The spec spreads one API across two files and
// three levels of `$ref` (`VehicleRcRequest` -> `VehicleRcInput` -> a proxy -> the JSON fragment -> `VehicleRegistration`).
// The MCP server hands each schema to a model host as a tool's input schema, and a host cannot follow a `$ref` into a
// file it has never seen. Cycles are cut to `{}` and counted; the spec has none today, and the run prints how many.
//
// DESCRIPTIONS KEEP THEIR PARAGRAPHS. `description` is the spec's text with whitespace collapsed inside each paragraph and
// the paragraphs joined by a blank line; `summary` is one collapsed line. The first paragraph describes the API, and the
// later ones tell an HTTP caller how to send the request, so a consumer that wants only the former takes the first.
//
// A DOCUMENT API IS DIFFERENT. Its only request body worth sending is multipart (a `file` part and an optional
// `payload`), so its `inputSchema` is the empty object schema. The spec also lists an `application/json` body carrying
// `input.objectKey`, which the platform always refuses until a presigned upload exists; it is never read here, so it
// can never reach a tool schema. The `outputSchema` is the result a succeeded job carries (`<Name>Response`'s `data`):
// the 202 only carries a job id, and the customer's reason to call is the extracted fields.
//
// CONSENT IS READ FROM THE PROSE. The spec cannot say "options.consent is required" in a schema (platform follow-up
// F-3), but every consent-bound operation's description says "`options.consent` is mandatory". The derived set is
// compared with CONSENT_REQUIRED_OPERATIONS in src/contract.ts and the run FAILS on any difference: a new
// consent-bound API cannot reach customers unmarked, and the contract's list cannot go stale.
//
// REJECTED: reading the lists out of the TypeScript contract by importing it (Node 20 cannot run a .ts file, and
// duplicating them here would drift). They are read from the contract's text instead, which is why the arrays in
// src/contract.ts must stay `export const NAME = [ ... ] as const` with plain string literals.
//
// The package root comes from this file's location, never from the working directory.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parse as parseYaml } from 'yaml'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PRODUCTS_FILE = 'api-edge.products.schemas.json'
const GENERATED_FILES = ['operations.ts', 'types.ts', 'aliases.ts']
const HEADER = '// GENERATED by scripts/generate.mjs from spec/ — do not edit.'
const CONSENT_MARKER = '`options.consent` is mandatory'
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']
const DROPPED_KEYWORDS = new Set(['$schema', '$id'])
// Schemas types.ts keeps although no alias names them: the success and failure envelopes and the error object (what
// every response is wrapped in), the per-request options, the 202 body a document upload answers, and the job and
// read-surface bodies the hand-written resources describe. Anything they refer to comes with them.
const KEPT_SCHEMAS = [
  'EdgeRequestOptions',
  'EdgeSuccessEnvelope',
  'EdgeFailureEnvelope',
  'EdgeApiError',
  'EdgeAcceptedData',
  'EdgeAcceptedResponse',
  'OcrJobStatusResponse',
  'OcrJobResultFailure',
  'EdgeProductList',
  'EdgeProductListResponse',
  'EdgeAccountBalance',
  'EdgeAccountBalanceResponse',
  'OcrLeanAccepted',
  'OcrLeanJobEnvelope',
  'EdgeCompositeAccepted',
  'EdgeCompositeAcceptedResponse',
  'EdgeCompositeRun',
  'EdgeCompositeRunResponse',
  'CompositeOtpRequest',
]

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function collapse(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Keeps the paragraph breaks of a description and collapses whitespace inside each paragraph. A folded YAML block
 * (`>-`) turns a blank line into "\n" and folds every other line break into a space, so a "\n" in the parsed text is a
 * paragraph break. Paragraphs are joined with "\n\n". The first paragraph is the API's own description; the later ones
 * are instructions about the HTTP request (multipart, `options.consent`), which an MCP tool must be able to leave out.
 */
function paragraphs(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((paragraph) => collapse(paragraph))
    .filter((paragraph) => paragraph !== '')
    .join('\n\n')
}

function pascal(operationId) {
  return operationId
    .split('.')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
}

// ---------------------------------------------------------------------------------------------------------------
// Inputs: the two spec files and the three lists the contract owns
// ---------------------------------------------------------------------------------------------------------------

export function readSpec(root = ROOT) {
  const specDir = join(root, 'spec')
  return {
    yaml: parseYaml(readFileSync(join(specDir, 'api-edge.yaml'), 'utf8')),
    json: JSON.parse(readFileSync(join(specDir, PRODUCTS_FILE), 'utf8')),
  }
}

function readConstArray(source, name) {
  const match = new RegExp(`export const ${name}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*as const`).exec(
    source,
  )
  if (match === null) {
    throw new Error(`generate: src/contract.ts has no \`export const ${name} = [...] as const\``)
  }
  const body = match[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  return [...body.matchAll(/'([^']+)'/g)].map((entry) => entry[1])
}

export function readContract(root = ROOT) {
  const source = readFileSync(join(root, 'src', 'contract.ts'), 'utf8')
  return {
    families: readConstArray(source, 'FAMILIES'),
    consentRequired: readConstArray(source, 'CONSENT_REQUIRED_OPERATIONS'),
    excluded: readConstArray(source, 'EXCLUDED_OPERATIONS'),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// $ref resolution across the two documents
// ---------------------------------------------------------------------------------------------------------------

/** `ref` is read from inside document `here` ('yaml' or 'json'); a file part can only name the products fragment. */
function splitRef(ref, here) {
  const hash = ref.indexOf('#')
  const file = hash === -1 ? ref : ref.slice(0, hash)
  const pointer = hash === -1 ? '' : ref.slice(hash + 1)
  if (file === '') return { doc: here, pointer }
  if (file.split('/').pop() === PRODUCTS_FILE) return { doc: 'json', pointer }
  throw new Error(`generate: cannot resolve $ref "${ref}": only ${PRODUCTS_FILE} is a known target`)
}

function atPointer(spec, doc, pointer) {
  let node = spec[doc]
  if (pointer === '') return node
  if (!pointer.startsWith('/')) throw new Error(`generate: unsupported JSON pointer "${pointer}"`)
  for (const raw of pointer.slice(1).split('/')) {
    const key = decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~')
    if (node === null || typeof node !== 'object' || !(key in node)) {
      throw new Error(`generate: $ref ${doc}#${pointer} does not resolve (no "${key}")`)
    }
    node = node[key]
  }
  return node
}

/** Follows a `$ref` chain to the first node that is not itself a reference. Nothing inside it is touched. */
function shallow(spec, node, doc) {
  let current = node
  let here = doc
  for (let hops = 0; hops < 16; hops += 1) {
    if (!isObject(current) || typeof current.$ref !== 'string') return { node: current, doc: here }
    const target = splitRef(current.$ref, here)
    current = atPointer(spec, target.doc, target.pointer)
    here = target.doc
  }
  throw new Error('generate: a $ref chain is longer than 16 hops')
}

/**
 * Inlines every `$ref` under `node`. A `$ref` with sibling keywords (`description` beside it) keeps the siblings,
 * which win over the target's own: JSON Schema 2020-12 allows them and the platform uses them to document a field.
 */
function dereference(spec, node, doc, stack, cycles) {
  if (Array.isArray(node)) return node.map((item) => dereference(spec, item, doc, stack, cycles))
  if (!isObject(node)) return node

  if (typeof node.$ref === 'string') {
    const target = splitRef(node.$ref, doc)
    const key = `${target.doc}#${target.pointer}`
    const siblings = {}
    for (const [name, value] of Object.entries(node)) {
      if (name !== '$ref') siblings[name] = dereference(spec, value, doc, stack, cycles)
    }
    if (stack.includes(key)) {
      cycles.add(key)
      return siblings
    }
    const resolved = dereference(
      spec,
      atPointer(spec, target.doc, target.pointer),
      target.doc,
      [...stack, key],
      cycles,
    )
    return isObject(resolved) ? { ...resolved, ...siblings } : resolved
  }

  const out = {}
  for (const [name, value] of Object.entries(node)) {
    if (!DROPPED_KEYWORDS.has(name)) out[name] = dereference(spec, value, doc, stack, cycles)
  }
  return out
}

/** The `data` property of a success envelope: found through `allOf`, which is how every response wraps it. */
function findDataSchema(spec, schema, doc) {
  const resolved = shallow(spec, schema, doc)
  if (!isObject(resolved.node)) return null
  const properties = resolved.node.properties
  if (isObject(properties) && properties.data !== undefined) {
    return { node: properties.data, doc: resolved.doc }
  }
  for (const member of resolved.node.allOf ?? []) {
    const found = findDataSchema(spec, member, resolved.doc)
    if (found !== null) return found
  }
  return null
}

// ---------------------------------------------------------------------------------------------------------------
// The operation table
// ---------------------------------------------------------------------------------------------------------------

function modeOf(operationId, family) {
  if (family === 'documents') return 'async-document'
  if (family === 'composite') return 'async-composite'
  if (operationId.startsWith('identity.digilocker')) return 'digilocker'
  return 'sync'
}

function jsonSchemaOf(operation, label) {
  const schema = operation.requestBody?.content?.['application/json']?.schema
  if (schema === undefined)
    throw new Error(`generate: ${label} has no application/json request body`)
  return schema
}

function lookupInput(spec, operation, label, cycles) {
  const request = shallow(spec, jsonSchemaOf(operation, label), 'yaml')
  const input = request.node?.properties?.input
  if (input === undefined) throw new Error(`generate: ${label}'s request schema has no \`input\``)
  return dereference(spec, input, request.doc, [], cycles)
}

function lookupOutput(spec, operation, label, cycles) {
  const answer = operation.responses?.['200']?.content?.['application/json']?.schema
  if (answer === undefined) throw new Error(`generate: ${label} has no 200 application/json answer`)
  const data = findDataSchema(spec, answer, 'yaml')
  if (data === null) throw new Error(`generate: ${label}'s 200 answer has no \`data\``)
  return dereference(spec, data.node, data.doc, [], cycles)
}

/**
 * A document API's result schema: `<Name>Output`, the LEAN job result `{ jobId, status, documentType, confidence,
 * fields, fieldsToReview, failureReason? }` that `GET /v1/jobs/{jobId}` answers on `FinSour-Version: 2026-11-01` (its
 * `data`). The spec has no `<Name>Response` wrapper for it any more: the `202` only carries a job id, and the customer's
 * reason to call is the fields. The multipart request schema must exist, which proves the API is an upload.
 */
function lookupDocumentOutput(spec, operation, id, label, cycles) {
  const multipart = operation.requestBody?.content?.['multipart/form-data']?.schema
  if (!isObject(multipart) || typeof multipart.$ref !== 'string') {
    throw new Error(`generate: ${label} has no multipart/form-data request schema`)
  }
  const name = `${pascal(id)}Output`
  if (spec.yaml.components?.schemas?.[name] === undefined) {
    throw new Error(`generate: ${label} has no result schema "${name}"`)
  }
  return dereference(spec, { $ref: `#/components/schemas/${name}` }, 'yaml', [], cycles)
}

/**
 * A composite's request: JSON (`{ input, options }`) or multipart, where the `payload` part's `contentSchema` is that same
 * `{ input, options }` request. Either way `input` is what the caller supplies beside the file.
 */
function compositeInput(spec, operation, label, cycles) {
  const content = operation.requestBody?.content ?? {}
  if (content['application/json'] !== undefined) return lookupInput(spec, operation, label, cycles)
  const multipart = content['multipart/form-data']?.schema
  if (!isObject(multipart)) throw new Error(`generate: ${label} has no request body`)
  const resolved = shallow(spec, multipart, 'yaml')
  const payload = resolved.node?.properties?.payload?.contentSchema
  if (payload === undefined)
    throw new Error(`generate: ${label}'s multipart request has no payload schema`)
  const request = shallow(spec, payload, resolved.doc)
  const input = request.node?.properties?.input
  if (input === undefined) throw new Error(`generate: ${label}'s payload schema has no \`input\``)
  return dereference(spec, input, request.doc, [], cycles)
}

/** A composite's answer is the finished run's `result`, `<Name>Output`; the `202` only names the run. */
function compositeOutput(spec, id, label, cycles) {
  const name = `${pascal(id)}Output`
  if (spec.yaml.components?.schemas?.[name] === undefined) {
    throw new Error(`generate: ${label} has no result schema "${name}"`)
  }
  return dereference(spec, { $ref: `#/components/schemas/${name}` }, 'yaml', [], cycles)
}

function sameSet(left, right) {
  return left.length === right.length && left.every((item) => right.includes(item))
}

/**
 * Pure: reads nothing but its arguments' defaults. `contract` can be overridden by a test to prove the run refuses
 * a consent list that disagrees with the spec.
 */
export function buildOperations(options = {}) {
  const root = options.root ?? ROOT
  const spec = options.spec ?? readSpec(root)
  const contract = options.contract ?? readContract(root)
  const cycles = new Set()
  const operations = []

  for (const [path, item] of Object.entries(spec.yaml.paths ?? {})) {
    for (const method of METHODS) {
      const operation = item?.[method]
      const id = operation?.operationId
      if (typeof id !== 'string' || !id.includes('.')) continue
      // Not a catalogue API: a run route (`composite.runs.read`) or a flow route. See the header.
      if (id.split('.').length !== 2 || path.includes('{')) continue
      if (operation['x-internal'] === true || contract.excluded.includes(id)) continue

      if (method !== 'post')
        throw new Error(`generate: ${id} is ${method.toUpperCase()}, expected POST`)
      if (!path.startsWith('/v1/'))
        throw new Error(`generate: ${id} is at ${path}, expected /v1/...`)
      const family = id.split('.')[0]
      if (!contract.families.includes(family)) {
        throw new Error(
          `generate: ${id} is in family "${family}", which FAMILIES in src/contract.ts does not list`,
        )
      }

      const mode = modeOf(id, family)
      // The marker is looked for in the fully collapsed text, so a line break inside the sentence cannot hide it.
      const consentRequired = collapse(operation.description).includes(CONSENT_MARKER)
      const isDocument = mode === 'async-document'
      const isComposite = mode === 'async-composite'
      const takesFile =
        isDocument || operation.requestBody?.content?.['multipart/form-data'] !== undefined
      operations.push({
        id,
        slug: path.slice('/v1/'.length),
        family,
        path,
        mode,
        consentRequired,
        takesFile,
        summary: collapse(operation.summary),
        description: paragraphs(operation.description),
        inputSchema: isDocument
          ? { type: 'object', properties: {} }
          : isComposite
            ? compositeInput(spec, operation, id, cycles)
            : lookupInput(spec, operation, id, cycles),
        outputSchema: isDocument
          ? lookupDocumentOutput(spec, operation, id, id, cycles)
          : isComposite
            ? compositeOutput(spec, id, id, cycles)
            : lookupOutput(spec, operation, id, cycles),
      })
    }
  }

  const derived = operations.filter((entry) => entry.consentRequired).map((entry) => entry.id)
  if (!sameSet(derived, contract.consentRequired)) {
    const missing = derived.filter((id) => !contract.consentRequired.includes(id))
    const stale = contract.consentRequired.filter((id) => !derived.includes(id))
    throw new Error(
      [
        'generate: the spec and CONSENT_REQUIRED_OPERATIONS (src/contract.ts) disagree.',
        `  the spec says consent is mandatory, the contract does not list: ${missing.join(', ') || 'none'}`,
        `  the contract lists, the spec does not say mandatory (or has no such API): ${stale.join(', ') || 'none'}`,
      ].join('\n'),
    )
  }

  return { operations, cycles: [...cycles].sort() }
}

// ---------------------------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------------------------

export function renderOperations(operations) {
  const ids = operations.map((operation) => `  | '${operation.id}'`)
  return `${HEADER}
// Source: spec/api-edge.yaml and spec/api-edge.products.schemas.json (spec/SOURCE.json says which platform commit).
import type { OperationMeta } from '../contract'

// Declared as the wide \`readonly OperationMeta[]\`, not \`as const satisfies ...\`. The literal type of this table is
// every schema of every API written out as a type, about 250 KB of \`dist/index.d.ts\` (55 % of it), and nothing
// narrows on it: consumers read \`OperationMeta\`'s fields. \`OperationId\` is written out below instead of being
// derived from the table, and test/generate keeps the two in step.
export const operations: readonly OperationMeta[] = ${JSON.stringify(operations, null, 2)}

/** The id of every customer API, in the spec's order. */
export type OperationId =
${ids.join('\n')}

const byId = new Map<string, OperationMeta>(
  operations.map((operation): [string, OperationMeta] => [operation.id, operation]),
)

export function operationById(id: string): OperationMeta | undefined {
  return byId.get(id)
}
`
}

/** Each operation's alias names, checked against the spec's own component names so none can dangle. */
function aliasEntries(operations, spec) {
  const components = spec.yaml.components?.schemas ?? {}
  const entries = []
  for (const operation of operations) {
    const base = pascal(operation.id)
    // A document API takes a file, so the component `<Name>Input` (the always-refused `objectKey` body) is not offered.
    const kinds = operation.mode === 'async-document' ? ['Output'] : ['Input', 'Output']
    for (const kind of kinds) {
      const name = `${base}${kind}`
      if (components[name] === undefined) {
        throw new Error(`generate: ${operation.id} has no component schema "${name}" to alias`)
      }
      entries.push({ name, operation, kind })
    }
  }
  return entries
}

export function renderAliases(operations, spec) {
  const names = aliasEntries(operations, spec).map((entry) => `  ${entry.name},`)
  return `${HEADER}
// The names src/index.ts re-exports. types.ts itself is not re-exported: it also exports \`components\`, the spec's
// shape, which is not part of the SDK's surface.
export type {
${names.join('\n')}
} from './types'
`
}

// ---------------------------------------------------------------------------------------------------------------
// Pruning openapi-typescript's output (see the header: WHY types.ts IS PRUNED)
// ---------------------------------------------------------------------------------------------------------------

function walk(ts, node, visit) {
  visit(node)
  ts.forEachChild(node, (child) => walk(ts, child, visit))
}

/** The text of a string-literal type (`"schemas"`), or null for any other type node. */
function literalText(ts, node) {
  return ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal) ? node.literal.text : null
}

/** The declared name of a property, member or declaration when it is a plain identifier or string, else null. */
function nameOf(ts, node) {
  const name = node.name
  return name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name))
    ? name.text
    : null
}

/** `components["schemas"]["Name"]` as `{ section: 'schemas', name: 'Name' }`; null for any other node. */
function componentsRef(ts, node) {
  if (!ts.isIndexedAccessTypeNode(node) || !ts.isIndexedAccessTypeNode(node.objectType)) return null
  const head = node.objectType.objectType
  if (!ts.isTypeReferenceNode(head) || !ts.isIdentifier(head.typeName)) return null
  if (head.typeName.text !== 'components') return null
  const section = literalText(ts, node.objectType.indexType)
  const name = literalText(ts, node.indexType)
  return section === null || name === null ? null : { section, name }
}

/**
 * Takes the declarations openapi-typescript returns (before `astToString`) and returns the ones the SDK needs, in
 * their original order: `components`, cut down to what `roots` (schema names) reach, and whatever else a surviving
 * node refers to by name. Pure: `ts` is the TypeScript module, so a test can drive it with a hand-made tree.
 */
export function pruneTypesAst(ts, ast, roots) {
  const original = ast.find(
    (node) => ts.isInterfaceDeclaration(node) && node.name.text === 'components',
  )
  if (original === undefined) {
    throw new Error('generate: openapi-typescript returned no `components` interface')
  }

  // section -> { literal, members: name -> the member that declares it }, in the spec's order.
  const sections = new Map()
  for (const property of original.members) {
    const section = nameOf(ts, property)
    if (section === null || property.type === undefined) continue
    // `requestBodies: never` and the like are not literals; they stay as they are.
    if (!ts.isTypeLiteralNode(property.type)) continue
    const members = new Map()
    for (const member of property.type.members) members.set(nameOf(ts, member), member)
    sections.set(section, { literal: property.type, members })
  }

  for (const name of roots) {
    if (!sections.get('schemas')?.members.has(name)) {
      throw new Error(`generate: the spec has no schema "${name}" to keep (a root of types.ts)`)
    }
  }

  // The closure of the roots under `components[section][name]` references, whichever section they point into.
  const wanted = new Map()
  const queue = roots.map((name) => ({ section: 'schemas', name }))
  while (queue.length > 0) {
    const { section, name } = queue.pop()
    if (wanted.get(section)?.has(name)) continue
    wanted.set(section, (wanted.get(section) ?? new Set()).add(name))
    const member = sections.get(section)?.members.get(name)
    if (member === undefined) continue
    walk(ts, member, (inner) => {
      const ref = componentsRef(ts, inner)
      if (ref !== null) queue.push(ref)
    })
  }

  const kept = original.members.flatMap((property) => {
    const entry = sections.get(nameOf(ts, property))
    if (entry === undefined) return [property]
    const names = wanted.get(nameOf(ts, property)) ?? new Set()
    const members = [...entry.members]
      .filter(([name]) => names.has(name))
      .map(([, member]) => member)
    if (members.length === 0) return []
    const literal = ts.factory.updateTypeLiteralNode(
      entry.literal,
      ts.factory.createNodeArray(members),
    )
    return [
      ts.factory.updatePropertySignature(
        property,
        property.modifiers,
        property.name,
        property.questionToken,
        literal,
      ),
    ]
  })
  const components = ts.factory.updateInterfaceDeclaration(
    original,
    original.modifiers,
    original.name,
    original.typeParameters,
    original.heritageClauses,
    ts.factory.createNodeArray(kept),
  )

  // A top-level declaration (`paths`, `operations`, `webhooks`, `$defs`) survives only if a surviving node names it.
  const declared = new Map()
  for (const node of ast) {
    const name = nameOf(ts, node)
    if (name !== null) declared.set(name, node)
  }
  const survivors = new Set(['components'])
  const pending = [components]
  while (pending.length > 0) {
    walk(ts, pending.pop(), (inner) => {
      if (!ts.isTypeReferenceNode(inner) || !ts.isIdentifier(inner.typeName)) return
      const target = declared.get(inner.typeName.text)
      if (target === undefined || survivors.has(inner.typeName.text)) return
      survivors.add(inner.typeName.text)
      pending.push(target)
    })
  }
  return ast
    .filter((node) => nameOf(ts, node) === null || survivors.has(nameOf(ts, node)))
    .map((node) => (node === original ? components : node))
}

export async function renderTypes(operations, spec, root = ROOT) {
  // Loaded here, not at the top, so importing this file for its pure functions does not load the TypeScript compiler.
  const { default: openapiTS, astToString } = await import('openapi-typescript')
  const { default: ts } = await import('typescript')
  const entries = aliasEntries(operations, spec)
  const source = pathToFileURL(join(root, 'spec', 'api-edge.yaml'))
  const full = await openapiTS(source, { silent: true })
  const roots = [...new Set([...entries.map((entry) => entry.name), ...KEPT_SCHEMAS])]
  const ast = pruneTypesAst(ts, full, roots)
  const aliases = entries.map((entry) => {
    const what = entry.kind === 'Input' ? 'the `input` object' : 'the `data` object'
    const suffix = entry.operation.mode === 'async-document' ? ' of the finished job' : ''
    return [
      `/** ${entry.operation.id} (${entry.operation.summary}): ${what}${suffix}. */`,
      `export type ${entry.name} = components['schemas']['${entry.name}']`,
    ].join('\n')
  })
  return `${HEADER}
// The first part is openapi-typescript's output for spec/api-edge.yaml, cut to \`components\` and, inside it, to the
// schemas the aliases reach (scripts/generate.mjs: pruneTypesAst); \`paths\` and \`operations\` are left out. The aliases
// after it give every operation a name made from its id: \`vehicle.rcByChassis\` -> \`VehicleRcByChassisInput\` and
// \`...Output\`.

${astToString(ast).trimEnd()}

// ---------------------------------------------------------------------------------------------------------------
// Aliases, one pair per operation
// ---------------------------------------------------------------------------------------------------------------

${aliases.join('\n\n')}
`
}

export async function generateFiles(root = ROOT) {
  const spec = readSpec(root)
  const built = buildOperations({ root, spec })
  const files = {
    'operations.ts': renderOperations(built.operations),
    'types.ts': await renderTypes(built.operations, spec, root),
    'aliases.ts': renderAliases(built.operations, spec),
  }
  return { files, ...built }
}

// ---------------------------------------------------------------------------------------------------------------
// The command line
// ---------------------------------------------------------------------------------------------------------------

function summarise(operations, cycles) {
  const tally = (key) => {
    const counts = new Map()
    for (const operation of operations) {
      counts.set(operation[key], (counts.get(operation[key]) ?? 0) + 1)
    }
    return [...counts].map(([name, count]) => `${name} ${count}`).join(', ')
  }
  const consent = operations.filter((operation) => operation.consentRequired).length
  return [
    `generate: ${operations.length} operations — ${tally('family')}`,
    `generate: modes — ${tally('mode')}; consent required ${consent}; schema cycles cut ${cycles.length}`,
  ]
}

function normalise(text) {
  return text.replace(/\r\n/g, '\n')
}

export async function main(argv, root = ROOT) {
  const unknown = argv.filter((argument) => argument !== '--check')
  if (unknown.length > 0) {
    console.error(`generate: unknown argument ${unknown.join(' ')} (the only flag is --check)`)
    return 2
  }

  const { files, operations, cycles } = await generateFiles(root)
  for (const line of summarise(operations, cycles)) console.log(line)
  for (const key of cycles) console.log(`generate: cut a $ref cycle at ${key}`)

  const outDir = join(root, 'src', 'generated')
  if (argv.includes('--check')) {
    const stale = GENERATED_FILES.filter((name) => {
      const path = join(outDir, name)
      return !existsSync(path) || normalise(readFileSync(path, 'utf8')) !== files[name]
    })
    if (stale.length > 0) {
      console.error(
        `generate: stale (run \`npm run generate\`): ${stale.map((name) => `src/generated/${name}`).join(', ')}`,
      )
      return 1
    }
    console.log('generate: src/generated is up to date')
    return 0
  }

  mkdirSync(outDir, { recursive: true })
  for (const name of GENERATED_FILES) {
    writeFileSync(join(outDir, name), files[name])
    console.log(`generate: wrote src/generated/${name}`)
  }
  return 0
}

// Runs only when this file is the entry point, so a test can import the pure functions above.
const entry = process.argv[1]
if (
  entry !== undefined &&
  realpathSync.native(entry) === realpathSync.native(fileURLToPath(import.meta.url))
) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      console.error(error instanceof Error ? error.message : error)
      process.exitCode = 1
    },
  )
}
