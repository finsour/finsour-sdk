// finsour.legal: Aadhaar eSign and its status.
import { describe, expect, test } from 'vitest'
import { LegalResource } from '../../src/resources/legal'
import type { ConsentRequestOptions } from '../../src/resources/base'
import { CONSENT, FakeTransport, jsonBodyOf } from './fake-transport'
import { defineMethodTests } from './method-cases'
import { refusalOf } from './refusals'

const make = (transport: FakeTransport): LegalResource => new LegalResource(transport)

const DOCUMENT = { fileName: 'agreement.pdf', pdfBase64: 'A'.repeat(120) }
const SIGNER = { name: 'Test Person' }

defineMethodTests<LegalResource>('legal', make, [
  {
    method: 'aadhaarEsign',
    operationId: 'legal.aadhaarEsign',
    run: (l) => l.aadhaarEsign({ document: DOCUMENT, signer: SIGNER }, { consent: CONSENT }),
  },
  {
    method: 'aadhaarEsignStatus',
    operationId: 'legal.aadhaarEsignStatus',
    run: (l) => l.aadhaarEsignStatus({ signingId: 'signing-0001' }),
  },
])

describe('legal.aadhaarEsign', () => {
  test('is refused without consent, before anything is sent', async () => {
    const transport = new FakeTransport()
    const message = await refusalOf(
      make(transport).aadhaarEsign(
        { document: DOCUMENT, signer: SIGNER },
        {} as ConsentRequestOptions,
      ),
    )
    expect(message).toContain('options.consent')
    expect(transport.posts).toHaveLength(0)
  })

  test('needs its document and signer, and never repeats the document in a refusal', async () => {
    const transport = new FakeTransport()
    const message = await refusalOf(
      make(transport).aadhaarEsign({ document: DOCUMENT } as never, { consent: CONSENT }),
    )
    expect(message).toContain('input.signer')
    expect(message).not.toContain(DOCUMENT.pdfBase64)
    expect(transport.posts).toHaveLength(0)
  })

  test('sends the consent in the platform body', async () => {
    const transport = new FakeTransport()
    await make(transport).aadhaarEsign({ document: DOCUMENT, signer: SIGNER }, { consent: CONSENT })
    expect(jsonBodyOf(transport.onlyPost()).options).toMatchObject({
      consent: { obtained: true, purpose: 'kyc' },
    })
  })
})
