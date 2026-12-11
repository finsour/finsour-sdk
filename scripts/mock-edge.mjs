// A contract-level fake of api-edge, for running the smokes and the MCP end to end without the platform.
// NOT the platform. It answers the public API (`/v1/...`) with the envelope, the headers and the error codes the
// SDK's contract names, so `npm run smoke`, the Python smoke and the MCP server's local end-to-end can be run
// against something on localhost. It holds no real data, calls no vendor, and has no database.
//
//   node scripts/mock-edge.mjs --port 18081        (port defaults to 18081; listens on loopback only)
//
// It imports `operations` (the paths, slugs, modes and consent flags) from the BUILT SDK, `../dist/index.js`: run
// `npm run build` first. Everything else is plain Node, no dependencies.
//
// WHAT IT ENFORCES (the same order the platform's stages run in)
//   1. A request with an `Origin` header is refused 401 AUTH_KEY_INVALID (the platform refuses a browser's key).
//   2. `X-Api-Key` is required (401 AUTH_KEY_MISSING) and must be `fs_test_` + 18 + `_` + 43 base62 characters (401
//      AUTH_KEY_INVALID). Any well-formed sandbox key is accepted; `fs_live_` keys are refused: this fake is sandbox
//      only. The key is never logged or echoed.
//   3. `FinSour-Version`, when sent, must be the SDK's API_VERSION (400 API_VERSION_UNSUPPORTED).
//   4. A JSON POST is `{ input, options? }`. `options` may hold `reference` (up to 128 characters) and `consent`;
//      anything else (`webhookUrl`...) is 422 VALIDATION_FAILED. A consent-bound API without
//      `options.consent.obtained === true` and a purpose is 422 CONSENT_REQUIRED. `input` is checked against the
//      operation's own input schema (422 VALIDATION_FAILED with `fields`, dotted paths and messages that never quote a
//      value), plus the "exactly one of" rules the spec cannot express.
//   5. `Idempotency-Key` is required (400 IDEMPOTENCY_KEY_REQUIRED) and pattern-checked (400 IDEMPOTENCY_KEY_INVALID).
//      The record is scoped by (key's keyRef, endpoint, Idempotency-Key). The fingerprint is the endpoint, the
//      canonical `input` and, for a document, the file's SHA-256, NOT `options`: that is what the platform's request
//      digest covers, so a retry that re-stamps `consent.at` is still the same request. Same key + same fingerprint
//      replays the stored status and body byte for byte, with `X-Idempotent-Replay: true` and the ORIGINAL request id.
//      Same key + different fingerprint is 409 IDEMPOTENCY_KEY_REUSED.
//   6. Failures are stored under the key like the platform's final answers; a refusal before the claim (a 4xx from the
//      steps above, or RATE_LIMITED below) stores nothing.
//
// INJECTED FAILURES, chosen by an input value (any string field of `input`; the examples use `registrationNumber`)
//   ZZRATE0001...     First request under each Idempotency-Key: 429 RATE_LIMITED with `Retry-After: 1`, nothing stored.
//                     The same key sent again succeeds. (Proves a same-key retry; a NEW key gets its own 429 first.)
//   ZZUNCERTAIN1...   First request under a key: 502 OUTCOME_UNCERTAIN, stored. The SAME key again: 409
//                     SETTLEMENT_PENDING, once. The same key after that: the stored success, replayed (reconciliation
//                     finished). The charge is taken at reconciliation, not before.
//   ZZNOTFOUND1...    200 with `found: false`, not charged.
//   ZZUPSTREAM1...    The first request carrying this exact value: 503 NO_PROVIDER_AVAILABLE, stored under that key (the
//                     same key replays it). Every later request with the same value, under a NEW key, succeeds. The
//                     value is remembered until `POST /__mock/reset`, so a check that needs the failure twice uses a
//                     second value (ZZUPSTREAM2) or resets in between.
//   a `gstin` (or any field) that breaks its schema, for example a GSTIN that is not 15 characters: 422
//                     VALIDATION_FAILED with `fields`. (The SDKs refuse that before sending; use curl.)
//
// WHAT AN OK LOOKUP RETURNS: `data` = `{ found: true, ...the input fields, owner: { name, address }, holder: { name,
// dateOfBirth }, maskedMobile, status: 'ACTIVE', source: { fetchedAt } }` with obviously fake values (TEST OWNER NAME,
// 1 TEST ROAD, XXXXXX1234), so a redaction layer can be checked. `meta.billing` is 250 minor units of `XTS`. The
// wallet starts at 1 000 000 minor units per key and falls with each charge.
//
// DOCUMENTS: `POST /v1/documents/*` takes multipart `file` + optional `payload` (`{"options":{"consent":...}}`; a
// consent-bound document needs it). The type is sniffed from the first bytes (PDF, JPEG, PNG). The answer is 202
// `{ jobId, status: 'queued', pollUrl, estimatedCompletionMs: 300 }`. `GET /v1/jobs/:id` is `processing` on the first
// poll and `succeeded` on the second, with `result` the full success envelope (`fields.name.value` 'TEST NAME',
// `fields.maskedNumber.value` 'XXXXX1234X', `fullText` 'TEST FULL TEXT'). The same key re-sent while the job runs
// replays the 202; re-sent after it succeeded it is a 200 replay of the final envelope (the platform's
// UPLOAD_ALREADY_COMPLETED case), under the upload's request id.
//
// DIGILOCKER: `start` answers `{ sessionId: 'dls_...', otpRequired: true, maskedMobile, expiresAt }`, `verify-otp`
// accepts any six-digit code but 000000 (422 DIGILOCKER_OTP_INVALID), `consent` answers `{ sessionId, consentUrl,
// expiresAt }`, and `pan` / `driving-licence` on a consent session answer 409 DIGILOCKER_CONSENT_PENDING for the first
// two calls and then the person has "agreed". A step the session does not allow is 409 DIGILOCKER_STEP_INVALID.
//
// READS: `GET /v1/products` (all ACTIVE), `GET /v1/account/balance`, `GET /v1/jobs/:id`, and `GET
// /v1/requests/:requestId` (the stored envelope at its stored status). Every answer carries `x-request-id`,
// `x-finsour-environment: sandbox`, `x-finsour-api-version`, and `x-ratelimit-limit/remaining/reset` (reported, never
// enforced: a long run must not fail on a counter).
//
// NOT THE CONTRACT, FOR THE DRIVERS ONLY (no key needed, never under /v1):
//   GET /health            200, so a driver can wait for it.
//   GET /__mock/log        the requests seen: method, path, status, error code, Idempotency-Key, replay flag, request
//                          id, consent purpose. Never a key, a header or a body.
//   POST /__mock/reset     forgets every record, job, session, injected-failure memory, balance and the log.

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { API_VERSION, EXACTLY_ONE_OF, operations } from '../dist/index.js'

const KEY_PATTERN = /^fs_test_[A-Za-z0-9]{18}_[A-Za-z0-9]{43}$/
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,255}$/
const CLIENT_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/
const TRIGGER_PATTERN = /^ZZ(RATE|UNCERTAIN|NOTFOUND|UPSTREAM)/

const CURRENCY = 'XTS'
const PRICE_MINOR = 250n
const START_BALANCE_MINOR = 1_000_000n
const RATE_LIMIT = 120
const RATE_WINDOW_MS = 60_000
const MAX_BODY_BYTES = 16 * 1024 * 1024
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
const SESSION_TTL_MS = 15 * 60 * 1000
const CONSENT_PENDING_POLLS = 2
const REFERENCE_MAX_LENGTH = 128
const CONSENT_PURPOSE_MAX_LENGTH = 64

/** code -> [HTTP status, the wire's `retryable` flag, which is written for a person]. */
const ERRORS = {
  AUTH_KEY_MISSING: [401, false],
  AUTH_KEY_INVALID: [401, false],
  API_VERSION_UNSUPPORTED: [400, false],
  IDEMPOTENCY_KEY_REQUIRED: [400, false],
  IDEMPOTENCY_KEY_INVALID: [400, false],
  IDEMPOTENCY_KEY_REUSED: [409, false],
  REQUEST_MALFORMED: [400, false],
  UNSUPPORTED_MEDIA_TYPE: [415, false],
  REQUEST_TOO_LARGE: [413, false],
  VALIDATION_FAILED: [422, false],
  CONSENT_REQUIRED: [422, false],
  PRODUCT_NOT_FOUND: [404, false],
  NOT_FOUND: [404, false],
  OCR_JOB_NOT_FOUND: [404, false],
  RATE_LIMITED: [429, true],
  OUTCOME_UNCERTAIN: [502, false],
  SETTLEMENT_PENDING: [409, true],
  NO_PROVIDER_AVAILABLE: [503, true],
  OCR_UNSUPPORTED_MEDIA_TYPE: [415, false],
  OCR_FILE_TOO_LARGE: [413, false],
  OCR_INPUT_CORRUPT: [422, false],
  DIGILOCKER_SESSION_NOT_FOUND: [404, false],
  DIGILOCKER_SESSION_EXPIRED: [410, false],
  DIGILOCKER_STEP_INVALID: [409, false],
  DIGILOCKER_OTP_INVALID: [422, false],
  DIGILOCKER_CONSENT_PENDING: [409, true],
  INTERNAL_ERROR: [500, true],
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** A 26-character ULID in Crockford base32: the shape of a job id, and of the tail of a `dls_` session id. */
function ulid() {
  let time = Date.now()
  let head = ''
  for (let i = 0; i < 10; i += 1) {
    head = CROCKFORD[time % 32] + head
    time = Math.floor(time / 32)
  }
  let tail = ''
  for (const byte of randomBytes(16)) tail += CROCKFORD[byte % 32]
  return head + tail
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Key-sorted JSON, so two spellings of one object fingerprint alike. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isObject(value)) {
    const keys = Object.keys(value).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function sha256(...parts) {
  const hash = createHash('sha256')
  for (const part of parts) hash.update(part).update('\u0000')
  return hash.digest('hex')
}

// ---------------------------------------------------------------------------------------------------------------
// Input validation: the subset of JSON Schema the generated input schemas use. Messages never quote the value.
// ---------------------------------------------------------------------------------------------------------------

function matchesType(type, value) {
  switch (type) {
    case 'string':
      return typeof value === 'string'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'integer':
      return Number.isInteger(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'null':
      return value === null
    case 'array':
      return Array.isArray(value)
    case 'object':
      return isObject(value)
    default:
      return true
  }
}

function validate(schema, value, path, fields) {
  if (Array.isArray(schema.oneOf)) {
    const fits = schema.oneOf.some((branch) => {
      const trial = {}
      validate(branch, value, path, trial)
      return Object.keys(trial).length === 0
    })
    if (!fits) fields[path] = 'Invalid value'
    return
  }
  if (schema.type !== undefined) {
    const types = [].concat(schema.type)
    if (!types.some((type) => matchesType(type, value))) {
      fields[path] = `Expected ${types.join(' or ')}`
      return
    }
  }
  if (schema.const !== undefined && value !== schema.const) {
    fields[path] = 'Invalid value'
    return
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    fields[path] = `Must be one of ${schema.enum.join(', ')}`
    return
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      fields[path] = `Must be at least ${schema.minLength} characters`
    } else if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      fields[path] = `Must be at most ${schema.maxLength} characters`
    } else if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      fields[path] = 'Invalid format'
    }
    return
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      fields[path] = `Must have at least ${schema.minItems} items`
    } else if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      fields[path] = `Must have at most ${schema.maxItems} items`
    } else if (schema.items !== undefined) {
      value.forEach((item, index) => validate(schema.items, item, `${path}.${index}`, fields))
    }
    return
  }
  if (isObject(value)) {
    const properties = isObject(schema.properties) ? schema.properties : {}
    for (const name of schema.required ?? []) {
      if (value[name] === undefined) fields[`${path}.${name}`] = 'Required'
    }
    for (const [name, inner] of Object.entries(value)) {
      if (properties[name] !== undefined)
        validate(properties[name], inner, `${path}.${name}`, fields)
      else if (schema.additionalProperties === false) fields[`${path}.${name}`] = 'Unrecognized key'
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The fake
// ---------------------------------------------------------------------------------------------------------------

const operationByPath = new Map(operations.map((operation) => [operation.path, operation]))

function executionKindOf(operation) {
  return operation.mode === 'async-document' ? 'IN_HOUSE_DOCUMENT' : 'VENDOR'
}

/** The first string field of `input` that names an injected failure, or null. */
function triggerIn(input) {
  for (const value of Object.values(input)) {
    if (typeof value !== 'string') continue
    const match = TRIGGER_PATTERN.exec(value)
    if (match !== null) return { kind: match[1], value }
  }
  return null
}

function detectMagic(bytes) {
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
  return null
}

function maskedPan(pan) {
  return typeof pan === 'string' && pan.length === 10
    ? `${pan.slice(0, 3)}XXXXX${pan.slice(8)}`
    : null
}

/** The data of an OK lookup: fake, recognisable values. */
function lookupData(input, found) {
  const source = { fetchedAt: new Date().toISOString() }
  if (!found) return { found: false, ...input, source }
  return {
    found: true,
    ...input,
    owner: { name: 'TEST OWNER NAME', address: '1 TEST ROAD' },
    holder: { name: 'TEST HOLDER', dateOfBirth: '1990-01-01' },
    maskedMobile: 'XXXXXX1234',
    status: 'ACTIVE',
    source,
  }
}

function documentData(operation, jobId) {
  // The lean result (API version 2026-11-01).
  return {
    jobId,
    status: 'completed',
    documentType: operation.slug.split('/')[1],
    confidence: 0.98,
    fields: { name: 'TEST NAME', maskedNumber: 'XXXXX1234X' },
    fieldsToReview: [],
  }
}

/** A reply is { status, bodyText, requestId, replay, headers, code }. `bodyText` is final: a replay sends these bytes. */
function reply(status, body, ctx, extra = {}) {
  return {
    status,
    bodyText: JSON.stringify(body),
    requestId: extra.requestId ?? ctx.requestId,
    replay: false,
    headers: extra.headers ?? {},
    code: extra.code ?? null,
  }
}

function replayOf(record) {
  return { ...record.slot.reply, replay: true }
}

function stepError(code, message) {
  return { error: { code, message } }
}

function expiryOf(session) {
  return new Date(session.expiresAtMs).toISOString()
}

function send(res, status, bodyText, headers) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(bodyText),
    'cache-control': 'no-store',
    ...headers,
  })
  res.end(bodyText)
}

export function createMockEdge() {
  let state
  function reset() {
    state = {
      idempotency: new Map(), // scope -> { fingerprint, kind, slot, ... }
      slots: new Map(), // requestId -> { reply }: GET /v1/requests/:id reads the CURRENT reply
      jobs: new Map(),
      sessions: new Map(),
      balances: new Map(),
      rateLimitedScopes: new Set(),
      upstreamFailedValues: new Set(),
      windows: new Map(),
      log: [],
    }
  }
  reset()

  function balanceOf(keyRef) {
    return state.balances.get(keyRef) ?? START_BALANCE_MINOR
  }
  function charge(keyRef) {
    state.balances.set(keyRef, balanceOf(keyRef) - PRICE_MINOR)
  }

  function fail(ctx, code, message, extra = {}) {
    const [status, retryable] = ERRORS[code]
    const error = { code, message, retryable }
    if (extra.fields !== undefined) error.fields = extra.fields
    if (extra.details !== undefined) error.details = extra.details
    return reply(
      status,
      { success: false, error, requestId: ctx.requestId, latencyMs: ctx.latency() },
      ctx,
      { code, ...(extra.headers === undefined ? {} : { headers: extra.headers }) },
    )
  }

  function meta(operation, options, billing) {
    return {
      productSlug: operation.slug,
      environment: 'sandbox',
      apiVersion: API_VERSION,
      idempotentReplay: false,
      billing,
      ...(typeof options?.reference === 'string' ? { reference: options.reference } : {}),
    }
  }

  function billingFor(billable) {
    return billable
      ? { chargedMinor: String(PRICE_MINOR), currency: CURRENCY, priceVersion: 1, billable: true }
      : { chargedMinor: '0', currency: CURRENCY, priceVersion: 1, billable: false }
  }

  function success(ctx, operation, options, data, billable, requestId = ctx.requestId) {
    return reply(
      200,
      {
        success: true,
        data,
        requestId,
        latencyMs: ctx.latency(),
        meta: meta(operation, options, billingFor(billable)),
      },
      ctx,
      { requestId },
    )
  }

  function read(ctx, data) {
    return reply(
      200,
      { success: true, data, requestId: ctx.requestId, latencyMs: ctx.latency() },
      ctx,
    )
  }

  // ------------------------------------------------------------------------------------------------------------
  // The options every POST may carry
  // ------------------------------------------------------------------------------------------------------------

  /** `options` problems as a `fields` map; empty when fine. */
  function optionsFields(options) {
    const fields = {}
    if (options === undefined) return fields
    if (!isObject(options)) return { options: 'Expected object' }
    for (const name of Object.keys(options)) {
      if (name !== 'reference' && name !== 'consent') fields[`options.${name}`] = 'Unrecognized key'
    }
    const { reference, consent } = options
    if (reference !== undefined) {
      if (typeof reference !== 'string') fields['options.reference'] = 'Expected string'
      else if (reference.length > REFERENCE_MAX_LENGTH) {
        fields['options.reference'] = `Must be at most ${REFERENCE_MAX_LENGTH} characters`
      }
    }
    if (consent !== undefined) {
      if (!isObject(consent)) fields['options.consent'] = 'Expected object'
      else {
        if (typeof consent.obtained !== 'boolean') fields['options.consent.obtained'] = 'Required'
        if (consent.purpose !== undefined && typeof consent.purpose !== 'string') {
          fields['options.consent.purpose'] = 'Expected string'
        }
      }
    }
    return fields
  }

  function consentGiven(options) {
    const consent = options?.consent
    return (
      isObject(consent) &&
      consent.obtained === true &&
      typeof consent.purpose === 'string' &&
      consent.purpose.trim().length >= 1 &&
      consent.purpose.length <= CONSENT_PURPOSE_MAX_LENGTH
    )
  }

  /** The common front of every POST once its options are known: the consent gate, then the key header. */
  function gate(ctx, operation, options) {
    const bad = optionsFields(options)
    if (Object.keys(bad).length > 0) {
      return fail(ctx, 'VALIDATION_FAILED', 'The request options are not valid.', { fields: bad })
    }
    if (operation.consentRequired && !consentGiven(options)) {
      return fail(
        ctx,
        'CONSENT_REQUIRED',
        'This API needs the person’s consent: send options.consent with obtained: true and a purpose.',
      )
    }
    ctx.consentPurpose = consentGiven(options) ? options.consent.purpose : null
    return null
  }

  function keyGate(ctx, headers) {
    const key = headers['idempotency-key']
    if (key === undefined || String(key).trim() === '') {
      return {
        failure: fail(ctx, 'IDEMPOTENCY_KEY_REQUIRED', 'The Idempotency-Key header is required.'),
      }
    }
    if (!IDEMPOTENCY_KEY_PATTERN.test(String(key))) {
      return {
        failure: fail(
          ctx,
          'IDEMPOTENCY_KEY_INVALID',
          'Idempotency-Key must be 8 to 255 characters from letters, digits and . _ : -',
        ),
      }
    }
    return { key: String(key) }
  }

  // ------------------------------------------------------------------------------------------------------------
  // The idempotency record
  // ------------------------------------------------------------------------------------------------------------

  /** What a key already holding a record answers. Returns a reply. */
  function answerFromRecord(ctx, record, fingerprint) {
    if (record.fingerprint !== fingerprint) {
      return fail(
        ctx,
        'IDEMPOTENCY_KEY_REUSED',
        'This Idempotency-Key was already used for a different request.',
      )
    }
    if (record.kind === 'uncertain' && !record.reconciled) {
      if (!record.settlementShown) {
        record.settlementShown = true
        return fail(
          ctx,
          'SETTLEMENT_PENDING',
          'The earlier attempt under this key is parked while its outcome is reconciled.',
        )
      }
      // Reconciliation finished: the stored answer becomes the success the vendor produced.
      record.reconciled = true
      record.slot.reply = record.pendingSuccess
      charge(record.keyRef)
    }
    return replayOf(record)
  }

  function claim(ctx, scope, fingerprint, firstReply, extra = {}) {
    const slot = { reply: firstReply }
    state.idempotency.set(scope, {
      fingerprint,
      kind: 'plain',
      slot,
      keyRef: ctx.keyRef,
      ...extra,
    })
    state.slots.set(firstReply.requestId, slot)
    return slot
  }

  // ------------------------------------------------------------------------------------------------------------
  // JSON POST: lookups and DigiLocker steps
  // ------------------------------------------------------------------------------------------------------------

  function digilockerStep(ctx, operation, input) {
    const stamp = () => new Date(Date.now() + SESSION_TTL_MS)

    if (operation.id === 'identity.digilockerStart') {
      const sessionId = `dls_${ulid()}`
      const session = {
        kind: 'otp',
        keyRef: ctx.keyRef,
        verified: false,
        expiresAtMs: stamp().getTime(),
      }
      state.sessions.set(sessionId, session)
      return {
        data: {
          sessionId,
          otpRequired: true,
          maskedMobile: `XXXXXX${String(input.mobile).slice(-4)}`,
          expiresAt: expiryOf(session),
        },
      }
    }
    if (operation.id === 'identity.digilockerConsent') {
      const sessionId = `dls_${ulid()}`
      const session = {
        kind: 'consent',
        keyRef: ctx.keyRef,
        polls: 0,
        expiresAtMs: stamp().getTime(),
      }
      state.sessions.set(sessionId, session)
      return {
        data: {
          sessionId,
          consentUrl: `https://digilocker.mock.localhost/consent/${sessionId}`,
          expiresAt: expiryOf(session),
        },
      }
    }

    const session = state.sessions.get(input.sessionId)
    if (session === undefined || session.keyRef !== ctx.keyRef) {
      return stepError('DIGILOCKER_SESSION_NOT_FOUND', 'No such DigiLocker session.')
    }
    if (Date.now() > session.expiresAtMs) {
      return stepError('DIGILOCKER_SESSION_EXPIRED', 'The DigiLocker session has ended.')
    }
    const source = { fetchedAt: new Date().toISOString() }
    switch (operation.id) {
      case 'identity.digilockerVerifyOtp':
        if (session.kind !== 'otp') {
          return stepError('DIGILOCKER_STEP_INVALID', 'This session does not take a code.')
        }
        if (input.otp === '000000' || !/^\d{6}$/.test(String(input.otp))) {
          return stepError('DIGILOCKER_OTP_INVALID', 'The code was not accepted.')
        }
        session.verified = true
        return {
          data: { sessionId: input.sessionId, verified: true, expiresAt: expiryOf(session) },
        }
      case 'identity.digilockerAadhaar':
        if (session.kind !== 'otp' || !session.verified) {
          return stepError('DIGILOCKER_STEP_INVALID', 'This step is not allowed yet.')
        }
        return {
          data: {
            found: true,
            aadhaar: {
              maskedNumber: 'XXXXXXXX1234',
              name: 'TEST NAME',
              dateOfBirth: '1990-01-01',
              gender: 'MALE',
              careOf: 'TEST RELATIVE',
              address: { house: '1', street: 'TEST ROAD', state: 'TEST STATE', pincode: '110001' },
              photo: null,
            },
            source,
          },
        }
      case 'identity.digilockerPan':
      case 'identity.digilockerDrivingLicence': {
        const isPan = operation.id === 'identity.digilockerPan'
        if (session.kind === 'otp' && !(isPan && session.verified)) {
          return stepError('DIGILOCKER_STEP_INVALID', 'This step is not allowed yet.')
        }
        if (session.kind === 'consent') {
          session.polls += 1
          if (session.polls <= CONSENT_PENDING_POLLS) {
            return stepError(
              'DIGILOCKER_CONSENT_PENDING',
              'The person has not agreed on DigiLocker yet.',
            )
          }
        }
        return isPan
          ? {
              data: {
                found: true,
                pan: {
                  maskedNumber: maskedPan(input.panNumber),
                  name: 'TEST NAME',
                  dateOfBirth: '1990-01-01',
                  status: 'VALID',
                },
                source,
              },
            }
          : {
              data: {
                found: true,
                drivingLicence: {
                  holder: {
                    name: 'TEST HOLDER',
                    dateOfBirth: '1990-01-01',
                    address: '1 TEST ROAD',
                  },
                  licence: { status: 'ACTIVE' },
                  classes: [],
                },
                source,
              },
            }
      }
      default:
        return stepError('DIGILOCKER_STEP_INVALID', 'Unknown step.')
    }
  }

  async function handleJson(ctx, req, operation, body) {
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) {
      return fail(ctx, 'UNSUPPORTED_MEDIA_TYPE', 'Send application/json.')
    }
    if (body.tooLarge) return fail(ctx, 'REQUEST_TOO_LARGE', 'The request body is too large.')
    let parsed
    try {
      parsed = JSON.parse(body.buffer.toString('utf8'))
    } catch {
      return fail(ctx, 'REQUEST_MALFORMED', 'The body is not valid JSON.')
    }
    if (!isObject(parsed)) return fail(ctx, 'REQUEST_MALFORMED', 'The body must be a JSON object.')

    const fields = {}
    for (const name of Object.keys(parsed)) {
      if (name !== 'input' && name !== 'options') fields[name] = 'Unrecognized key'
    }
    if (Object.keys(fields).length > 0) {
      return fail(ctx, 'VALIDATION_FAILED', 'The request is not valid.', { fields })
    }

    const gated = gate(ctx, operation, parsed.options)
    if (gated !== null) return gated

    const input = parsed.input === undefined ? {} : parsed.input
    if (!isObject(input)) {
      return fail(ctx, 'VALIDATION_FAILED', 'The request is not valid.', {
        fields: { input: 'Expected object' },
      })
    }
    validate(operation.inputSchema, input, 'input', fields)
    const names = EXACTLY_ONE_OF[operation.id]
    if (names !== undefined && names.filter((name) => input[name] !== undefined).length !== 1) {
      fields.input = `Provide exactly one of ${names.join(', ')}`
    }
    if (Object.keys(fields).length > 0) {
      return fail(ctx, 'VALIDATION_FAILED', 'The request is not valid.', { fields })
    }

    const keyed = keyGate(ctx, req.headers)
    if (keyed.failure !== undefined) return keyed.failure
    ctx.idempotencyKey = keyed.key

    const scope = `${ctx.keyRef}|${operation.path}|${keyed.key}`
    const fingerprint = sha256(operation.path, canonical(input))
    const existing = state.idempotency.get(scope)
    if (existing !== undefined) return answerFromRecord(ctx, existing, fingerprint)

    const trigger = operation.mode === 'sync' ? triggerIn(input) : null

    if (trigger?.kind === 'RATE' && !state.rateLimitedScopes.has(scope)) {
      state.rateLimitedScopes.add(scope)
      return fail(ctx, 'RATE_LIMITED', 'Too many requests. Try again in a second.', {
        headers: { 'retry-after': '1' },
        details: { retryAfterSeconds: 1 },
      })
    }

    if (trigger?.kind === 'UPSTREAM' && !state.upstreamFailedValues.has(trigger.value)) {
      state.upstreamFailedValues.add(trigger.value)
      const failed = fail(ctx, 'NO_PROVIDER_AVAILABLE', 'No provider could take this request.')
      claim(ctx, scope, fingerprint, failed)
      return failed
    }

    if (trigger?.kind === 'UNCERTAIN') {
      const failed = fail(
        ctx,
        'OUTCOME_UNCERTAIN',
        'The outcome of this request is uncertain; it may have been processed.',
      )
      // The success the reconciliation will find, under THIS request's id.
      const pendingSuccess = success(ctx, operation, parsed.options, lookupData(input, true), true)
      claim(ctx, scope, fingerprint, failed, {
        kind: 'uncertain',
        settlementShown: false,
        reconciled: false,
        pendingSuccess,
      })
      return failed
    }

    if (operation.mode === 'digilocker') {
      const step = digilockerStep(ctx, operation, input)
      const answered =
        step.error === undefined
          ? success(ctx, operation, parsed.options, step.data, true)
          : fail(ctx, step.error.code, step.error.message)
      if (step.error === undefined) charge(ctx.keyRef)
      claim(ctx, scope, fingerprint, answered)
      return answered
    }

    const found = trigger?.kind !== 'NOTFOUND'
    const answered = success(ctx, operation, parsed.options, lookupData(input, found), found)
    if (found) charge(ctx.keyRef)
    claim(ctx, scope, fingerprint, answered)
    return answered
  }

  // ------------------------------------------------------------------------------------------------------------
  // Documents and jobs
  // ------------------------------------------------------------------------------------------------------------

  async function handleDocument(ctx, req, operation, body) {
    const contentType = String(req.headers['content-type'] ?? '')
    if (!/^multipart\/form-data\b/i.test(contentType)) {
      return fail(ctx, 'UNSUPPORTED_MEDIA_TYPE', 'Documents are uploaded as multipart/form-data.')
    }
    if (body.tooLarge) return fail(ctx, 'OCR_FILE_TOO_LARGE', 'The document is over 10 MiB.')
    let form
    try {
      form = await new Response(body.buffer, {
        headers: { 'content-type': contentType },
      }).formData()
    } catch {
      return fail(ctx, 'REQUEST_MALFORMED', 'The multipart body could not be read.')
    }
    const file = form.get('file')
    if (file === null || typeof file === 'string') {
      return fail(ctx, 'VALIDATION_FAILED', 'The request is not valid.', {
        fields: { file: 'Required' },
      })
    }
    let options
    const payload = form.get('payload')
    if (typeof payload === 'string' && payload !== '') {
      try {
        const parsed = JSON.parse(payload)
        if (!isObject(parsed)) throw new Error('payload')
        options = parsed.options
      } catch {
        return fail(ctx, 'REQUEST_MALFORMED', 'The payload part is not a JSON object.')
      }
    }
    const gated = gate(ctx, operation, options)
    if (gated !== null) return gated

    const bytes = Buffer.from(await file.arrayBuffer())
    if (bytes.length === 0) return fail(ctx, 'OCR_INPUT_CORRUPT', 'The document is empty.')
    if (bytes.length > MAX_DOCUMENT_BYTES) {
      return fail(ctx, 'OCR_FILE_TOO_LARGE', 'The document is over 10 MiB.')
    }
    if (detectMagic(bytes) === null) {
      return fail(ctx, 'OCR_UNSUPPORTED_MEDIA_TYPE', 'Send a PDF, JPEG or PNG.')
    }

    const keyed = keyGate(ctx, req.headers)
    if (keyed.failure !== undefined) return keyed.failure
    ctx.idempotencyKey = keyed.key

    const scope = `${ctx.keyRef}|${operation.path}|${keyed.key}`
    const fingerprint = sha256(operation.path, canonical({}), sha256(bytes))
    const existing = state.idempotency.get(scope)
    if (existing !== undefined) return answerFromRecord(ctx, existing, fingerprint)

    const jobId = ulid()
    const accepted = reply(
      202,
      {
        success: true,
        data: {
          jobId,
          status: 'queued',
        },
        requestId: ctx.requestId,
        latencyMs: ctx.latency(),
        meta: meta(operation, options, {
          chargedMinor: '0',
          currency: CURRENCY,
          priceVersion: 1,
          billable: true,
          pending: true,
        }),
      },
      ctx,
    )
    const slot = claim(ctx, scope, fingerprint, accepted, { kind: 'document' })
    state.jobs.set(jobId, {
      jobId,
      operation,
      options,
      keyRef: ctx.keyRef,
      requestId: ctx.requestId,
      slot,
      polls: 0,
      status: 'queued',
      queuedAt: new Date().toISOString(),
      finishedAt: null,
      envelope: null,
    })
    return accepted
  }

  function pollJob(ctx, jobId) {
    const job = state.jobs.get(jobId)
    if (job === undefined || job.keyRef !== ctx.keyRef) {
      return fail(ctx, 'OCR_JOB_NOT_FOUND', 'No such job.')
    }
    job.polls += 1
    if (job.status !== 'completed') {
      if (job.polls === 1) job.status = 'processing'
      else {
        job.status = 'completed'
        job.finishedAt = new Date().toISOString()
        job.envelope = {
          success: true,
          data: documentData(job.operation, job.jobId),
          requestId: job.requestId,
          latencyMs: 150,
          meta: meta(job.operation, job.options, billingFor(true)),
        }
        charge(job.keyRef)
        // The upload's key now replays the FINAL answer, a 200, under the upload's request id.
        job.slot.reply = {
          status: 200,
          bodyText: JSON.stringify(job.envelope),
          requestId: job.requestId,
          replay: false,
          headers: {},
          code: null,
        }
      }
    }
    if (job.envelope !== null) return reply(200, job.envelope, ctx, { requestId: ctx.requestId })
    return read(ctx, {
      jobId: job.jobId,
      status: job.status,
      documentType: null,
      confidence: null,
      fields: {},
      fieldsToReview: [],
    })
  }

  // ------------------------------------------------------------------------------------------------------------
  // Routing
  // ------------------------------------------------------------------------------------------------------------

  async function route(ctx, req, pathname, body) {
    if (req.headers.origin !== undefined) {
      return fail(ctx, 'AUTH_KEY_INVALID', 'An API key sent from a browser is refused.')
    }
    const rawKey = req.headers['x-api-key']
    if (rawKey === undefined || String(rawKey).trim() === '') {
      return fail(ctx, 'AUTH_KEY_MISSING', 'Send your API key in the X-Api-Key header.')
    }
    const key = String(rawKey).trim()
    if (!KEY_PATTERN.test(key)) {
      return fail(ctx, 'AUTH_KEY_INVALID', 'The API key is not valid.')
    }
    ctx.keyRef = key.slice('fs_test_'.length, 'fs_test_'.length + 18)

    const version = req.headers['finsour-version']
    if (version !== undefined && version !== API_VERSION) {
      return fail(ctx, 'API_VERSION_UNSUPPORTED', `Only API version ${API_VERSION} is served.`)
    }

    if (req.method === 'GET') {
      if (pathname === '/v1/products') {
        return read(ctx, {
          environment: 'sandbox',
          products: operations.map((operation) => ({
            slug: operation.slug,
            status: 'ACTIVE',
            executionKind: executionKindOf(operation),
            billable: true,
            unitPriceMinor: String(PRICE_MINOR),
            currency: CURRENCY,
          })),
        })
      }
      if (pathname === '/v1/account/balance') {
        return read(ctx, {
          environment: 'sandbox',
          currency: CURRENCY,
          availableMinor: String(balanceOf(ctx.keyRef)),
          reservedMinor: '0',
        })
      }
      const job = /^\/v1\/jobs\/([^/]+)$/.exec(pathname)
      if (job !== null) return pollJob(ctx, decodeURIComponent(job[1]))
      const stored = /^\/v1\/requests\/([^/]+)$/.exec(pathname)
      if (stored !== null) {
        const slot = state.slots.get(decodeURIComponent(stored[1]))
        if (slot === undefined) return fail(ctx, 'NOT_FOUND', 'No such request.')
        // The stored envelope at its stored status, under its own request id.
        return { ...slot.reply, replay: false, headers: {} }
      }
      return fail(ctx, 'NOT_FOUND', 'No such route.')
    }

    if (req.method === 'POST') {
      const operation = operationByPath.get(pathname)
      if (operation === undefined) {
        return pathname.startsWith('/v1/')
          ? fail(ctx, 'PRODUCT_NOT_FOUND', 'No such product.')
          : fail(ctx, 'NOT_FOUND', 'No such route.')
      }
      if (operation.mode === 'async-composite') {
        return fail(ctx, 'PRODUCT_NOT_FOUND', 'The mock does not serve composites.')
      }
      return operation.mode === 'async-document'
        ? handleDocument(ctx, req, operation, body)
        : handleJson(ctx, req, operation, body)
    }
    return fail(ctx, 'NOT_FOUND', 'No such route.')
  }

  // ------------------------------------------------------------------------------------------------------------
  // The HTTP edge
  // ------------------------------------------------------------------------------------------------------------

  function rateHeaders(keyRef) {
    const now = Date.now()
    let window = state.windows.get(keyRef)
    if (window === undefined || now - window.startedAt >= RATE_WINDOW_MS) {
      window = { startedAt: now, count: 0 }
      state.windows.set(keyRef, window)
    }
    window.count += 1
    return {
      'x-ratelimit-limit': String(RATE_LIMIT),
      'x-ratelimit-remaining': String(Math.max(0, RATE_LIMIT - window.count)),
      'x-ratelimit-reset': String(
        Math.max(1, Math.ceil((window.startedAt + RATE_WINDOW_MS - now) / 1000)),
      ),
    }
  }

  async function readBody(req) {
    const chunks = []
    let size = 0
    let tooLarge = false
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_BODY_BYTES) tooLarge = true
      else chunks.push(chunk)
    }
    return { buffer: Buffer.concat(chunks), tooLarge }
  }

  async function handle(req, res) {
    const startedAt = performance.now()
    const url = new URL(req.url ?? '/', 'http://mock.localhost')
    const pathname = url.pathname

    if (pathname === '/health' || pathname === '/ready') {
      return send(res, 200, JSON.stringify({ status: 'ok', mock: true }), {})
    }
    if (pathname === '/__mock/log' && req.method === 'GET') {
      return send(res, 200, JSON.stringify({ requests: state.log }), {})
    }
    if (pathname === '/__mock/reset' && req.method === 'POST') {
      reset()
      return send(res, 200, JSON.stringify({ ok: true }), {})
    }

    const ctx = {
      requestId: randomUUID(),
      keyRef: null,
      idempotencyKey: null,
      consentPurpose: null,
      latency: () => Math.max(1, Math.round(performance.now() - startedAt)),
    }
    const body = await readBody(req)
    let answer
    try {
      answer = await route(ctx, req, pathname, body)
    } catch (error) {
      process.stderr.write(
        `mock-edge: unexpected ${error instanceof Error ? error.name : 'error'}\n`,
      )
      answer = fail(ctx, 'INTERNAL_ERROR', 'The mock failed unexpectedly.')
    }

    const clientRequestId = req.headers['x-request-id']
    send(res, answer.status, answer.bodyText, {
      'x-request-id': answer.requestId,
      ...(typeof clientRequestId === 'string' && CLIENT_REQUEST_ID_PATTERN.test(clientRequestId)
        ? { 'x-client-request-id': clientRequestId }
        : {}),
      'x-finsour-environment': 'sandbox',
      'x-finsour-api-version': API_VERSION,
      ...rateHeaders(ctx.keyRef ?? 'anonymous'),
      ...(req.method === 'POST' ? { 'x-idempotent-replay': answer.replay ? 'true' : 'false' } : {}),
      ...answer.headers,
    })

    if (pathname.startsWith('/v1/')) {
      state.log.push({
        n: state.log.length + 1,
        method: req.method,
        path: pathname,
        status: answer.status,
        code: answer.code,
        idempotencyKey: ctx.idempotencyKey,
        replay: answer.replay,
        requestId: answer.requestId,
        consentPurpose: ctx.consentPurpose,
      })
    }
    return undefined
  }

  return { handle, reset }
}

// ---------------------------------------------------------------------------------------------------------------
// Listening: loopback only, on both address families, so `localhost` works whichever one a client tries first.
// ---------------------------------------------------------------------------------------------------------------

export async function startMockEdge({ port = 18081 } = {}) {
  const edge = createMockEdge()
  const servers = []
  for (const host of ['127.0.0.1', '::1']) {
    const server = createServer((req, res) => {
      edge.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500)
        res.end()
      })
    })
    // A client reusing a connection must not find it closed under it.
    server.keepAliveTimeout = 65_000
    try {
      // oxlint-disable-next-line no-await-in-loop
      await new Promise((resolveListen, rejectListen) => {
        server.once('error', rejectListen)
        server.listen({ port, host }, resolveListen)
      })
      servers.push(server)
    } catch (error) {
      // IPv4 loopback is required; IPv6 loopback is a convenience some machines do not have.
      if (host === '127.0.0.1') throw error
    }
  }
  return {
    port,
    reset: edge.reset,
    close: () =>
      Promise.all(
        servers.map(
          (server) =>
            new Promise((resolveClose) => {
              server.closeAllConnections()
              server.close(() => resolveClose())
            }),
        ),
      ),
  }
}

function portFromArgs(argv) {
  const index = argv.indexOf('--port')
  if (index === -1) return 18081
  const port = Number(argv[index + 1])
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    process.stderr.write('--port needs a number from 1 to 65535\n')
    process.exit(2)
  }
  return port
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (isMain) {
  const port = portFromArgs(process.argv.slice(2))
  startMockEdge({ port })
    .then((mock) => {
      process.stdout.write(
        `mock-edge: a contract-level fake of api-edge (NOT the platform), listening on http://localhost:${port}\n`,
      )
      const stop = () => {
        mock.close().finally(() => process.exit(0))
      }
      process.once('SIGINT', stop)
      process.once('SIGTERM', stop)
    })
    .catch((error) => {
      process.stderr.write(
        `mock-edge: could not listen on port ${port} (${error.code ?? 'error'})\n`,
      )
      process.exit(1)
    })
}
