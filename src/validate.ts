// The checks the spec cannot carry, run before anything is sent (PLAN §2.5, platform follow-up F-3). The platform
// still validates every request in full; this file only turns four known gaps into an error that names the field:
//
//   - the input is a plain object and holds every key its schema lists as `required`;
//   - "send exactly one of" (EXACTLY_ONE_OF), which the spec states in prose and cannot express as a schema;
//   - `options.consent` on a consent-bound API: the caller's own `obtained: true` and a purpose of 1 to 64 characters;
//   - `options.reference` within its length.
//
// REJECTED: validating the whole input against `inputSchema`. That needs a JSON Schema engine (a runtime dependency
// this package does not have), duplicates what the platform does on every call, and would let the two disagree on a
// pattern. A request the platform would refuse costs one round trip and no money (the refusal comes before any hold).
//
// Every message names the operation and the field and NEVER the value: an input carries personal data, and an error
// message ends up in logs. The consent rule is also why `obtained` must be the literal `true` the caller wrote: the SDK
// never records consent on anyone's behalf (DECISIONS 14).
//
// A document API is the exception to the input checks: its body is a file, not an `input` object, so nothing about
// `input` applies. Its consent and reference are still checked.
import { CONSENT_PURPOSE_MAX_LENGTH, EXACTLY_ONE_OF, REFERENCE_MAX_LENGTH } from './contract'
import type { OperationMeta, RequestOptions } from './contract'
import { clientError } from './core/errors'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === '[object Object]'
}

/** Present means given and non-empty: `undefined`, `null` and `''` all count as absent. */
function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function checkInput(operation: OperationMeta, input: unknown): void {
  if (!isPlainObject(input)) {
    throw clientError('INVALID_INPUT', `${operation.id}: input must be an object`)
  }

  const required = operation.inputSchema.required
  if (Array.isArray(required)) {
    for (const key of required) {
      if (typeof key === 'string' && !isPresent(input[key])) {
        throw clientError('INVALID_INPUT', `${operation.id}: input.${key} is required`)
      }
    }
  }

  const exactlyOne = EXACTLY_ONE_OF[operation.id]
  if (exactlyOne !== undefined) {
    const given = exactlyOne.filter((key) => isPresent(input[key])).length
    if (given !== 1) {
      throw clientError(
        'INVALID_INPUT',
        `${operation.id}: send exactly one of ${exactlyOne.map((key) => `input.${key}`).join(', ')} (got ${given})`,
      )
    }
  }
}

function checkConsent(operation: OperationMeta, options: RequestOptions | undefined): void {
  // Read as `unknown`: a JavaScript caller can pass anything, and the type's `obtained: true` proves nothing there.
  const consent: unknown = options?.consent
  if (!isPlainObject(consent)) {
    throw clientError(
      'INVALID_INPUT',
      `${operation.id} needs options.consent, { obtained: true, purpose }, from the caller; none was given`,
    )
  }
  if (consent.obtained !== true) {
    throw clientError(
      'INVALID_INPUT',
      `${operation.id}: options.consent.obtained must be the literal true, written by the caller`,
    )
  }
  const purpose = consent.purpose
  if (
    typeof purpose !== 'string' ||
    purpose.length < 1 ||
    purpose.length > CONSENT_PURPOSE_MAX_LENGTH
  ) {
    throw clientError(
      'INVALID_INPUT',
      `${operation.id}: options.consent.purpose must be 1 to ${CONSENT_PURPOSE_MAX_LENGTH} characters`,
    )
  }
}

function checkReference(operation: OperationMeta, options: RequestOptions | undefined): void {
  const reference: unknown = options?.reference
  if (reference === undefined) return
  if (typeof reference !== 'string' || reference.length > REFERENCE_MAX_LENGTH) {
    throw clientError(
      'INVALID_INPUT',
      `${operation.id}: options.reference must be a string of at most ${REFERENCE_MAX_LENGTH} characters`,
    )
  }
}

/** Throws `INVALID_INPUT` (an `InvalidRequestError`) on the first breach; returns nothing when the call may go. */
export function validateInput(
  operation: OperationMeta,
  input: unknown,
  options?: RequestOptions,
): void {
  if (operation.mode !== 'async-document') checkInput(operation, input)
  if (operation.consentRequired) checkConsent(operation, options)
  checkReference(operation, options)
}
