// Every error the SDK throws, as one class per `ErrorClassName` in `src/contract.ts`, all extending `FinsourError`.
//
// WHY ONE CLASS PER GROUP AND NOT ONE PER CODE: there are 58 server codes and 14 client ones, and a caller who wants
// to react to "the balance is too low" wants `instanceof InsufficientBalanceError`, not a switch over strings. Anything
// finer than the group is `error.code`, which is also what the SDK's own retry rules read. Nothing here branches on the
// HTTP status: `status` is carried for a person reading a log, and `found: false` is a `200`, never an error.
//
// WHICH CLASS A CODE BECOMES is `ERROR_CLASS_BY_CODE`, frozen in the contract. An unknown code (a newer platform than
// this SDK) still arrives, as a plain `FinsourError` carrying the string, so a new code never turns into a crash.
//
// WHAT AN ERROR NEVER HOLDS: the caller's `input`, the response `data` and the API key. `toJSON()` lists the fields by
// name for the same reason, so `JSON.stringify(error)` and a logger that serialises errors cannot leak a request.
// `cause` is kept on the object (for `error.cause` in a debugger) but is not serialised.
//
// REJECTED: setting `name` from `new.target.name`. A minifier renames classes, and `name` is what a log line prints.
// Each subclass writes its own string, which costs sixteen three-line constructors and cannot drift.

import {
  ERROR_CLASS_BY_CODE,
  type ClientErrorCode,
  type ErrorClassName,
  type ErrorCode,
  type ErrorContext,
} from '../contract'

/** What `JSON.stringify(error)` yields: the identifying fields only. */
export interface FinsourErrorJson {
  readonly name: string
  readonly code: ErrorCode
  readonly message: string
  readonly status: number | null
  readonly requestId: string | null
  readonly clientRequestId: string | null
  readonly retryable: boolean
  readonly fields?: Readonly<Record<string, string>>
  readonly details?: Readonly<Record<string, unknown>>
  readonly idempotencyKey: string | null
  readonly operationId: string | null
  readonly retryAfterSeconds: number | null
}

export class FinsourError extends Error {
  readonly code: ErrorCode
  /** The HTTP status; `null` for an error the SDK raised itself. Branch on `code`, not on this. */
  readonly status: number | null
  /** The platform's id for the request. `null` when the platform never answered. */
  readonly requestId: string | null
  /** The id the SDK sent as `X-Request-Id`. Kept on every error so a log line can always be matched. */
  readonly clientRequestId: string | null
  /** The wire's `retryable` flag, written for a person reading the error. The SDK's own rules are `retry-policy.ts`. */
  readonly retryable: boolean
  /** `VALIDATION_FAILED`'s map of dotted path to message. */
  readonly fields?: Readonly<Record<string, string>>
  readonly details?: Readonly<Record<string, unknown>>
  /** The key the failed call used (`null` for a GET). Reuse it, and only it, to ask the platform about that call. */
  readonly idempotencyKey: string | null
  readonly operationId: string | null
  /** From `Retry-After` or `details.retryAfterSeconds`; `null` when the platform named no wait. */
  readonly retryAfterSeconds: number | null

  constructor(code: ErrorCode, message: string, ctx: ErrorContext = {}) {
    super(message, ctx.cause === undefined ? undefined : { cause: ctx.cause })
    this.name = 'FinsourError'
    this.code = code
    this.status = ctx.status ?? null
    this.requestId = ctx.requestId ?? null
    this.clientRequestId = ctx.clientRequestId ?? null
    this.retryable = ctx.retryable ?? false
    if (ctx.fields !== undefined) this.fields = ctx.fields
    if (ctx.details !== undefined) this.details = ctx.details
    this.idempotencyKey = ctx.idempotencyKey ?? null
    this.operationId = ctx.operationId ?? null
    this.retryAfterSeconds = ctx.retryAfterSeconds ?? null
  }

  toJSON(): FinsourErrorJson {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      status: this.status,
      requestId: this.requestId,
      clientRequestId: this.clientRequestId,
      retryable: this.retryable,
      ...(this.fields === undefined ? {} : { fields: this.fields }),
      ...(this.details === undefined ? {} : { details: this.details }),
      idempotencyKey: this.idempotencyKey,
      operationId: this.operationId,
      retryAfterSeconds: this.retryAfterSeconds,
    }
  }
}

/** A string `details` entry, or `null`. The platform sends money as decimal strings; they are never parsed here. */
function detailString(
  details: Readonly<Record<string, unknown>> | undefined,
  key: string,
): string | null {
  const value = details?.[key]
  return typeof value === 'string' ? value : null
}

/** The key is missing, malformed, revoked, expired, or a playground grant is invalid. */
export class AuthenticationError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'AuthenticationError'
  }
}

/** The key is valid but may not do this: scope, IP allow-list, suspended organisation, retired or unentitled product. */
export class PermissionError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'PermissionError'
  }
}

export class NotFoundError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'NotFoundError'
  }
}

/** The request was refused as malformed, including the checks the SDK makes itself before sending (`INVALID_INPUT`). */
export class InvalidRequestError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'InvalidRequestError'
  }
}

export class ApiVersionError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'ApiVersionError'
  }
}

/** `402 INSUFFICIENT_BALANCE`. The three amounts are decimal strings in paise: never convert them to floats. */
export class InsufficientBalanceError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'InsufficientBalanceError'
  }

  get requiredMinor(): string | null {
    return detailString(this.details, 'requiredMinor')
  }

  get availableMinor(): string | null {
    return detailString(this.details, 'availableMinor')
  }

  get currency(): string | null {
    return detailString(this.details, 'currency')
  }
}

export class ConflictError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'ConflictError'
  }
}

/**
 * The call may have been carried out and the money is held (`OUTCOME_UNCERTAIN`, or `SETTLEMENT_PENDING` while it is
 * parked). This is the one error where doing the obvious thing, calling again, can charge a customer twice, so the
 * message says what to do in plain words and names the key. The SDK never retries it by itself
 * (`retry-policy.ts`); the guidance is appended here, in the one class that is raised for it, so no caller can build
 * the error without it.
 */
export class OutcomeUncertainError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, uncertainMessage(message, ctx?.idempotencyKey ?? null), ctx)
    this.name = 'OutcomeUncertainError'
  }
}

function uncertainMessage(message: string, idempotencyKey: string | null): string {
  const lead = message.trim()
  const sentence = lead === '' || /[.!?]$/.test(lead) ? lead : `${lead}.`
  const key =
    idempotencyKey === null ? 'idempotency key as this call' : `idempotency key ${idempotencyKey}`
  return (
    `${sentence} The call may have been carried out and the money is held. Retry later with the SAME ${key}; ` +
    'a new key may charge twice.'
  ).trim()
}

/** Any limit that clears with time or a top-up: rate, concurrency, quota, a saturated queue, an exhausted grant. */
export class RateLimitError extends FinsourError {
  // `retryAfterSeconds` is inherited: the seconds the platform asked for, or null.
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'RateLimitError'
  }
}

export class UpstreamError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'UpstreamError'
  }
}

export class ServerError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'ServerError'
  }
}

/** A document the platform could not read (`OCR_*`), or a job that expired or was cancelled. */
export class DocumentError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'DocumentError'
  }
}

export class DigilockerError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'DigilockerError'
  }
}

/** No usable answer: DNS, a reset connection, a timeout, an unreadable body, or the caller's own abort. */
export class ConnectionError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'ConnectionError'
  }
}

export class WaitTimeoutError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'WaitTimeoutError'
  }
}

export class WebhookSignatureError extends FinsourError {
  constructor(code: ErrorCode, message: string, ctx?: ErrorContext) {
    super(code, message, ctx)
    this.name = 'WebhookSignatureError'
  }
}

type ErrorClassConstructor = new (
  code: ErrorCode,
  message: string,
  ctx?: ErrorContext,
) => FinsourError

// A `Record` over the whole union, so adding a class name to the contract without a class here fails to compile.
const ERROR_CLASSES: Readonly<Record<ErrorClassName, ErrorClassConstructor>> = {
  AuthenticationError,
  PermissionError,
  NotFoundError,
  InvalidRequestError,
  ApiVersionError,
  InsufficientBalanceError,
  ConflictError,
  OutcomeUncertainError,
  RateLimitError,
  UpstreamError,
  ServerError,
  DocumentError,
  DigilockerError,
  ConnectionError,
  WaitTimeoutError,
  WebhookSignatureError,
}

function build(code: ErrorCode, message: string, ctx: ErrorContext): FinsourError {
  // `hasOwn`, not a bare index: a code of "constructor" or "toString" would otherwise resolve to Object's own methods.
  const className: ErrorClassName | undefined = Object.prototype.hasOwnProperty.call(
    ERROR_CLASS_BY_CODE,
    code,
  )
    ? (ERROR_CLASS_BY_CODE as Readonly<Record<string, ErrorClassName>>)[code]
    : undefined
  const ErrorClass: ErrorClassConstructor =
    className === undefined ? FinsourError : ERROR_CLASSES[className]
  return new ErrorClass(code, message, ctx)
}

/** Client codes whose failure may clear on a repeat: the request got no usable answer. */
const RETRYABLE_CLIENT_CODES: ReadonlySet<string> = new Set([
  'CONNECTION_FAILED',
  'CLIENT_TIMEOUT',
  'RESPONSE_UNREADABLE',
])

/** An error the SDK raises itself. `status` is `null` and `retryable` is fixed by the code, whatever `ctx` says. */
export function clientError(
  code: ClientErrorCode,
  message: string,
  ctx?: ErrorContext,
): FinsourError {
  return build(code, message, { ...ctx, status: null, retryable: RETRYABLE_CLIENT_CODES.has(code) })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Keeps the string entries of a `fields` map and drops anything else the wire might carry. */
function stringFields(value: unknown): Readonly<Record<string, string>> | undefined {
  if (!isRecord(value)) return undefined
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  )
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}

function finiteSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * Turns the platform's failure envelope `{ success: false, error: { code, message, retryable, fields?, details? },
 * requestId, latencyMs }` into the right class. `body` is whatever the caller parsed, so nothing is trusted: a body
 * without a usable `error.code` becomes `RESPONSE_UNREADABLE` (the status is kept), never a thrown TypeError.
 */
export function errorFromResponse(status: number, body: unknown, ctx: ErrorContext): FinsourError {
  const envelope: Record<string, unknown> = isRecord(body) ? body : {}
  const wire = isRecord(envelope.error) ? envelope.error : null
  const bodyRequestId =
    typeof envelope.requestId === 'string' && envelope.requestId !== '' ? envelope.requestId : null
  const requestId = bodyRequestId ?? ctx.requestId ?? null

  const code = wire !== null && typeof wire.code === 'string' && wire.code !== '' ? wire.code : null
  if (code === null) {
    return build(
      'RESPONSE_UNREADABLE',
      `The FinSour API answered HTTP ${status} with a body that is not a failure envelope.`,
      {
        ...ctx,
        status,
        requestId,
        retryable: true,
      },
    )
  }

  const wireDetails = wire === null ? undefined : wire.details
  const details = isRecord(wireDetails) ? wireDetails : undefined
  const fields = stringFields(wire === null ? undefined : wire.fields)
  const wireMessage = wire === null ? undefined : wire.message
  const message =
    typeof wireMessage === 'string' && wireMessage !== ''
      ? wireMessage
      : `The request failed with ${code}.`
  const wireRetryable = wire === null ? undefined : wire.retryable

  return build(code, message, {
    ...ctx,
    status,
    requestId,
    retryable: typeof wireRetryable === 'boolean' ? wireRetryable : (ctx.retryable ?? false),
    retryAfterSeconds: ctx.retryAfterSeconds ?? finiteSeconds(details?.retryAfterSeconds),
    ...(fields === undefined ? {} : { fields }),
    ...(details === undefined ? {} : { details }),
  })
}

export function isFinsourError(error: unknown): error is FinsourError {
  return error instanceof FinsourError
}
