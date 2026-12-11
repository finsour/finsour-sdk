// B3. `verifyWebhook`: check a delivery really came from the platform, then hand back the typed event.
//
//   X-FinSour-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "{t}.{rawBody}")>[,v1=<hex>]
//
// This mirrors the platform's own verifier (`packages/contracts/src/webhooks/signature.ts`) rule for rule, and
// `test/fixtures/webhook-vectors.json` holds vectors made by the platform's own signer, so the two cannot drift
// unnoticed.
//
// THE RULES, AND WHY EACH IS SO.
//   - The HMAC is over the EXACT BYTES received, after `"{t}."`. A body parsed and re-serialised signs different bytes
//     whenever key order or spacing moved, so `rawBody` is the string or bytes read before any JSON parser saw them.
//     A parsed object is refused with `INVALID_INPUT` rather than reported as a bad signature: it is the commonest
//     integration mistake, and "your secret is wrong" would send the caller looking in the wrong place.
//   - The key is the secret string AS GIVEN, UTF-8 encoded: the whole `whsec_...` text, not a decoded form of it.
//   - Rotation sends two `v1` values and the receiver may hold two secrets: the delivery is genuine if any `v1` matches
//     any secret. Unknown header keys are ignored so a future `v2` can ride beside `v1` without breaking this verifier.
//   - The timestamp must be within `toleranceSeconds` (default 300) of the receiver's clock, in BOTH directions:
//     t+300 is accepted, t+301 is stale, t-301 is stale. It is checked BEFORE any HMAC, so a replayed old delivery
//     costs nothing. The tolerance bounds a replay; it is not the dedupe, which is the event's `id`.
//   - Digests are compared in constant time over the decoded bytes (`constantTimeEqual`), every candidate against every
//     secret with no early exit. REJECTED: comparing hex strings with `===`, which stops at the first differing
//     character and so leaks how much of a forged signature was right. `crypto.subtle.verify` would also do; the loop
//     is kept so the property is in this repository's code for a reader to check.
//   - A `v1` that is not 64 lowercase hex characters makes the header MALFORMED (the platform's rule), so the compared
//     lengths always agree.
//   - Only after the signature is accepted is the body parsed, and only the envelope's base fields are checked. `data`
//     is not validated against a per-type schema: a field added to an event later must not make a genuine delivery fail
//     verification.
//
// A refusal is `WEBHOOK_SIGNATURE_INVALID` with `details.reason` of `MALFORMED`, `STALE` or `MISMATCH` (the platform's
// own verdict names). A valid signature on a body that is not an event is also `MALFORMED`: the sender signed it, but
// it is not something to process. The error message never contains the secret, the header or any of the body.

import { WEBHOOK_TOLERANCE_SECONDS, type VerifyWebhookInput } from '../contract'
import { clientError } from '../core/errors'
import type { WebhookEvent } from './events'

export type {
  ChargeSettledData,
  ChargeSettledEvent,
  EndpointDisabledData,
  EndpointDisabledEvent,
  OcrFailureReason,
  OcrFieldSummary,
  OcrJobCompletedData,
  OcrJobCompletedEvent,
  OcrJobFailedData,
  OcrJobFailedEvent,
  OcrJobLowConfidenceData,
  OcrJobLowConfidenceEvent,
  OcrWarning,
  VerificationFailedData,
  VerificationFailedEvent,
  WalletCreditReason,
  WalletCreditedData,
  WalletCreditedEvent,
  WalletReversedData,
  WalletReversedEvent,
  WebhookEvent,
  WebhookEventOf,
  WithRequestId,
} from './events'

export type SignatureRefusal = 'MALFORMED' | 'STALE' | 'MISMATCH'

const HEX_DIGEST = /^[0-9a-f]{64}$/
const UNIX_SECONDS = /^[0-9]{1,12}$/

const encoder = new TextEncoder()
const decoder = new TextDecoder()

interface ParsedSignature {
  readonly timestamp: number
  readonly candidates: readonly Uint8Array[]
}

function refuse(
  reason: SignatureRefusal,
  message: string,
  extra?: Readonly<Record<string, unknown>>,
) {
  return clientError('WEBHOOK_SIGNATURE_INVALID', message, { details: { reason, ...extra } })
}

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from({ length: hex.length / 2 }, (_, i) =>
    Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16),
  )
}

/** `null` is MALFORMED. Mirrors the platform's `parseSignatureHeader`, including its refusal of a second `t`. */
function parseSignatureHeader(header: unknown): ParsedSignature | null {
  if (typeof header !== 'string') return null
  let timestamp: number | null = null
  const candidates: Uint8Array[] = []
  for (const part of header.split(',')) {
    const separator = part.indexOf('=')
    if (separator === -1) return null
    const key = part.slice(0, separator).trim()
    const value = part.slice(separator + 1).trim()
    if (key === 't') {
      if (timestamp !== null || !UNIX_SECONDS.test(value)) return null
      timestamp = Number(value)
    } else if (key === 'v1') {
      if (!HEX_DIGEST.test(value)) return null
      candidates.push(fromHex(value))
    }
    // Any other key (a future `v2`) is ignored.
  }
  if (timestamp === null || candidates.length === 0) return null
  return { timestamp, candidates }
}

/** `"{t}."` followed by the body, in one fresh buffer: the bytes the sender signed. */
function signedMessage(timestamp: number, rawBody: string | Uint8Array): Uint8Array<ArrayBuffer> {
  const prefix = encoder.encode(`${timestamp}.`)
  const body = typeof rawBody === 'string' ? encoder.encode(rawBody) : rawBody
  const message = new Uint8Array(new ArrayBuffer(prefix.length + body.length))
  message.set(prefix, 0)
  message.set(body, prefix.length)
  return message
}

async function hmacSha256(secret: string, message: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, message))
}

/** Constant time in the length of the inputs. Unequal lengths are unequal and are not secret. */
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let difference = 0
  for (let i = 0; i < a.length; i += 1) {
    difference |= (a[i] ?? 0) ^ (b[i] ?? 0)
  }
  return difference === 0
}

function secretList(secrets: string | readonly string[]): readonly string[] {
  const list = typeof secrets === 'string' ? [secrets] : [...secrets]
  if (
    list.length === 0 ||
    list.some((secret) => typeof secret !== 'string' || secret.length === 0)
  ) {
    throw clientError(
      'INVALID_INPUT',
      'verifyWebhook needs at least one non-empty signing secret (the endpoint whsec_ value; two during a rotation).',
    )
  }
  return list
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The envelope's base fields, nothing about `data` beyond "an object". */
function isEvent(value: unknown): value is WebhookEvent {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.deliveryId === 'string' &&
    typeof value.type === 'string' &&
    typeof value.apiVersion === 'string' &&
    (value.environment === 'SANDBOX' || value.environment === 'PRODUCTION') &&
    typeof value.createdAt === 'string' &&
    Number.isInteger(value.attempt) &&
    isRecord(value.data)
  )
}

export async function verifyWebhook(input: VerifyWebhookInput): Promise<WebhookEvent> {
  const secrets = secretList(input.secrets)
  if (typeof input.rawBody !== 'string' && !(input.rawBody instanceof Uint8Array)) {
    throw clientError(
      'INVALID_INPUT',
      'rawBody must be the request body exactly as received, a string or a Uint8Array. A parsed object cannot be verified: configure the framework to keep the raw body for this route.',
    )
  }
  const tolerance = input.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw clientError(
      'INVALID_INPUT',
      'toleranceSeconds must be a number of seconds, zero or more.',
    )
  }

  const parsed = parseSignatureHeader(input.signatureHeader)
  if (parsed === null) {
    throw refuse(
      'MALFORMED',
      'The X-FinSour-Signature header is not in the form t=<unix seconds>,v1=<64 hex characters>.',
    )
  }

  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000)
  const skewSeconds = now - parsed.timestamp
  if (Math.abs(skewSeconds) > tolerance) {
    throw refuse(
      'STALE',
      `The webhook timestamp is more than ${tolerance} seconds from this server's clock. Check the clock, or this is a replayed delivery.`,
      { toleranceSeconds: tolerance, skewSeconds },
    )
  }

  const message = signedMessage(parsed.timestamp, input.rawBody)

  // Every secret against every candidate, with no early exit.
  const expected = await Promise.all(secrets.map((secret) => hmacSha256(secret, message)))
  let matched = false
  for (const digest of expected) {
    for (const candidate of parsed.candidates) {
      if (constantTimeEqual(digest, candidate)) matched = true
    }
  }
  if (!matched) {
    throw refuse(
      'MISMATCH',
      'No v1 signature in the header matches this body with any of the secrets given. Check the secret, and that the body is the raw bytes as received.',
    )
  }

  let event: unknown
  try {
    event = JSON.parse(
      typeof input.rawBody === 'string' ? input.rawBody : decoder.decode(input.rawBody),
    )
  } catch {
    throw refuse('MALFORMED', 'The signature is valid but the body is not JSON.')
  }
  if (!isEvent(event)) {
    throw refuse('MALFORMED', 'The signature is valid but the body is not a FinSour webhook event.')
  }
  return event
}
