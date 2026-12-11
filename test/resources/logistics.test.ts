// finsour.logistics: toll plaza rates (exactly one of three fields) and e-way bills.
import { describe, expect, test } from 'vitest'
import { LogisticsResource } from '../../src/resources/logistics'
import { FakeTransport } from './fake-transport'
import { defineMethodTests } from './method-cases'
import { refusalOf } from './refusals'

const make = (transport: FakeTransport): LogisticsResource => new LogisticsResource(transport)

defineMethodTests<LogisticsResource>('logistics', make, [
  {
    method: 'tollPlazaRates',
    operationId: 'logistics.tollPlazaRates',
    run: (l) => l.tollPlazaRates({ state: 'Karnataka' }),
  },
  {
    method: 'ewayBill',
    operationId: 'logistics.ewayBill',
    run: (l) => l.ewayBill({ ewayBillNumber: '100000000001' }),
  },
])

describe('tollPlazaRates', () => {
  test.each([
    ['tollPlazaCode', { tollPlazaCode: '1001' }],
    ['tollPlazaName', { tollPlazaName: 'Sample Plaza' }],
    ['state', { state: 'Karnataka' }],
  ])('is sent when only %s is given', async (_field, input) => {
    const transport = new FakeTransport()

    await make(transport).tollPlazaRates(input)

    expect(transport.onlyPost().path).toBe('/v1/logistics/toll-plaza-rates')
  })

  test('refuses none, and any two, of the three fields', async () => {
    const transport = new FakeTransport()
    const logistics = make(transport)

    const none = await refusalOf(logistics.tollPlazaRates({}))
    const two = await refusalOf(
      logistics.tollPlazaRates({ tollPlazaCode: '1001', state: 'Karnataka' }),
    )

    for (const message of [none, two]) {
      expect(message).toContain(
        'exactly one of input.tollPlazaCode, input.tollPlazaName, input.state',
      )
      expect(message).not.toContain('Karnataka')
    }
    expect(transport.posts).toHaveLength(0)
  })
})

describe('ewayBill', () => {
  test('needs the bill number', async () => {
    const transport = new FakeTransport()
    const message = await refusalOf(make(transport).ewayBill({} as never))
    expect(message).toContain('input.ewayBillNumber')
    expect(transport.posts).toHaveLength(0)
  })
})
