// finsour.identity: the one-call lookups, and the DigiLocker resource it holds for its callers.
import { describe, expect, test } from 'vitest'
import type { DigilockerResource } from '../../src/digilocker'
import type { ConsentRequestOptions } from '../../src/resources/base'
import { IdentityResource } from '../../src/resources/identity'
import { CONSENT, FakeTransport, SANDBOX_PAN, jsonBodyOf } from './fake-transport'
import { defineMethodTests } from './method-cases'
import { refusalOf } from './refusals'

// The session flows are another class's job and have their own tests; here it is only held and exposed.
const digilocker = {} as unknown as DigilockerResource
const make = (transport: FakeTransport): IdentityResource =>
  new IdentityResource(transport, digilocker)

defineMethodTests<IdentityResource>('identity', make, [
  {
    method: 'drivingLicence',
    operationId: 'identity.drivingLicence',
    run: (i) => i.drivingLicence({ licenceNumber: 'ZZ0120250000001', dateOfBirth: '1990-01-01' }),
  },
  {
    method: 'pan',
    operationId: 'identity.pan',
    run: (i) => i.pan({ pan: SANDBOX_PAN }, { consent: CONSENT }),
  },
  {
    method: 'drivingLicenceAdvance',
    operationId: 'identity.drivingLicenceAdvance',
    run: (i) =>
      i.drivingLicenceAdvance({ licenceNumber: 'ZZ0120250000001', dateOfBirth: '1990-01-01' }),
  },
  {
    method: 'voterId',
    operationId: 'identity.voterId',
    run: (i) => i.voterId({ epicNumber: 'ZZZ0000001' }, { consent: CONSENT }),
  },
  {
    method: 'faceMatch',
    operationId: 'identity.faceMatch',
    run: (i) => i.faceMatch({ idImage: 'AAAA', selfieImage: 'AAAA' }, { consent: CONSENT }),
  },
  {
    method: 'panAdvance',
    operationId: 'identity.panAdvance',
    run: (i) => i.panAdvance({ pan: SANDBOX_PAN }, { consent: CONSENT }),
  },
  {
    method: 'panProfile',
    operationId: 'identity.panProfile',
    run: (i) => i.panProfile({ pan: SANDBOX_PAN }, { consent: CONSENT }),
  },
  {
    method: 'emailStart',
    operationId: 'identity.emailStart',
    run: (i) =>
      i.emailStart({ email: 'person@example.com', name: 'Test Person' }, { consent: CONSENT }),
  },
  {
    method: 'emailVerifyOtp',
    operationId: 'identity.emailVerifyOtp',
    run: (i) => i.emailVerifyOtp({ verificationId: 'verification-0001', otp: '123456' }),
  },
  {
    method: 'idCardFields',
    operationId: 'identity.idCardFields',
    run: (i) => i.idCardFields({ frontImage: 'AAAA' }, { consent: CONSENT }),
  },
  {
    method: 'digitalAge',
    operationId: 'identity.digitalAge',
    run: (i) => i.digitalAge({ mobile: '9000000001' }, { consent: CONSENT }),
  },
  {
    method: 'faceCrop',
    operationId: 'identity.faceCrop',
    run: (i) => i.faceCrop({ cardImage: 'AAAA' }, { consent: CONSENT }),
  },
  {
    method: 'panBasicLink',
    operationId: 'identity.panBasicLink',
    run: (i) => i.panBasicLink({ redirectUrl: 'https://example.com/return' }),
  },
  {
    method: 'panBasic',
    operationId: 'identity.panBasic',
    run: (i) =>
      i.panBasic(
        { sessionId: 'session-0001', panNumber: SANDBOX_PAN, nameOnPan: 'Test Person' },
        { consent: CONSENT },
      ),
  },
  {
    method: 'dlDigilockerLink',
    operationId: 'identity.dlDigilockerLink',
    run: (i) => i.dlDigilockerLink({ redirectUrl: 'https://example.com/return' }),
  },
  {
    method: 'dlDigilocker',
    operationId: 'identity.dlDigilocker',
    run: (i) =>
      i.dlDigilocker(
        { sessionId: 'session-0001', licenceNumber: 'ZZ0120250000001' },
        { consent: CONSENT },
      ),
  },
])

describe('IdentityResource', () => {
  test('exposes the DigiLocker resource it was given as `.digilocker`', () => {
    expect(make(new FakeTransport()).digilocker).toBe(digilocker)
  })

  test('has no method of its own for the DigiLocker steps', () => {
    const identity = make(new FakeTransport())
    expect('digilockerStart' in identity).toBe(false)
    expect('digilockerConsent' in identity).toBe(false)
  })

  test('drivingLicence needs both fields', async () => {
    const transport = new FakeTransport()
    const message = await refusalOf(
      make(transport).drivingLicence({ licenceNumber: 'ZZ0120250000001' } as never),
    )
    expect(message).toContain('input.dateOfBirth')
    expect(transport.posts).toHaveLength(0)
  })

  test('pan sends consent when given and refuses to send without it', async () => {
    const transport = new FakeTransport()
    const identity = make(transport)

    await identity.pan({ pan: SANDBOX_PAN }, { consent: CONSENT })
    const message = await refusalOf(identity.pan({ pan: SANDBOX_PAN }, {} as ConsentRequestOptions))

    expect(jsonBodyOf(transport.onlyPost()).options).toMatchObject({
      consent: { obtained: true, purpose: 'kyc' },
    })
    expect(message).toContain('options.consent')
    expect(message).not.toContain(SANDBOX_PAN)
  })
})
