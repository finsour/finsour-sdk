// B3. The request shape of the DigiLocker entry point, from `spec/api-edge.products.schemas.json`
// (`IdentityDigilockerStartInput`). Written by hand beside the session objects so
// this folder compiles without the generated types; `src/validate.ts` still checks every value against the spec's
// schema before anything is sent.

import type { ConsentInput, RequestOptions } from '../contract'

/** `identity.digilockerStart`. Every field is the PERSON's; none is logged by the SDK. */
export interface DigilockerStartInput {
  /** 12 digits. The platform sends the person a one-time code to the mobile registered with it. */
  readonly aadhaarNumber: string
  readonly name: string
  /** `YYYY-MM-DD`. */
  readonly dateOfBirth: string
  readonly gender: 'MALE' | 'FEMALE' | 'TRANSGENDER'
  /** 10 digits, starting 6 to 9. */
  readonly mobile: string
}

/** Consent is mandatory for `identity.digilockerStart`, so its options are required and carry it. */
export type DigilockerStartOptions = RequestOptions & { readonly consent: ConsentInput }

/**
 * What a caller who kept only a session id can say about it. Everything is optional: the platform enforces the real
 * state (a session that is not open, or a step out of order, is an error answer), and these only let the SDK refuse a
 * step early.
 */
export interface ResumeOtpSession {
  /** Defaults to `false`: unknown means the SDK does not block `aadhaar()` or `pan()`; the platform decides. */
  readonly otpRequired?: boolean
  /** Whether `verifyOtp` already succeeded. Only read when `otpRequired` is `true`. */
  readonly verified?: boolean
  readonly maskedMobile?: string | null
  /** ISO time. Empty when unknown. */
  readonly expiresAt?: string
}
