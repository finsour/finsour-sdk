import { describe, expect, it } from 'vitest'

import type { ConsentInput } from '../../src/contract'
import { DigilockerError } from '../../src/core/errors'
import {
  DigilockerResource,
  OtpSession,
  type DigilockerStartInput,
  type DigilockerStartOptions,
} from '../../src/digilocker'
import { FakeTransport, fakeClock, jsonValueOf, response } from '../jobs/fake-transport'

const SESSION_ID = 'dls_01ARZ3NDEKTSV4RRFFQ69G5FAV'
const EXPIRES_AT = '2026-10-13T10:15:00.000Z'
const consent: ConsentInput = { obtained: true, purpose: 'kyc' }

// Clearly fake values. The Aadhaar number fails its checksum, the PAN is a pattern placeholder (AAAAA0000A is not
// anyone's), and nothing here is a real person.
const startInput: DigilockerStartInput = {
  aadhaarNumber: '222222222222',
  name: 'Test Person',
  dateOfBirth: '1990-01-01',
  gender: 'MALE',
  mobile: '6000000000',
}
const PAN_INPUT = { panNumber: 'AAAAA0000A', nameOnPan: 'Test Person' }

// What a refused consent looks like: the SDK's own code, or the platform's if validation lets it through.
const CONSENT_REFUSED = { code: expect.stringMatching(/^(INVALID_INPUT|CONSENT_REQUIRED)$/) }

const ANSWER = { found: true, source: { fetchedAt: '2026-10-13T10:00:00.000Z' } }

function setup(options: { otpRequired?: boolean } = {}) {
  const otpRequired = options.otpRequired ?? true
  const transport = new FakeTransport()
  const clock = fakeClock()
  const digilocker = new DigilockerResource(transport, clock)
  transport.postHandler = (request) => {
    switch (request.path) {
      case '/v1/identity/digilocker-start':
        return response({
          sessionId: SESSION_ID,
          otpRequired,
          maskedMobile: otpRequired ? 'XXXXXX0000' : null,
          expiresAt: EXPIRES_AT,
        })
      case '/v1/identity/digilocker-verify-otp':
        return response({
          sessionId: SESSION_ID,
          verified: true,
          expiresAt: '2026-10-13T10:16:00.000Z',
        })
      default:
        return response(ANSWER)
    }
  }
  return { transport, clock, digilocker }
}

async function started(options: { otpRequired?: boolean } = {}) {
  const context = setup(options)
  const session = await context.digilocker.start(startInput, { consent })
  return { ...context, session }
}

describe('DigilockerResource.start', () => {
  it('posts the details with the consent and returns a one-time-code session', async () => {
    const { transport, session } = await started()

    const request = transport.sentPost(1)
    expect(request.path).toBe('/v1/identity/digilocker-start')
    expect(jsonValueOf(request.body)).toMatchObject({
      input: startInput,
      options: { consent: { obtained: true, purpose: 'kyc' } },
    })
    expect(session).toMatchObject({
      kind: 'otp',
      sessionId: SESSION_ID,
      otpRequired: true,
      maskedMobile: 'XXXXXX0000',
      expiresAt: EXPIRES_AT,
    })
  })

  it('refuses a start without consent, before sending', async () => {
    const { transport, digilocker } = setup()
    await expect(digilocker.start(startInput, {} as DigilockerStartOptions)).rejects.toMatchObject(
      CONSENT_REFUSED,
    )
    expect(transport.posts).toHaveLength(0)
  })

  it('reports an answer without a session as unreadable', async () => {
    const { transport, digilocker } = setup()
    transport.postHandler = () => response({})
    await expect(digilocker.start(startInput, { consent })).rejects.toMatchObject({
      code: 'RESPONSE_UNREADABLE',
    })
  })
})

describe('the one-time-code session', () => {
  it('refuses aadhaar() and pan() before the code is verified, and sends nothing', async () => {
    const { transport, session } = await started()
    const sent = transport.posts.length

    const aadhaar = await session.aadhaar().catch((e: unknown) => e)
    const pan = await session.pan(PAN_INPUT, { consent }).catch((e: unknown) => e)

    expect(aadhaar).toBeInstanceOf(DigilockerError)
    expect(aadhaar).toMatchObject({ code: 'DIGILOCKER_STEP_NOT_ALLOWED' })
    expect(pan).toMatchObject({ code: 'DIGILOCKER_STEP_NOT_ALLOWED' })
    expect(transport.posts).toHaveLength(sent)
  })

  it('opens aadhaar() and pan() once verifyOtp() succeeds', async () => {
    const { transport, session } = await started()
    expect((session as OtpSession).verified).toBe(false)

    await session.verifyOtp('123456')
    expect((session as OtpSession).verified).toBe(true)
    // The window moves to the one the platform reported on verification.
    expect(session.expiresAt).toBe('2026-10-13T10:16:00.000Z')

    await session.aadhaar()
    await session.pan(PAN_INPUT, { consent })

    expect(transport.posts.map((p) => p.path)).toEqual([
      '/v1/identity/digilocker-start',
      '/v1/identity/digilocker-verify-otp',
      '/v1/identity/digilocker-aadhaar',
      '/v1/identity/digilocker-pan',
    ])
    expect(jsonValueOf(transport.sentPost(2).body)).toMatchObject({
      input: { sessionId: SESSION_ID, otp: '123456' },
    })
    expect(jsonValueOf(transport.sentPost(3).body)).toMatchObject({
      input: { sessionId: SESSION_ID },
    })
    expect(jsonValueOf(transport.sentPost(4).body)).toMatchObject({
      input: { sessionId: SESSION_ID, ...PAN_INPUT },
      options: { consent: { obtained: true } },
    })
  })

  it('stays closed when the platform refuses the code', async () => {
    const { transport, session } = await started()
    transport.postHandler = () => {
      throw new DigilockerError('DIGILOCKER_OTP_INVALID', 'That code was not accepted.', {
        status: 422,
      })
    }

    await expect(session.verifyOtp('000000')).rejects.toMatchObject({
      code: 'DIGILOCKER_OTP_INVALID',
    })
    expect((session as OtpSession).verified).toBe(false)

    const sent = transport.posts.length
    await expect(session.aadhaar()).rejects.toMatchObject({ code: 'DIGILOCKER_STEP_NOT_ALLOWED' })
    expect(transport.posts).toHaveLength(sent)
  })

  it('is open from the start when the platform sent no code', async () => {
    const { transport, session } = await started({ otpRequired: false })
    expect(session).toMatchObject({ otpRequired: false, maskedMobile: null })
    expect((session as OtpSession).verified).toBe(true)

    await session.aadhaar()
    expect(transport.sentPost(2).path).toBe('/v1/identity/digilocker-aadhaar')
  })

  it('still needs consent for pan()', async () => {
    const { transport, session } = await started({ otpRequired: false })
    const sent = transport.posts.length
    await expect(session.pan(PAN_INPUT, {})).rejects.toMatchObject(CONSENT_REFUSED)
    expect(transport.posts).toHaveLength(sent)
  })

  it('has no consent-flow steps', async () => {
    const { session } = await started()
    expect('drivingLicence' in session).toBe(false)
    expect('waitForConsent' in session).toBe(false)
  })
})

describe('DigilockerResource.resume', () => {
  it('does not block a one-time-code session it knows nothing about', async () => {
    const { transport, digilocker } = setup()
    const session = digilocker.resume(SESSION_ID)
    await session.aadhaar()
    expect(transport.sentPost(1).path).toBe('/v1/identity/digilocker-aadhaar')
  })

  it('blocks aadhaar() on a session the caller says still needs its code', async () => {
    const { transport, digilocker } = setup()
    const session = digilocker.resume(SESSION_ID, { otpRequired: true })
    await expect(session.aadhaar()).rejects.toMatchObject({ code: 'DIGILOCKER_STEP_NOT_ALLOWED' })
    expect(transport.posts).toHaveLength(0)
  })

  it('opens a session the caller says was already verified', async () => {
    const { transport, digilocker } = setup()
    const session = digilocker.resume(SESSION_ID, { otpRequired: true, verified: true })
    await session.aadhaar()
    expect(transport.posts).toHaveLength(1)
  })

  it('refuses an empty id', () => {
    const { digilocker } = setup()
    expect(() => digilocker.resume('')).toThrow()
  })
})
