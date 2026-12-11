// The generated operation table and the generator that wrote it. `npm run generate:check` proves the committed files
// match the spec; these tests prove the table says what the SDK, the MCP server and the contract rely on, and that the
// generator refuses a spec that disagrees with the contract instead of writing it down.
import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import {
  CONSENT_REQUIRED_OPERATIONS,
  EXACTLY_ONE_OF,
  EXCLUDED_OPERATIONS,
  FAMILIES,
} from '../../src/contract'
import type { OperationMeta } from '../../src/contract'
import { operationById, operations } from '../../src/generated/operations'
import type { VehicleRcInput } from '../../src/generated/aliases'

interface ContractLists {
  readonly families: string[]
  readonly consentRequired: string[]
  readonly excluded: string[]
}

interface Generator {
  readContract(): ContractLists
  buildOperations(options?: { contract?: ContractLists }): {
    operations: unknown[]
    cycles: string[]
  }
}

// The generator is a script, not a module of the package, so it is loaded by URL: nothing in src/ imports it.
const generatorUrl = new URL('../../scripts/generate.mjs', import.meta.url)
const generator = (await import(generatorUrl.href)) as Generator

const table: readonly OperationMeta[] = operations
const read = (name: string): string =>
  readFileSync(new URL(`../../src/generated/${name}`, import.meta.url), 'utf8')

function pascal(id: string): string {
  return id
    .split('.')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
}

function kebab(id: string): string {
  // A run of digits starts a new word too: `form16` is `form-16`, `vehicle360` is `vehicle-360`.
  return id
    .replace('.', '/')
    .replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
    .replace(/([a-z])(\d)/g, '$1-$2')
}

describe('the table', () => {
  test('holds the 81 customer APIs, each once, and nothing internal', () => {
    const ids = table.map((operation) => operation.id)
    expect(ids).toHaveLength(81)
    expect(new Set(ids).size).toBe(81)
    expect(ids.some((id) => id.startsWith('internal.'))).toBe(false)
    for (const id of EXCLUDED_OPERATIONS) expect(ids).not.toContain(id)
  })

  test('counts per family', () => {
    const count = (family: string): number =>
      table.filter((operation) => operation.family === family).length
    expect(Object.fromEntries(FAMILIES.map((family) => [family, count(family)]))).toEqual({
      vehicle: 8,
      identity: 20,
      business: 10,
      logistics: 2,
      banking: 8,
      legal: 2,
      documents: 22,
      composite: 9,
    })
  })

  test('every family is one the contract knows, and the id says it', () => {
    for (const operation of table) {
      expect(FAMILIES).toContain(operation.family)
      expect(operation.id.split('.')[0]).toBe(operation.family)
    }
  })

  test('modes: documents and composites are async, the four DigiLocker steps are sessions, the rest are sync', () => {
    const idsOf = (mode: string): string[] =>
      table.filter((operation) => operation.mode === mode).map((operation) => operation.id)

    expect(idsOf('async-document')).toHaveLength(22)
    expect(idsOf('async-document').slice(0, 3)).toEqual([
      'documents.panCard',
      'documents.aadhaarCard',
      'documents.vehicleRc',
    ])
    expect(idsOf('async-composite')).toHaveLength(9)
    expect(idsOf('digilocker')).toEqual([
      'identity.digilockerStart',
      'identity.digilockerVerifyOtp',
      'identity.digilockerAadhaar',
      'identity.digilockerPan',
    ])
    expect(idsOf('sync')).toHaveLength(46)
  })

  test('takesFile is true for every document API and for the five composites that read a document', () => {
    expect(
      table.filter((operation) => operation.takesFile).map((operation) => operation.id),
    ).toEqual(
      expect.arrayContaining([
        'documents.panCard',
        'composite.panCardVerify',
        'composite.rcDocumentVerify',
      ]),
    )
    expect(table.filter((operation) => operation.takesFile)).toHaveLength(22 + 5)
    for (const operation of table.filter((entry) => entry.mode === 'async-document')) {
      expect(operation.takesFile, operation.id).toBe(true)
    }
    for (const operation of table.filter((entry) => entry.mode === 'sync')) {
      expect(operation.takesFile, operation.id).toBe(false)
    }
  })

  test('the consent-bound set is the contract list, exactly', () => {
    const derived = table.filter((operation) => operation.consentRequired).map((o) => o.id)
    expect([...derived].sort()).toEqual([...CONSENT_REQUIRED_OPERATIONS].sort())
  })

  test('path, slug and id agree: /v1/<slug>, slug is the kebab-case id', () => {
    for (const operation of table) {
      expect(operation.path).toBe(`/v1/${operation.slug}`)
      expect(operation.slug).toBe(kebab(operation.id))
    }
  })

  test('the summary is one line; the description keeps its paragraphs, each one line', () => {
    for (const operation of table) {
      expect(operation.summary.length, operation.id).toBeGreaterThan(0)
      expect(operation.summary, operation.id).not.toMatch(/\s{2}|\n/)
      expect(operation.description.length, operation.id).toBeGreaterThan(0)
      for (const paragraph of operation.description.split('\n\n')) {
        expect(paragraph, operation.id).not.toBe('')
        expect(paragraph, operation.id).not.toMatch(/\s{2}|\n/)
        expect(paragraph, operation.id).toBe(paragraph.trim())
      }
    }
  })

  test('the first paragraph is the API itself; the HTTP instructions come after it', () => {
    const firstOf = (id: string): string => operationById(id)?.description.split('\n\n')[0] ?? ''

    // A consent-bound API's first paragraph is its description; the consent sentence is a later paragraph.
    expect(firstOf('vehicle.ownerMobile')).not.toContain('options.consent')
    expect(operationById('vehicle.ownerMobile')?.description).toContain('options.consent')
    // A document API says how to upload only after saying what it reads.
    expect(firstOf('documents.panCard')).not.toContain('multipart/form-data')
    expect(operationById('documents.panCard')?.description).toContain('multipart/form-data')
  })

  test('a consent-bound description says so, which is where the flag comes from', () => {
    for (const operation of table) {
      expect(operation.description.includes('`options.consent` is mandatory'), operation.id).toBe(
        operation.consentRequired,
      )
    }
  })

  test('the "exactly one of" rules the contract keeps are the ones the spec states', () => {
    const stated = table
      .filter((operation) => /send exactly one of/.test(String(operation.inputSchema.description)))
      .map((operation) => operation.id)
      .sort()
    expect(stated).toEqual(Object.keys(EXACTLY_ONE_OF).sort())

    for (const [id, fields] of Object.entries(EXACTLY_ONE_OF)) {
      const description = String(operationById(id)?.inputSchema.description)
      expect(description, id).toContain(`send exactly one of ${fields.join(', ')}`)
    }
  })

  // `operations` is declared wide (`readonly OperationMeta[]`) because its literal type was 55 % of dist/index.d.ts, so
  // `OperationId` can no longer be derived from it; the generator writes the union out and this keeps the two in step.
  test('OperationId is the table ids written out, in the spec order', () => {
    const source = read('operations.ts')
    expect(source).toContain('export const operations: readonly OperationMeta[] = [')
    expect(source).not.toMatch(/\]\s*as const|\bsatisfies readonly\b/)
    const block = /export type OperationId =\n((?:  \| '[^'\n]+'\n)+)/.exec(source)
    expect(block).not.toBeNull()
    const ids = [...(block?.[1] ?? '').matchAll(/'([^']+)'/g)].map((match) => match[1])
    expect(ids).toEqual(table.map((operation) => operation.id))
  })

  test('operationById finds every operation, and nothing else', () => {
    for (const operation of table) expect(operationById(operation.id)).toBe(operation)
    expect(operationById('internal.pinLookup')).toBeUndefined()
    expect(operationById('listProducts')).toBeUndefined()
    expect(operationById('')).toBeUndefined()
  })
})

describe('the schemas', () => {
  test('are self-contained: no $ref, $schema or $id is left anywhere', () => {
    for (const operation of table) {
      for (const schema of [operation.inputSchema, operation.outputSchema]) {
        const text = JSON.stringify(schema)
        expect(text, operation.id).not.toContain('"$ref"')
        expect(text, operation.id).not.toContain('"$schema"')
        expect(text, operation.id).not.toContain('"$id"')
      }
    }
  })

  test('are objects, which is what a tool schema must be', () => {
    for (const operation of table) {
      expect(operation.inputSchema.type, operation.id).toBe('object')
      expect(operation.outputSchema.type, operation.id).toBe('object')
    }
  })

  test('a lookup input is the `input` object, dereferenced', () => {
    const rc = operationById('vehicle.rc')
    expect(rc?.inputSchema.required).toEqual(['registrationNumber'])
    expect(rc?.inputSchema.additionalProperties).toBe(false)
    const properties = rc?.inputSchema.properties as Record<string, Record<string, unknown>>
    expect(properties.registrationNumber).toMatchObject({ type: 'string', pattern: '^[A-Z0-9]+$' })
  })

  test('a lookup output is the `data` object, dereferenced', () => {
    const rc = operationById('vehicle.rc')
    expect(rc?.outputSchema.required).toContain('found')
    const properties = rc?.outputSchema.properties as Record<string, Record<string, unknown>>
    expect(properties.found).toEqual({ type: 'boolean' })
    // A nested reference (RcRegistration) arrives inlined, beside the `null` it may be.
    const registration = properties.registration?.oneOf as Record<string, unknown>[]
    expect(registration.some((member) => member.type === 'null')).toBe(true)
    expect(registration.some((member) => member.type === 'object')).toBe(true)
  })

  test('the exactly-one-of inputs have nothing required, because any one of several will do', () => {
    for (const id of Object.keys(EXACTLY_ONE_OF)) {
      expect(operationById(id)?.inputSchema.required, id).toEqual([])
    }
  })

  test('a document API takes a file, so its input schema is empty; its objectKey body is never emitted', () => {
    for (const operation of table.filter((entry) => entry.mode === 'async-document')) {
      expect(operation.inputSchema, operation.id).toEqual({ type: 'object', properties: {} })
      expect(JSON.stringify(operation.inputSchema), operation.id).not.toContain('objectKey')
    }
  })

  test('a document API output is the lean job result, not the 202 body', () => {
    for (const operation of table.filter((entry) => entry.mode === 'async-document')) {
      const properties = operation.outputSchema.properties as Record<
        string,
        Record<string, unknown>
      >
      expect(Object.keys(properties), operation.id).toEqual(
        expect.arrayContaining([
          'jobId',
          'status',
          'documentType',
          'confidence',
          'fields',
          'fieldsToReview',
        ]),
      )
      expect(Object.keys(properties), operation.id).not.toContain('pollUrl')
      expect(properties.fields?.type, operation.id).toBe('object')
    }
  })

  test('a composite input is the `input` object, also when the request is multipart; its output is the run result', () => {
    const vehicle = operationById('composite.vehicle360')
    expect(vehicle?.inputSchema.required).toEqual(['registrationNumber'])
    const pan = operationById('composite.panCardVerify')
    expect(pan?.takesFile).toBe(true)
    expect(pan?.inputSchema.required).toEqual(['pan'])
    expect(JSON.stringify(pan?.inputSchema)).not.toContain('"file"')
    for (const operation of table.filter((entry) => entry.mode === 'async-composite')) {
      expect(
        Object.keys(operation.outputSchema.properties ?? {}).length,
        operation.id,
      ).toBeGreaterThan(0)
    }
  })

  test('the run routes and the flow routes are not catalogue APIs', () => {
    const ids = table.map((operation) => operation.id)
    for (const id of ['composite.runs.read', 'composite.runs.submitOtp', 'flows.runs.start']) {
      expect(ids).not.toContain(id)
    }
  })
})

describe('the generated type aliases', () => {
  const aliases = read('aliases.ts')
  const types = read('types.ts')

  test('every operation has an Output alias, and every one but a document has an Input alias', () => {
    for (const operation of table) {
      const kinds = operation.mode === 'async-document' ? ['Output'] : ['Input', 'Output']
      for (const kind of kinds) {
        const name = `${pascal(operation.id)}${kind}`
        expect(aliases, name).toContain(`  ${name},\n`)
        expect(types, name).toContain(`export type ${name} = components['schemas']['${name}']`)
      }
    }
  })

  test('a document API has no Input alias: the only body the spec lists for it is always refused', () => {
    for (const operation of table.filter((entry) => entry.mode === 'async-document')) {
      expect(aliases).not.toContain(`  ${pascal(operation.id)}Input,`)
    }
  })

  test('an alias is a usable type', () => {
    const input: VehicleRcInput = { registrationNumber: 'MH12AB1234' }
    expect(input.registrationNumber).toBe('MH12AB1234')
  })
})

// The generator prints only `components`, cut to what the aliases reach (scripts/generate.mjs: pruneTypesAst). The
// route table (`paths`, `operations`) is about 45 % of openapi-typescript's output, nothing in the SDK reads it, and
// tsup inlines types.ts into dist/index.d.ts, so a regression here is a bigger file for every consumer's compiler.
describe('the pruned types', () => {
  const aliases = read('aliases.ts')
  const types = read('types.ts')

  // The members of `components['schemas']`: openapi-typescript prints them one level in from `schemas: {`.
  const start = types.indexOf('\n    schemas: {\n')
  const end = types.indexOf('\n    };\n', start)
  const declared = new Set<string>()
  if (start !== -1 && end > start) {
    for (const match of types.slice(start, end).matchAll(/^ {8}([A-Za-z0-9_$]+)\??:/gm)) {
      declared.add(match[1] ?? '')
    }
  }

  test('carries no route table: no `paths`, no `operations`, no empty `webhooks` or `$defs`', () => {
    expect(types).not.toMatch(/^export interface paths\b/m)
    expect(types).not.toMatch(/^export interface operations\b/m)
    expect(types).not.toMatch(/^export type (webhooks|\$defs)\b/m)
    expect(types).toMatch(/^export interface components\b/m)
  })

  test('keeps `components`, whose schemas section the test can read', () => {
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    expect(declared.size).toBeGreaterThan(0)
  })

  test('every alias still names a key of `components[schemas]`', () => {
    const names = [...aliases.matchAll(/^ {2}(\w+),$/gm)].map((match) => match[1] ?? '')
    // Two aliases per API, one for a document API (it has no Input alias).
    expect(names).toHaveLength(table.length * 2 - 22)
    for (const name of names) expect(declared.has(name), name).toBe(true)
  })

  test('every `components[schemas][...]` reference left in the file resolves to a kept schema', () => {
    const references = [...types.matchAll(/components\[["']schemas["']\]\[["']([\w$]+)["']\]/g)]
    expect(references.length).toBeGreaterThan(0)
    for (const match of references) expect(declared.has(match[1] ?? ''), match[1]).toBe(true)
  })

  test('no reference points at a section that was cut (`responses`, `parameters`, `headers`)', () => {
    expect(types).not.toMatch(/components\[["'](responses|parameters|headers)["']\]/)
  })
})

describe('the generator', () => {
  const contract = generator.readContract()

  test('reads the same lists from src/contract.ts as TypeScript sees', () => {
    expect(contract.families).toEqual([...FAMILIES])
    expect(contract.consentRequired).toEqual([...CONSENT_REQUIRED_OPERATIONS])
    expect(contract.excluded).toEqual([...EXCLUDED_OPERATIONS])
  })

  test('regenerating from the spec gives the table that is committed', () => {
    const built = generator.buildOperations()
    expect(built.operations).toEqual(JSON.parse(JSON.stringify(table)))
    expect(built.cycles).toEqual([])
  })

  test('refuses a spec that marks consent where the contract does not', () => {
    const without = contract.consentRequired.filter((id) => id !== 'vehicle.ownerMobile')
    expect(() =>
      generator.buildOperations({ contract: { ...contract, consentRequired: without } }),
    ).toThrow(/CONSENT_REQUIRED_OPERATIONS[\s\S]*vehicle\.ownerMobile/)
  })

  test('refuses a contract that marks consent where the spec does not', () => {
    const extra = [...contract.consentRequired, 'vehicle.rc']
    expect(() =>
      generator.buildOperations({ contract: { ...contract, consentRequired: extra } }),
    ).toThrow(/CONSENT_REQUIRED_OPERATIONS[\s\S]*vehicle\.rc/)
  })

  test('refuses an operation in a family the contract does not list', () => {
    const families = contract.families.filter((family) => family !== 'banking')
    expect(() => generator.buildOperations({ contract: { ...contract, families } })).toThrow(
      /family "banking"/,
    )
  })

  test('leaves out an operation the contract excludes, and says nothing about it', () => {
    const excluded = [...contract.excluded, 'vehicle.challans']
    const built = generator.buildOperations({ contract: { ...contract, excluded } })
    expect(built.operations).toHaveLength(80)
  })
})
