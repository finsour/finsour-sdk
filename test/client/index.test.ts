// The public surface: what `import ... from '@finsour/sdk'` can reach. A rename or a dropped export is a breaking change
// for every caller, so the list is checked here rather than found by one.
import { describe, expect, expectTypeOf, test } from 'vitest'
import { ERROR_CLASS_BY_CODE } from '../../src/contract'
import * as sdk from '../../src/index'
import type {
  ConsentRequestOptions,
  OperationId,
  VehicleRcInput,
  VehicleRcOutput,
  WebhookEvent,
} from '../../src/index'

const exported = sdk as unknown as Record<string, unknown>
const errorClassNames = [...new Set(Object.values(ERROR_CLASS_BY_CODE))]

describe('the client', () => {
  test('Finsour is both the default and a named export', () => {
    expect(typeof sdk.Finsour).toBe('function')
    expect(sdk.default).toBe(sdk.Finsour)
  })

  test('webhook verification is static: it needs a secret and no client', () => {
    expect(typeof sdk.Finsour.webhooks.verify).toBe('function')
    expect(sdk.Finsour.webhooks.verify).toBe(sdk.verifyWebhook)
  })
})

describe('errors', () => {
  test.each(errorClassNames)('%s is exported and extends FinsourError', (name) => {
    const errorClass = exported[name] as { prototype: unknown } | undefined
    expect(typeof errorClass).toBe('function')
    expect(errorClass?.prototype).toBeInstanceOf(sdk.FinsourError)
  })

  test('isFinsourError tells the SDK errors from every other', () => {
    const error = new sdk.NotFoundError('NOT_FOUND', 'no such record')

    expect(sdk.isFinsourError(error)).toBe(true)
    expect(error.code).toBe('NOT_FOUND')
    expect(sdk.isFinsourError(new Error('plain'))).toBe(false)
    expect(sdk.isFinsourError('NOT_FOUND')).toBe(false)
    expect(sdk.isFinsourError(null)).toBe(false)
  })
})

describe('the operation table', () => {
  test('is exported with its lookup', () => {
    expect(sdk.operations).toHaveLength(81)
    expect(sdk.operationById('vehicle.rc')?.path).toBe('/v1/vehicle/rc')
    expect(sdk.operationById('internal.pinLookup')).toBeUndefined()
  })

  test('the OperationId type is a union of the ids, not any string', () => {
    // The table is declared `readonly OperationMeta[]` (its literal type was 253 KB of the published .d.ts), so the
    // union is generated, and test/generate checks it equals the table's ids in order.
    expectTypeOf<'vehicle.rc'>().toMatchTypeOf<OperationId>()
    expectTypeOf<string>().not.toMatchTypeOf<OperationId>()
    const id: OperationId = 'vehicle.rc'
    expect(sdk.operationById(id)).toBeDefined()
  })
})

describe('retry rules, webhooks and the contract', () => {
  test('decideRetry and RETRY_RULES are exported', () => {
    expect(sdk.RETRY_RULES.RATE_LIMITED).toBe('same-key')
    expect(sdk.RETRY_RULES.OUTCOME_UNCERTAIN).toBeUndefined()
    expect(typeof sdk.decideRetry).toBe('function')
  })

  test('verifyWebhook is exported', () => {
    expect(typeof sdk.verifyWebhook).toBe('function')
  })

  test('the contract constants and lists are re-exported', () => {
    expect(sdk.API_VERSION).toBe('2026-11-01')
    expect(sdk.PUBLISHED_API_VERSIONS).toContain(sdk.API_VERSION)
    expect(sdk.CONSENT_REQUIRED_OPERATIONS).toHaveLength(40)
    expect(sdk.FAMILIES).toContain('documents')
    expect(sdk.FAMILIES).toContain('composite')
    expect(sdk.FAMILIES).toContain('legal')
    expect(sdk.WEBHOOK_EVENT_TYPES).toContain('ocr.job.completed')
  })
})

describe('the generated types', () => {
  test('an Input and an Output type exist for the operations, under their friendly names', () => {
    const input: VehicleRcInput = { registrationNumber: 'MH12AB1234' }
    expectTypeOf<VehicleRcOutput['found']>().toEqualTypeOf<boolean>()
    expect(input.registrationNumber).toBe('MH12AB1234')
  })

  test('the consent options type and the webhook event type are exported', () => {
    const options: ConsentRequestOptions = { consent: { obtained: true, purpose: 'kyc' } }
    expectTypeOf<WebhookEvent['id']>().toEqualTypeOf<string>()
    expect(options.consent.purpose).toBe('kyc')
  })
})
