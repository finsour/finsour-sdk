// finsour.vehicle: eight methods over a recording transport. Inputs are the spec's own sandbox examples.
import { describe, expect, test } from 'vitest'
import { VehicleResource } from '../../src/resources/vehicle'
import type { ConsentRequestOptions } from '../../src/resources/base'
import { CONSENT, FakeTransport, jsonBodyOf } from './fake-transport'
import { defineMethodTests } from './method-cases'
import { refusalOf } from './refusals'

const make = (transport: FakeTransport): VehicleResource => new VehicleResource(transport)

defineMethodTests<VehicleResource>('vehicle', make, [
  {
    method: 'rc',
    operationId: 'vehicle.rc',
    run: (v) => v.rc({ registrationNumber: 'MH12AB1234' }),
  },
  {
    method: 'rcAdvance',
    operationId: 'vehicle.rcAdvance',
    run: (v) => v.rcAdvance({ registrationNumber: 'MH12AB1234' }, { consent: CONSENT }),
  },
  {
    method: 'owner',
    operationId: 'vehicle.owner',
    run: (v) => v.owner({ registrationNumber: 'ZZ01AA0001' }),
  },
  {
    method: 'ownerMobile',
    operationId: 'vehicle.ownerMobile',
    run: (v) => v.ownerMobile({ registrationNumber: 'ZZ01AA0001' }, { consent: CONSENT }),
  },
  {
    method: 'rcByMobile',
    operationId: 'vehicle.rcByMobile',
    run: (v) => v.rcByMobile({ mobile: '9000000001' }, { consent: CONSENT }),
  },
  {
    method: 'challans',
    operationId: 'vehicle.challans',
    run: (v) => v.challans({ registrationNumber: 'ZZ01AA0001' }),
  },
  {
    method: 'fastagDetails',
    operationId: 'vehicle.fastagDetails',
    run: (v) => v.fastagDetails({ registrationNumber: 'MH12AB1234' }),
  },
  {
    method: 'fastagTransactions',
    operationId: 'vehicle.fastagTransactions',
    run: (v) => v.fastagTransactions({ chassisNumber: 'ZZCHS00001' }),
  },
])

describe('vehicle.rc', () => {
  test('sends { input } to /v1/vehicle/rc and returns the transport answer untouched', async () => {
    const transport = new FakeTransport()
    transport.postData = { found: false, registrationNumber: 'MH12AB1234' }

    const response = await make(transport).rc({ registrationNumber: 'MH12AB1234' })

    const post = transport.onlyPost()
    expect(post.path).toBe('/v1/vehicle/rc')
    expect(post.body.kind).toBe('json')
    expect(jsonBodyOf(post)).toMatchObject({ input: { registrationNumber: 'MH12AB1234' } })
    expect(post.options).toBeUndefined()
    expect(response.data).toEqual({ found: false, registrationNumber: 'MH12AB1234' })
    expect(response.meta.environment).toBe('sandbox')
  })

  test('hands the caller options to the transport, and puts only reference in the body', async () => {
    const transport = new FakeTransport()
    const options = { reference: 'order-1', idempotencyKey: 'caller-key-0001', timeoutMs: 5000 }

    await make(transport).rc({ registrationNumber: 'MH12AB1234' }, options)

    const post = transport.onlyPost()
    expect(post.options).toBe(options)
    const body = jsonBodyOf(post)
    expect(body.options).toMatchObject({ reference: 'order-1' })
    expect(JSON.stringify(body)).not.toContain('caller-key-0001')
  })

  test('refuses a missing required field before anything is sent', async () => {
    const transport = new FakeTransport()
    const message = await refusalOf(make(transport).rc({} as { registrationNumber: string }))
    expect(message).toContain('input.registrationNumber')
    expect(transport.posts).toHaveLength(0)
  })
})

describe('consent-bound lookups', () => {
  test('ownerMobile sends the caller consent, with `at` filled in', async () => {
    const transport = new FakeTransport()

    await make(transport).ownerMobile({ registrationNumber: 'ZZ01AA0001' }, { consent: CONSENT })

    const sent = jsonBodyOf(transport.onlyPost()).options as { consent: Record<string, unknown> }
    expect(sent.consent).toMatchObject({ obtained: true, purpose: 'kyc' })
    expect(typeof sent.consent.at).toBe('string')
  })

  test('ownerMobile and rcByMobile refuse a call without consent, at run time as well', async () => {
    const transport = new FakeTransport()
    const vehicle = make(transport)
    const noConsent = {} as ConsentRequestOptions
    const owner = { registrationNumber: 'ZZ01AA0001' }

    const ownerMessage = await refusalOf(vehicle.ownerMobile(owner, noConsent))
    const mobileMessage = await refusalOf(vehicle.rcByMobile({ mobile: '9000000001' }, noConsent))

    expect(ownerMessage).toContain('options.consent')
    expect(mobileMessage).toContain('options.consent')
    expect(transport.posts).toHaveLength(0)
  })

  test('a consent whose obtained is not the literal true is refused', async () => {
    const transport = new FakeTransport()
    const consent = { obtained: false, purpose: 'kyc' }
    const options = { consent } as unknown as ConsentRequestOptions

    const message = await refusalOf(make(transport).rcByMobile({ mobile: '9000000001' }, options))

    expect(message).toContain('options.consent.obtained')
    expect(transport.posts).toHaveLength(0)
  })
})

describe('exactly one of', () => {
  test('fastagDetails refuses both fields and neither, naming them and not their values', async () => {
    const transport = new FakeTransport()
    const vehicle = make(transport)

    const both = await refusalOf(
      vehicle.fastagDetails({ registrationNumber: 'MH12AB1234', tagId: 'TAG0000001' }),
    )
    const neither = await refusalOf(vehicle.fastagDetails({}))

    for (const message of [both, neither]) {
      expect(message).toContain('exactly one of input.registrationNumber, input.tagId')
      expect(message).not.toContain('MH12AB1234')
      expect(message).not.toContain('TAG0000001')
    }
    expect(transport.posts).toHaveLength(0)
  })

  test('fastagTransactions refuses both fields and neither', async () => {
    const transport = new FakeTransport()
    const vehicle = make(transport)

    const both = await refusalOf(
      vehicle.fastagTransactions({ registrationNumber: 'MH12AB1234', chassisNumber: 'ZZCHS00001' }),
    )
    const neither = await refusalOf(vehicle.fastagTransactions({}))

    expect(both).toContain('exactly one of input.registrationNumber, input.chassisNumber')
    expect(neither).toContain('exactly one of input.registrationNumber, input.chassisNumber')
    expect(transport.posts).toHaveLength(0)
  })

  test('either field alone is sent', async () => {
    const transport = new FakeTransport()
    const vehicle = make(transport)

    await vehicle.fastagDetails({ tagId: 'TAG0000001' })
    await vehicle.fastagTransactions({ registrationNumber: 'MH12AB1234' })

    expect(transport.posts.map((post) => post.path)).toEqual([
      '/v1/vehicle/fastag-details',
      '/v1/vehicle/fastag-transactions',
    ])
  })
})
