// B3. The DigiLocker one-time-code session object.
//
// STEPS REFUSED BEFORE SENDING. A one-time-code session whose code is not yet verified cannot read a document: the
// platform would answer `409 DIGILOCKER_STEP_INVALID`, after charging nothing, but the call still costs a round trip
// and a rate-limit token. The session remembers `verified` (set by a successful `verifyOtp`) and refuses `aadhaar()`
// and `pan()` itself while `otpRequired && !verified`; for a JavaScript caller that is a
// `DIGILOCKER_STEP_NOT_ALLOWED` before anything is sent.
//
// The consent-link flow this file used to hold (`createConsentLink`, `waitForConsent`, and the PAN and driving-licence
// steps behind `identity/digilocker-consent` and `identity/digilocker-driving-licence`) is gone: the platform retired
// those two APIs, and their replacements (`identity/pan-basic-link`, `identity/pan-basic`, `identity/dl-digilocker-link`,
// `identity/dl-digilocker`) are ordinary one-call lookups on `finsour.identity`.

import type { DigilockerOtpSession, FinsourResponse, RequestOptions, Transport } from '../contract'
import { clientError } from '../core/errors'
import type { SleepFn } from '../resources/jobs'
import { postStep } from './steps'

export interface SessionContext {
  readonly transport: Transport
  readonly sleep: SleepFn
  readonly now: () => number
}

interface PanInput {
  readonly panNumber: string
  readonly nameOnPan: string
}

export interface OtpSessionInit {
  readonly sessionId: string
  readonly expiresAt: string
  readonly otpRequired: boolean
  readonly maskedMobile: string | null
  readonly verified: boolean
}

export class OtpSession implements DigilockerOtpSession {
  readonly kind = 'otp' as const
  readonly sessionId: string
  readonly otpRequired: boolean
  readonly maskedMobile: string | null

  private readonly context: SessionContext
  private expiry: string
  private isVerified: boolean

  constructor(context: SessionContext, init: OtpSessionInit) {
    this.context = context
    this.sessionId = init.sessionId
    this.expiry = init.expiresAt
    this.otpRequired = init.otpRequired
    this.maskedMobile = init.maskedMobile
    this.isVerified = init.verified
  }

  /** Moves on a successful `verifyOtp`: the platform reports the window from that point. */
  get expiresAt(): string {
    return this.expiry
  }

  /** `true` once `verifyOtp` has succeeded, or from the start when the platform sent no code. */
  get verified(): boolean {
    return this.isVerified
  }

  async verifyOtp(otp: string, options?: RequestOptions): Promise<FinsourResponse<unknown>> {
    const response = await postStep<{ readonly expiresAt?: unknown }>(
      this.context.transport,
      'identity.digilockerVerifyOtp',
      { sessionId: this.sessionId, otp },
      options,
    )
    // The platform answers `verified: true` or an error; a rejected code never reaches here.
    this.isVerified = true
    const expiresAt = response.data?.expiresAt
    if (typeof expiresAt === 'string') this.expiry = expiresAt
    return response
  }

  async aadhaar(options?: RequestOptions): Promise<FinsourResponse<unknown>> {
    this.assertOpen('aadhaar')
    return postStep<unknown>(
      this.context.transport,
      'identity.digilockerAadhaar',
      { sessionId: this.sessionId },
      options,
    )
  }

  async pan(input: PanInput, options: RequestOptions): Promise<FinsourResponse<unknown>> {
    this.assertOpen('pan')
    return postStep<unknown>(
      this.context.transport,
      'identity.digilockerPan',
      { ...input, sessionId: this.sessionId },
      options,
    )
  }

  private assertOpen(step: string): void {
    if (this.otpRequired && !this.isVerified) {
      throw clientError(
        'DIGILOCKER_STEP_NOT_ALLOWED',
        `${step}() needs the one-time code verified first: call verifyOtp() with the code the person received.`,
        { operationId: 'identity.digilockerVerifyOtp', details: { step, requires: 'verifyOtp' } },
      )
    }
  }
}
