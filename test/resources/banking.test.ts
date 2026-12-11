// finsour.banking: eight checks, five of them consent-bound.
import { describe, expect, test } from 'vitest'
import type { ConsentRequestOptions } from '../../src/resources/base'
import { BankingResource } from '../../src/resources/banking'
import { CONSENT, FakeTransport, SANDBOX_PAN, jsonBodyOf } from './fake-transport'
import { defineMethodTests } from './method-cases'
import { refusalOf } from './refusals'

const make = (transport: FakeTransport): BankingResource => new BankingResource(transport)

// Placeholder base64: the SDK does not decode an image, and the platform's schema asks only for the alphabet.
const IMAGE_BASE64 = 'AAAA'

const ACCOUNT = { accountNumber: '10000000001', ifsc: 'ZZSB0SANDBX' }

defineMethodTests<BankingResource>('banking', make, [
  {
    method: 'bankAccountPennyDrop',
    operationId: 'banking.bankAccountPennyDrop',
    run: (b) => b.bankAccountPennyDrop(ACCOUNT),
  },
  {
    method: 'bankAccount',
    operationId: 'banking.bankAccount',
    run: (b) => b.bankAccount(ACCOUNT),
  },
  {
    method: 'ifsc',
    operationId: 'banking.ifsc',
    run: (b) => b.ifsc({ ifsc: 'ZZSB0SANDBX' }),
  },
  {
    method: 'cheque',
    operationId: 'banking.cheque',
    run: (b) => b.cheque({ chequeImage: IMAGE_BASE64 }, { consent: CONSENT }),
  },
  {
    method: 'bankAccountByMobile',
    operationId: 'banking.bankAccountByMobile',
    run: (b) => b.bankAccountByMobile({ mobile: '9000000001' }, { consent: CONSENT }),
  },
  {
    method: 'vpa',
    operationId: 'banking.vpa',
    run: (b) => b.vpa({ vpa: 'r.kumar@zsandbox' }, { consent: CONSENT }),
  },
  {
    method: 'vpaByMobile',
    operationId: 'banking.vpaByMobile',
    run: (b) => b.vpaByMobile({ mobile: '9000000001' }, { consent: CONSENT }),
  },
  {
    method: 'panBankLink',
    operationId: 'banking.panBankLink',
    run: (b) => b.panBankLink({ pan: SANDBOX_PAN, ...ACCOUNT }, { consent: CONSENT }),
  },
])

describe('the consent-bound banking checks', () => {
  test('each refuses a call without consent, before anything is sent', async () => {
    const transport = new FakeTransport()
    const banking = make(transport)
    const none = {} as ConsentRequestOptions

    const messages = await Promise.all([
      refusalOf(banking.bankAccountByMobile({ mobile: '9000000001' }, none)),
      refusalOf(banking.vpa({ vpa: 'r.kumar@zsandbox' }, none)),
      refusalOf(banking.vpaByMobile({ mobile: '9000000001' }, none)),
      refusalOf(banking.panBankLink({ pan: SANDBOX_PAN, ...ACCOUNT }, none)),
    ])

    for (const message of messages) expect(message).toContain('options.consent')
    expect(transport.posts).toHaveLength(0)
  })

  test('the two account checks need no consent', async () => {
    const transport = new FakeTransport()
    const banking = make(transport)

    await banking.bankAccountPennyDrop(ACCOUNT)
    await banking.bankAccount(ACCOUNT)

    expect(transport.posts.map((post) => post.path)).toEqual([
      '/v1/banking/bank-account-penny-drop',
      '/v1/banking/bank-account',
    ])
    for (const post of transport.posts) {
      const options = jsonBodyOf(post).options as { consent?: unknown } | undefined
      expect(options?.consent).toBeUndefined()
    }
  })

  test('a consent purpose over 64 characters is refused without echoing it', async () => {
    const transport = new FakeTransport()
    const purpose = 'x'.repeat(65)

    const message = await refusalOf(
      make(transport).vpa({ vpa: 'r.kumar@zsandbox' }, { consent: { obtained: true, purpose } }),
    )

    expect(message).toContain('options.consent.purpose')
    expect(message).not.toContain(purpose)
  })
})
