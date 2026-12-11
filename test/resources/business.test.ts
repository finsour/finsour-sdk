// finsour.business: ten registry lookups, none consent-bound.
import { describe, expect, test } from 'vitest'
import { BusinessResource } from '../../src/resources/business'
import { FakeTransport, SANDBOX_GSTIN, SANDBOX_PAN, jsonBodyOf } from './fake-transport'
import { defineMethodTests } from './method-cases'
import { refusalOf } from './refusals'

const make = (transport: FakeTransport): BusinessResource => new BusinessResource(transport)

// Placeholders in the shapes the spec's schemas accept: a company identifier, a director identifier, an Udyam number.
const CIN = 'U12345KA2020PTC123456'
const DIN = '00000001'
const UDYAM = 'UDYAM-KA-01-0000001'

defineMethodTests<BusinessResource>('business', make, [
  {
    method: 'gstin',
    operationId: 'business.gstin',
    run: (b) => b.gstin({ gstin: SANDBOX_GSTIN }),
  },
  {
    method: 'companyProfile',
    operationId: 'business.companyProfile',
    run: (b) => b.companyProfile({ cin: CIN }),
  },
  {
    method: 'companyDirectors',
    operationId: 'business.companyDirectors',
    run: (b) => b.companyDirectors({ cin: CIN }),
  },
  {
    method: 'directorProfile',
    operationId: 'business.directorProfile',
    run: (b) => b.directorProfile({ din: DIN }),
  },
  {
    method: 'gstinLite',
    operationId: 'business.gstinLite',
    run: (b) => b.gstinLite({ gstin: SANDBOX_GSTIN }),
  },
  {
    method: 'gstinAdvance',
    operationId: 'business.gstinAdvance',
    run: (b) => b.gstinAdvance({ gstin: SANDBOX_GSTIN }),
  },
  {
    method: 'gstinByPan',
    operationId: 'business.gstinByPan',
    run: (b) => b.gstinByPan({ pan: SANDBOX_PAN }),
  },
  {
    method: 'fssai',
    operationId: 'business.fssai',
    run: (b) => b.fssai({ fssaiNumber: '10000000000001' }),
  },
  {
    method: 'udyamAdvance',
    operationId: 'business.udyamAdvance',
    run: (b) => b.udyamAdvance({ udyamNumber: UDYAM }),
  },
  {
    method: 'udyam',
    operationId: 'business.udyam',
    run: (b) => b.udyam({ udyamNumber: UDYAM }),
  },
])

describe('BusinessResource', () => {
  test('gstin sends the GSTIN as the input and nothing else', async () => {
    const transport = new FakeTransport()

    await make(transport).gstin({ gstin: SANDBOX_GSTIN })

    expect(jsonBodyOf(transport.onlyPost()).input).toEqual({ gstin: SANDBOX_GSTIN })
  })

  test('a missing identifier is refused by name before anything is sent', async () => {
    const transport = new FakeTransport()
    const business = make(transport)

    const gstin = await refusalOf(business.gstin({} as never))
    const udyam = await refusalOf(business.udyam({} as never))

    expect(gstin).toContain('input.gstin')
    expect(udyam).toContain('input.udyamNumber')
    expect(transport.posts).toHaveLength(0)
  })

  test('companyProfile and companyDirectors are separate operations on separate paths', async () => {
    const transport = new FakeTransport()
    const business = make(transport)

    await business.companyProfile({ cin: CIN })
    await business.companyDirectors({ cin: CIN })

    expect(transport.posts.map((post) => post.path)).toEqual([
      '/v1/business/company-profile',
      '/v1/business/company-directors',
    ])
  })
})
