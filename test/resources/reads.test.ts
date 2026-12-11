// The three read resources: products, account and requests. A read is a GET with no idempotency key and no body.
import { describe, expect, test } from 'vitest'
import { AccountResource } from '../../src/resources/account'
import { ProductsResource } from '../../src/resources/products'
import { RequestsResource } from '../../src/resources/requests'
import { FakeTransport } from './fake-transport'

describe('products.list', () => {
  test('reads /v1/products and returns the answer as the transport gave it', async () => {
    const transport = new FakeTransport()
    const catalogue = {
      environment: 'sandbox',
      products: [
        {
          slug: 'vehicle/rc',
          status: 'ACTIVE',
          executionKind: 'VENDOR',
          billable: true,
          unitPriceMinor: '250',
          currency: 'INR',
        },
      ],
    }
    transport.getData = catalogue

    const response = await new ProductsResource(transport).list()

    expect(transport.gets).toEqual([{ path: '/v1/products' }])
    expect(transport.posts).toHaveLength(0)
    expect(response.data).toEqual(catalogue)
    // Money stays the decimal string the platform sent.
    expect(response.data.products[0]?.unitPriceMinor).toBe('250')
  })

  test('passes read options through, and only when there are some', async () => {
    const transport = new FakeTransport()
    const products = new ProductsResource(transport)

    await products.list()
    await products.list({ timeoutMs: 1000, maxRetries: 0 })

    expect(transport.gets).toEqual([
      { path: '/v1/products' },
      { path: '/v1/products', options: { timeoutMs: 1000, maxRetries: 0 } },
    ])
  })
})

describe('account.balance', () => {
  test('reads /v1/account/balance', async () => {
    const transport = new FakeTransport()
    transport.getData = {
      environment: 'sandbox',
      currency: 'INR',
      availableMinor: '10000',
      reservedMinor: '0',
    }

    const response = await new AccountResource(transport).balance()

    expect(transport.gets).toEqual([{ path: '/v1/account/balance' }])
    expect(response.data.availableMinor).toBe('10000')
    expect(response.data.reservedMinor).toBe('0')
  })

  test('passes a signal through', async () => {
    const transport = new FakeTransport()
    const controller = new AbortController()

    await new AccountResource(transport).balance({ signal: controller.signal })

    expect(transport.gets[0]?.options?.signal).toBe(controller.signal)
  })
})

describe('requests.get', () => {
  test('reads /v1/requests/{requestId}', async () => {
    const transport = new FakeTransport()
    transport.getData = { found: false }

    const response = await new RequestsResource(transport).get<{ found: boolean }>(
      '0199a3f0-7c1e-7000-8000-000000000001',
    )

    expect(transport.gets).toEqual([{ path: '/v1/requests/0199a3f0-7c1e-7000-8000-000000000001' }])
    expect(response.data.found).toBe(false)
  })

  test('encodes the id, so it cannot change the path it is put into', async () => {
    const transport = new FakeTransport()

    await new RequestsResource(transport).get('a/b c?d#e')

    expect(transport.gets).toEqual([{ path: '/v1/requests/a%2Fb%20c%3Fd%23e' }])
  })
})
