// The checks the spec cannot carry (src/validate.ts). Every refusal is asserted twice: that it is the SDK's own
// INVALID_INPUT, and that its message names the field and never the value it was given.
import { describe, expect, test } from 'vitest'
import type { OperationMeta, RequestOptions } from '../../src/contract'
import {
  CONSENT_PURPOSE_MAX_LENGTH,
  EXACTLY_ONE_OF,
  REFERENCE_MAX_LENGTH,
} from '../../src/contract'
import { operationById } from '../../src/generated/operations'
import { validateInput } from '../../src/validate'
import { CONSENT } from './fake-transport'
import { refusal } from './refusals'

function operation(id: string): OperationMeta {
  const found = operationById(id)
  if (found === undefined) throw new Error(`no operation ${id} in the generated table`)
  return found
}

/** A value no refusal message may ever contain. */
const SENTINEL = 'SENTINEL-VALUE-7731'

/** Options a JavaScript caller could pass, which the types would not let a TypeScript caller write. */
function untyped(options: unknown): RequestOptions {
  return options as RequestOptions
}

describe('the input', () => {
  test('a plain object with its required keys passes', () => {
    expect(() =>
      validateInput(operation('vehicle.rc'), { registrationNumber: 'MH12AB1234' }),
    ).not.toThrow()
  })

  test.each([
    ['a string', 'MH12AB1234'],
    ['null', null],
    ['undefined', undefined],
    ['an array', [{ registrationNumber: 'MH12AB1234' }]],
    ['a number', 7],
  ])('%s is not an input object', (_name, input) => {
    const message = refusal(() => validateInput(operation('vehicle.rc'), input))
    expect(message).toContain('vehicle.rc')
    expect(message).toContain('input must be an object')
  })

  test('a missing required key is named', () => {
    const message = refusal(() => validateInput(operation('vehicle.rc'), {}))
    expect(message).toContain('input.registrationNumber')
  })

  test('null and the empty string count as missing', () => {
    expect(() => validateInput(operation('vehicle.rc'), { registrationNumber: null })).toThrow(
      /input\.registrationNumber/,
    )
    expect(() => validateInput(operation('vehicle.rc'), { registrationNumber: '' })).toThrow(
      /input\.registrationNumber/,
    )
  })

  test('every key the schema requires is checked, not only the first', () => {
    const drivingLicence = operation('identity.drivingLicence')
    const message = refusal(() => validateInput(drivingLicence, { licenceNumber: SENTINEL }))
    expect(message).toContain('input.dateOfBirth')
    expect(message).not.toContain(SENTINEL)
  })
})

describe('exactly one of', () => {
  test('the contract lists the three operations the spec states the rule for', () => {
    expect(Object.keys(EXACTLY_ONE_OF).sort()).toEqual([
      'logistics.tollPlazaRates',
      'vehicle.fastagDetails',
      'vehicle.fastagTransactions',
    ])
  })

  test.each([
    ['vehicle.fastagDetails', { registrationNumber: 'MH12AB1234' }],
    ['vehicle.fastagDetails', { tagId: 'TAG0000001' }],
    ['vehicle.fastagTransactions', { registrationNumber: 'MH12AB1234' }],
    ['vehicle.fastagTransactions', { chassisNumber: 'ZZCHS00001' }],
    ['logistics.tollPlazaRates', { state: 'Karnataka' }],
    ['logistics.tollPlazaRates', { tollPlazaCode: '1001' }],
  ])('%s accepts %j', (id, input) => {
    expect(() => validateInput(operation(id), input)).not.toThrow()
  })

  test.each([
    ['vehicle.fastagDetails', {}, 'input.registrationNumber, input.tagId'],
    [
      'vehicle.fastagDetails',
      { registrationNumber: SENTINEL, tagId: SENTINEL },
      'input.registrationNumber, input.tagId',
    ],
    ['vehicle.fastagTransactions', {}, 'input.registrationNumber, input.chassisNumber'],
    [
      'vehicle.fastagTransactions',
      { registrationNumber: SENTINEL, chassisNumber: SENTINEL },
      'input.registrationNumber, input.chassisNumber',
    ],
    ['logistics.tollPlazaRates', {}, 'input.tollPlazaCode, input.tollPlazaName, input.state'],
    [
      'logistics.tollPlazaRates',
      { tollPlazaCode: SENTINEL, state: SENTINEL },
      'input.tollPlazaCode, input.tollPlazaName, input.state',
    ],
  ])('%s refuses %j and names the fields', (id, input, fields) => {
    const message = refusal(() => validateInput(operation(id), input))
    expect(message).toContain('send exactly one of')
    expect(message).toContain(fields)
    expect(message).not.toContain(SENTINEL)
  })

  test('an empty string is an absent field, so it does not count as the second one', () => {
    const fastagDetails = operation('vehicle.fastagDetails')
    const input = { registrationNumber: 'MH12AB1234', tagId: '' }
    expect(() => validateInput(fastagDetails, input)).not.toThrow()
  })
})

describe('consent', () => {
  const ownerMobile = (): OperationMeta => operation('vehicle.ownerMobile')
  const input = { registrationNumber: 'ZZ01AA0001' }

  test('a consent-bound API refuses a call with no options at all', () => {
    const message = refusal(() => validateInput(ownerMobile(), input))
    expect(message).toContain('vehicle.ownerMobile')
    expect(message).toContain('options.consent')
  })

  test('a consent-bound API refuses options that carry no consent', () => {
    expect(() => validateInput(ownerMobile(), input, { reference: 'order-1' })).toThrow(
      /options\.consent/,
    )
  })

  test('obtained must be the literal true the caller wrote', () => {
    for (const obtained of [false, 'true', 1, undefined]) {
      const options = untyped({ consent: { obtained, purpose: 'kyc' } })
      const message = refusal(() => validateInput(ownerMobile(), input, options))
      expect(message).toContain('options.consent.obtained')
    }
  })

  test('the purpose is 1 to 64 characters', () => {
    const tooLong = 'p'.repeat(CONSENT_PURPOSE_MAX_LENGTH + 1)
    for (const purpose of ['', tooLong, undefined, 7]) {
      const options = untyped({ consent: { obtained: true, purpose } })
      const message = refusal(() => validateInput(ownerMobile(), input, options))
      expect(message).toContain('options.consent.purpose')
      expect(message).not.toContain(tooLong)
    }
  })

  test('a purpose of exactly 64 characters is accepted', () => {
    const purpose = 'p'.repeat(CONSENT_PURPOSE_MAX_LENGTH)
    expect(() =>
      validateInput(ownerMobile(), input, { consent: { obtained: true, purpose } }),
    ).not.toThrow()
  })

  test('a consent with an `at` is accepted', () => {
    const consent = { obtained: true, purpose: 'kyc', at: '2026-09-01T10:00:00Z' } as const
    expect(() => validateInput(ownerMobile(), input, { consent })).not.toThrow()
  })

  test('an API that does not need consent does not ask for it', () => {
    expect(() =>
      validateInput(operation('vehicle.rc'), { registrationNumber: 'MH12AB1234' }, undefined),
    ).not.toThrow()
    expect(() =>
      validateInput(operation('vehicle.rc'), { registrationNumber: 'MH12AB1234' }, {}),
    ).not.toThrow()
  })

  test('identity.pan is consent-bound too, and passes once the caller gives consent', () => {
    const pan = operation('identity.pan')
    expect(() => validateInput(pan, { pan: SENTINEL })).toThrow(/options\.consent/)
    expect(() => validateInput(pan, { pan: SENTINEL }, { consent: CONSENT })).not.toThrow()
  })
})

describe('reference', () => {
  const rc = (): OperationMeta => operation('vehicle.rc')
  const input = { registrationNumber: 'MH12AB1234' }

  test('up to the limit is accepted', () => {
    const reference = 'r'.repeat(REFERENCE_MAX_LENGTH)
    expect(() => validateInput(rc(), input, { reference })).not.toThrow()
  })

  test('one over the limit is refused, without echoing it', () => {
    const reference = 'r'.repeat(REFERENCE_MAX_LENGTH + 1)
    const message = refusal(() => validateInput(rc(), input, { reference }))
    expect(message).toContain('options.reference')
    expect(message).not.toContain(reference)
  })

  test('a reference that is not a string is refused', () => {
    const message = refusal(() => validateInput(rc(), input, untyped({ reference: 42 })))
    expect(message).toContain('options.reference')
  })
})

describe('a document API', () => {
  test('has no `input` to check', () => {
    expect(() => validateInput(operation('documents.vehicleRc'), undefined)).not.toThrow()
    expect(() =>
      validateInput(operation('documents.panCard'), undefined, { consent: CONSENT }),
    ).not.toThrow()
  })

  test('still needs consent where the API does', () => {
    for (const id of ['documents.panCard', 'documents.aadhaarCard']) {
      const message = refusal(() => validateInput(operation(id), undefined))
      expect(message).toContain('options.consent')
    }
  })
})
