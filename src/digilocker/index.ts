// B3. DigiLocker: the person's own government documents, read with their consent, in the one-time-code flow.
//
//   start(...)            sends the person a code   -> OtpSession
//   session.verifyOtp()   then aadhaar() and pan()
//
// `finsour.identity.digilocker` is this resource (B2's `IdentityResource` constructs it and exposes it). It is not
// offered on the hosted sandbox; the platform answers `PRODUCT_NOT_AVAILABLE` there. The consent-link flows
// (`identity/pan-basic-link` and the driving-licence pair) are plain `finsour.identity` methods, not sessions.
//
// `resume(sessionId)` rebuilds a session object for an id the caller kept elsewhere. A resumed session knows only what
// the caller tells it, and the platform remains the authority on whether the session is open (a step on a closed one
// is an error answer).

import type { DigilockerOtpSession, FinsourResponse, Transport } from '../contract'
import { clientError } from '../core/errors'
import { defaultSleep, type WaitTimers } from '../resources/jobs'
import { OtpSession, type OtpSessionInit, type SessionContext } from './sessions'
import { isRecord, postStep } from './steps'
import type { DigilockerStartInput, DigilockerStartOptions, ResumeOtpSession } from './types'

export { OtpSession } from './sessions'
export type { OtpSessionInit, SessionContext } from './sessions'
export type { DigilockerStartInput, DigilockerStartOptions, ResumeOtpSession } from './types'

function unreadable(what: string, response: FinsourResponse<unknown>) {
  return clientError('RESPONSE_UNREADABLE', `The platform's ${what} answer is missing a field.`, {
    requestId: response.requestId,
    clientRequestId: response.clientRequestId,
    idempotencyKey: response.idempotencyKey,
  })
}

export class DigilockerResource {
  private readonly context: SessionContext

  /** `timers` is for tests: the sessions' `waitForConsent` sleeps and reads the clock through it. */
  constructor(transport: Transport, timers: WaitTimers = {}) {
    this.context = {
      transport,
      sleep: timers.sleep ?? defaultSleep,
      now: timers.now ?? (() => Date.now()),
    }
  }

  /**
   * Starts the one-time-code flow: the platform sends the person a code (`otpRequired`), and `verifyOtp()` opens the
   * session. Consent is mandatory, so `options` is too.
   */
  async start(
    input: DigilockerStartInput,
    options: DigilockerStartOptions,
  ): Promise<DigilockerOtpSession> {
    const response = await postStep<unknown>(
      this.context.transport,
      'identity.digilockerStart',
      input,
      options,
    )
    const data = response.data
    if (
      !isRecord(data) ||
      typeof data.sessionId !== 'string' ||
      typeof data.otpRequired !== 'boolean' ||
      typeof data.expiresAt !== 'string'
    ) {
      throw unreadable('start', response)
    }
    const init: OtpSessionInit = {
      sessionId: data.sessionId,
      expiresAt: data.expiresAt,
      otpRequired: data.otpRequired,
      maskedMobile: typeof data.maskedMobile === 'string' ? data.maskedMobile : null,
      // No code sent means nothing to verify: the session is open as it is.
      verified: !data.otpRequired,
    }
    return new OtpSession(this.context, init)
  }

  /** Rebuilds a one-time-code session for an id the caller stored. `extra` is whatever the caller also kept. */
  resume(sessionId: string, extra?: ResumeOtpSession): DigilockerOtpSession {
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw clientError('INVALID_INPUT', 'resume() needs the session id the platform returned.')
    }
    const otpRequired = extra?.otpRequired ?? false
    return new OtpSession(this.context, {
      sessionId,
      expiresAt: extra?.expiresAt ?? '',
      otpRequired,
      maskedMobile: extra?.maskedMobile ?? null,
      verified: extra?.verified ?? !otpRequired,
    })
  }
}
