// The Finsour client: how it assembles the transport and every resource, and `call(id, input, options)`, the route the
// MCP server dispatches through. The transport factory is replaced with a recording fake, so these tests exercise this
// package's wiring and not the network (the real transport has its own tests under test/core).
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { Finsour } from '../../src/client'
import { EXACTLY_ONE_OF } from '../../src/contract'
import type { FinsourOptions, OperationMeta } from '../../src/contract'
import { DigilockerResource } from '../../src/digilocker'
import { operations } from '../../src/generated/operations'
import { AccountResource } from '../../src/resources/account'
import { BankingResource } from '../../src/resources/banking'
import { BusinessResource } from '../../src/resources/business'
import { CompositeResource } from '../../src/resources/composite'
import { DocumentsResource } from '../../src/resources/documents'
import { IdentityResource } from '../../src/resources/identity'
import { LegalResource } from '../../src/resources/legal'
import { JobsResource } from '../../src/resources/jobs'
import { LogisticsResource } from '../../src/resources/logistics'
import { ProductsResource } from '../../src/resources/products'
import { RequestsResource } from '../../src/resources/requests'
import { VehicleResource } from '../../src/resources/vehicle'
import { verifyWebhook } from '../../src/webhooks'
import { CONSENT } from '../resources/fake-transport'
import type { FakeTransport } from '../resources/fake-transport'
import { refusalOf } from '../resources/refusals'

// vitest hoists both of these above the imports, so `Finsour` is built against the fake from the start.
const seen = vi.hoisted(() => ({ options: [] as unknown[], transports: [] as FakeTransport[] }))

vi.mock('../../src/core/transport', async () => {
  const { FakeTransport: Fake } = await import('../resources/fake-transport')
  return {
    createTransport: (options: unknown) => {
      const transport = new Fake()
      seen.options.push(options)
      seen.transports.push(transport)
      return transport
    },
  }
})

const table: readonly OperationMeta[] = operations

beforeEach(() => {
  seen.options.length = 0
  seen.transports.length = 0
})

function build(options?: FinsourOptions): { finsour: Finsour; transport: FakeTransport } {
  const finsour = new Finsour(options)
  const transport = seen.transports.at(-1)
  if (transport === undefined) throw new Error('the client never asked for a transport')
  return { finsour, transport }
}

/** The least input that satisfies an operation's own `required` keys and its exactly-one-of rule. */
function syntheticInput(operation: OperationMeta): Record<string, unknown> {
  const input: Record<string, unknown> = {}
  const required = operation.inputSchema.required
  if (Array.isArray(required)) {
    for (const key of required) {
      if (typeof key === 'string') input[key] = 'placeholder'
    }
  }
  const first = EXACTLY_ONE_OF[operation.id]?.[0]
  if (first !== undefined) input[first] = 'placeholder'
  return input
}

const jsonOperationIds = table
  .filter(
    (operation) => operation.mode !== 'async-document' && operation.mode !== 'async-composite',
  )
  .map((operation) => operation.id)

describe('construction', () => {
  test('hands the options it was given to the transport factory, as they were', () => {
    const options = { apiKey: 'fs_test_not-a-real-key', maxRetries: 0 }

    build(options)

    expect(seen.options).toHaveLength(1)
    expect(seen.options[0]).toBe(options)
  })

  test('with no options the factory is given an empty object, so the environment decides', () => {
    build()
    expect(seen.options[0]).toEqual({})
  })

  test('reports the transport environment and API version', () => {
    const { finsour, transport } = build()
    expect(finsour.environment).toBe(transport.environment)
    expect(finsour.apiVersion).toBe(transport.apiVersion)
  })

  test('builds every resource, and gives identity its DigiLocker resource', () => {
    const { finsour } = build()

    expect(finsour.vehicle).toBeInstanceOf(VehicleResource)
    expect(finsour.identity).toBeInstanceOf(IdentityResource)
    expect(finsour.identity.digilocker).toBeInstanceOf(DigilockerResource)
    expect(finsour.business).toBeInstanceOf(BusinessResource)
    expect(finsour.logistics).toBeInstanceOf(LogisticsResource)
    expect(finsour.banking).toBeInstanceOf(BankingResource)
    expect(finsour.products).toBeInstanceOf(ProductsResource)
    expect(finsour.account).toBeInstanceOf(AccountResource)
    expect(finsour.requests).toBeInstanceOf(RequestsResource)
    expect(finsour.jobs).toBeInstanceOf(JobsResource)
    expect(finsour.documents).toBeInstanceOf(DocumentsResource)
    expect(finsour.legal).toBeInstanceOf(LegalResource)
    expect(finsour.composite).toBeInstanceOf(CompositeResource)
  })

  test('every resource shares the one transport', async () => {
    const { finsour, transport } = build()

    await finsour.vehicle.rc({ registrationNumber: 'MH12AB1234' })
    await finsour.products.list()
    await finsour.account.balance()
    await finsour.requests.get('0199a3f0-7c1e-7000-8000-000000000001')

    expect(seen.transports).toHaveLength(1)
    expect(transport.posts.map((post) => post.path)).toEqual(['/v1/vehicle/rc'])
    expect(transport.gets.map((get) => get.path)).toEqual([
      '/v1/products',
      '/v1/account/balance',
      '/v1/requests/0199a3f0-7c1e-7000-8000-000000000001',
    ])
  })

  test('two clients are two transports', () => {
    build()
    build()
    expect(seen.transports).toHaveLength(2)
    expect(seen.transports[0]).not.toBe(seen.transports[1])
  })

  test('verifying a webhook needs no client: Finsour.webhooks.verify is the verifier', () => {
    expect(Finsour.webhooks.verify).toBe(verifyWebhook)
  })
})

describe('call', () => {
  test('a sync operation posts to its path and returns the transport answer', async () => {
    const { finsour, transport } = build()
    transport.postData = { found: false }

    const response = await finsour.call<{ found: boolean }>('vehicle.rc', {
      registrationNumber: 'MH12AB1234',
    })

    const post = transport.onlyPost()
    expect(post.path).toBe('/v1/vehicle/rc')
    expect(post.options).toBeUndefined()
    expect(response.data).toEqual({ found: false })
  })

  test('a DigiLocker step goes the same way', async () => {
    const { finsour, transport } = build()

    await finsour.call('identity.digilockerVerifyOtp', {
      sessionId: 'dls_placeholder',
      otp: '000000',
    })

    expect(transport.onlyPost().path).toBe('/v1/identity/digilocker-verify-otp')
  })

  test.each(jsonOperationIds)('dispatches %s to its own path', async (id) => {
    const operation = table.find((candidate) => candidate.id === id)
    if (operation === undefined) throw new Error(`no operation ${id}`)
    const options = operation.consentRequired ? { consent: CONSENT } : undefined
    const { finsour, transport } = build()

    await finsour.call(id, syntheticInput(operation), options)

    expect(transport.onlyPost().path).toBe(operation.path)
  })

  test('a consent-bound API still needs consent when called by id', async () => {
    const { finsour, transport } = build()
    const owner = { registrationNumber: 'ZZ01AA0001' }

    const message = await refusalOf(finsour.call('vehicle.ownerMobile', owner))
    await finsour.call('vehicle.ownerMobile', owner, { consent: CONSENT })

    expect(message).toContain('options.consent')
    expect(transport.posts).toHaveLength(1)
  })

  test('the exactly-one-of rule applies when called by id', async () => {
    const { finsour, transport } = build()

    const message = await refusalOf(finsour.call('vehicle.fastagDetails', {}))

    expect(message).toContain('exactly one of')
    expect(transport.posts).toHaveLength(0)
  })

  test('an unknown id is refused by name', async () => {
    const { finsour, transport } = build()

    const message = await refusalOf(finsour.call('vehicle.teleport', {}))

    expect(message).toContain('vehicle.teleport')
    expect(transport.posts).toHaveLength(0)
  })

  test.each(table.filter((operation) => operation.mode === 'async-composite').map((o) => o.id))(
    'a composite API (%s) is refused: use composite.start',
    async (id) => {
      const { finsour, transport } = build()

      const message = await refusalOf(finsour.call(id, {}, { consent: CONSENT }))

      expect(message).toContain('use composite.start for composite APIs')
      expect(transport.posts).toHaveLength(0)
    },
  )

  test.each(['documents.panCard', 'documents.aadhaarCard', 'documents.vehicleRc'])(
    'a document API (%s) is refused: use documents.upload',
    async (id) => {
      const { finsour, transport } = build()

      const message = await refusalOf(finsour.call(id, {}, { consent: CONSENT }))

      expect(message).toContain('use documents.upload for document APIs')
      expect(transport.posts).toHaveLength(0)
    },
  )
})
