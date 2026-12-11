// The platform's request shape, `{ input, options? }`, built from what a caller passes.
//
// WHAT IS COPIED INTO `options`: `reference` and `consent`, and nothing else. `RequestOptions` also carries the
// SDK's own knobs (`idempotencyKey`, `timeoutMs`, `maxRetries`, `signal`, `clientRequestId`); those are headers and
// transport settings, and a field the platform does not know in `options` would be refused. `webhookUrl` is never
// sent either: the platform refuses a per-request one, and because only two fields are copied by name, a caller who
// smuggles it in through a cast still cannot reach the wire.
//
// CONSENT: `obtained` is the CALLER's statement and is copied exactly as given. The SDK writes only `at`, and only
// when the caller left it out, because the platform wants a time and "now" is when the call is made. It never
// supplies `obtained: true` on anyone's behalf (DECISIONS 14).
//
// `input` is left out when it is `undefined`: a document upload's `payload` part carries `{ options }` alone.

import type { BuildRequestBody } from '../contract'

type Built = ReturnType<BuildRequestBody>
type BuiltOptions = NonNullable<Built['options']>

export const buildRequestBody: BuildRequestBody = (input, options) => {
  const body: Built = {}
  if (input !== undefined) body.input = input

  const built: BuiltOptions = {}
  if (options?.reference !== undefined) built.reference = options.reference
  const consent = options?.consent
  if (consent !== undefined) {
    built.consent = {
      obtained: consent.obtained,
      at:
        typeof consent.at === 'string' && consent.at !== '' ? consent.at : new Date().toISOString(),
      purpose: consent.purpose,
    }
  }
  if (Object.keys(built).length > 0) body.options = built

  return body
}
