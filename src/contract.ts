// FROZEN IN PHASE A. Every type and name that crosses a lane boundary is declared here, so five lanes can write at
// once without compiling against each other. No lane edits this file; a lane that needs a change asks the
// orchestrator. Implementations live in the files named in each section's comment.
//
// Source of every shape: the pinned spec (`spec/api-edge.yaml`, `spec/api-edge.products.schemas.json`) and the
// platform's contract code it was generated from. Where the spec and the running platform disagree, the comment says
// which one this follows and why.

// ---------------------------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------------------------

/** The dated API version this SDK was generated against. Sent as `FinSour-Version` on every request. */
export const API_VERSION = '2026-11-01'

/**
 * The dated versions the spec's `FinSourVersionHeader` lists. `2026-09-01` is what the platform serves when no header
 * is sent; this SDK sends `API_VERSION` (the lean document result, which the public documentation tells customers to
 * pin) on every call. `2027-01-01` is listed too, but its document result (full identifier values under plain names)
 * is marked "not yet published" in the spec, so the SDK does not send it unless a caller asks (`apiVersion` option).
 */
export const PUBLISHED_API_VERSIONS = ['2026-09-01', '2026-11-01', '2027-01-01'] as const

/** The SDK's own version, sent in `User-Agent` as `finsour-node/<version>`. */
export const SDK_VERSION = '1.0.0'

/**
 * The public gateway: the host the documentation's examples call, for both environments (the key's prefix decides
 * the environment, not the host). It has been live since 20 October 2026. `https://gateway.staging.finsour.io` is
 * FinSour's own staging host and is not for customers. Never `api.`: that host is the console's control-api.
 */
export const DEFAULT_BASE_URL = 'https://gateway.finsour.io'

export const DEFAULT_TIMEOUT_MS = 30_000
export const DEFAULT_MAX_RETRIES = 2

/** The platform refuses a document over 10 MiB (`413 OCR_FILE_TOO_LARGE`); the SDK refuses it before uploading. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
export const DOCUMENT_MEDIA_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const

/** `packages/contracts/src/edge/idempotency-key.ts`: 8 to 255 characters of this set. */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,255}$/

/** The shape api-edge accepts for a caller's correlation id; anything else is dropped by the server. */
export const CLIENT_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

/** `options.reference`, echoed back as `meta.reference`. */
export const REFERENCE_MAX_LENGTH = 128
export const CONSENT_PURPOSE_MAX_LENGTH = 64

export const WEBHOOK_TOLERANCE_SECONDS = 300

/** Request header names the transport writes. */
export const REQUEST_HEADERS = {
  apiKey: 'X-Api-Key',
  apiVersion: 'FinSour-Version',
  idempotencyKey: 'Idempotency-Key',
  /** Staging's proxy strips this today (platform follow-up F-2); the SDK still sends it and keeps the id itself. */
  clientRequestId: 'X-Request-Id',
  userAgent: 'User-Agent',
} as const

/** Response header names the transport reads. */
export const RESPONSE_HEADERS = {
  requestId: 'x-request-id',
  clientRequestId: 'x-client-request-id',
  replay: 'x-idempotent-replay',
  environment: 'x-finsour-environment',
  apiVersion: 'x-finsour-api-version',
  rateLimitLimit: 'x-ratelimit-limit',
  rateLimitRemaining: 'x-ratelimit-remaining',
  /** Seconds until the bucket is full again. NOT an epoch. */
  rateLimitReset: 'x-ratelimit-reset',
  retryAfter: 'retry-after',
  deprecation: 'deprecation',
  sunset: 'sunset',
  link: 'link',
} as const

// ---------------------------------------------------------------------------------------------------------------
// Options and responses (implemented by B1: src/core/transport.ts)
// ---------------------------------------------------------------------------------------------------------------

/** Lowercase, as `meta.environment` spells it. Decided by the key's prefix alone: `fs_test_` or `fs_live_`. */
export type Environment = 'sandbox' | 'production'

export interface Logger {
  warn(message: string, fields?: Readonly<Record<string, string | number | boolean>>): void
  debug?(message: string, fields?: Readonly<Record<string, string | number | boolean>>): void
}

export interface FinsourOptions {
  /** Defaults to `process.env.FINSOUR_API_KEY`. Never logged. */
  readonly apiKey?: string
  /** Defaults to `process.env.FINSOUR_BASE_URL`, then `DEFAULT_BASE_URL`. */
  readonly baseUrl?: string
  /** Defaults to `API_VERSION`. */
  readonly apiVersion?: string
  readonly timeoutMs?: number
  /** Automatic retries after the first attempt. Defaults to `DEFAULT_MAX_RETRIES`; 0 turns them off. */
  readonly maxRetries?: number
  /** Defaults to `globalThis.fetch`. */
  readonly fetch?: typeof fetch
  /** Defaults to a logger that writes `warn` to `console.warn` and drops `debug`. */
  readonly logger?: Logger
  /** Appended to `User-Agent`, e.g. `finsour-mcp/0.1.0`. */
  readonly userAgentSuffix?: string
}

/**
 * The consent record. `obtained: true` is the CALLER's statement that the person agreed, and the SDK never writes it
 * on anyone's behalf: the caller must spell the literal. `at` defaults to the time of the call.
 */
export interface ConsentInput {
  readonly obtained: true
  readonly purpose: string
  readonly at?: string
}

export interface RequestOptions {
  /** Defaults to a fresh key per call, generated by the SDK and kept across that call's retries. */
  readonly idempotencyKey?: string
  /** Up to `REFERENCE_MAX_LENGTH` characters, stored with the request and echoed as `meta.reference`. */
  readonly reference?: string
  /** Required by the operations in `CONSENT_REQUIRED_OPERATIONS`. */
  readonly consent?: ConsentInput
  readonly timeoutMs?: number
  readonly maxRetries?: number
  readonly signal?: AbortSignal
  /** Defaults to a generated id. Sent as `X-Request-Id`, and always kept on the response and on errors. */
  readonly clientRequestId?: string
}

export interface BillingMeta {
  /** A decimal string in minor units (paise). Never convert it to a float. */
  readonly chargedMinor: string
  readonly currency: string
  readonly priceVersion: number
  /** Switch on this, not on `chargedMinor`. */
  readonly billable: boolean
  /** `true` with `chargedMinor: "0"` when nothing was captured yet. */
  readonly pending?: true
}

export interface ResponseMeta {
  /** `group/name`, e.g. `vehicle/rc`. */
  readonly productSlug: string
  readonly environment: Environment
  readonly apiVersion: string
  readonly idempotentReplay: boolean
  readonly billing?: BillingMeta
  readonly reference?: string
}

export interface RateLimitInfo {
  readonly limit: number
  readonly remaining: number
  readonly resetSeconds: number
}

interface ResponseCommon {
  /** The platform's id for this request. On a replay, the ORIGINAL request's id. */
  readonly requestId: string
  /** The id the SDK sent as `X-Request-Id`. */
  readonly clientRequestId: string
  readonly latencyMs: number
  readonly status: number
  readonly rateLimit: RateLimitInfo | null
}

/** A POST's answer. `meta` is always present on the platform's success envelope for a POST. */
export interface FinsourResponse<T> extends ResponseCommon {
  readonly data: T
  readonly meta: ResponseMeta
  /** From the `X-Idempotent-Replay: true` header; the body of a replay keeps the original `meta.idempotentReplay`. */
  readonly replayed: boolean
  readonly idempotencyKey: string
}

/**
 * A GET's answer. The catalogue reads (products, balance, a request) send no `meta`; a document job's poll on
 * `2026-11-01` does (it is the standard envelope), and it is kept here when present because it carries the charge.
 */
export interface FinsourReadResponse<T> extends ResponseCommon {
  readonly data: T
  readonly meta?: ResponseMeta
}

// ---------------------------------------------------------------------------------------------------------------
// The transport seam (implemented by B1: src/core/transport.ts; used by B2 and B3)
// ---------------------------------------------------------------------------------------------------------------

export type RequestBody =
  | { readonly kind: 'json'; readonly value: unknown }
  /** Built fresh by `build()` for every attempt, so a retry never re-reads a consumed stream. */
  | { readonly kind: 'multipart'; readonly build: () => FormData }

export interface PostRequest {
  /** e.g. `/v1/vehicle/rc`. */
  readonly path: string
  readonly body: RequestBody
  readonly options?: RequestOptions
}

export interface Transport {
  readonly environment: Environment
  readonly apiVersion: string
  readonly logger: Logger
  /**
   * POST with `Idempotency-Key`, retried by `src/core/retry-policy.ts`. Resolves on 200 and 202; throws a
   * `FinsourError` subclass for anything else, carrying the idempotency key that was used.
   */
  post<T>(request: PostRequest): Promise<FinsourResponse<T>>
  /**
   * GET, retried on the same rules (a GET needs no key). A stored failure replayed by `GET /v1/requests/{id}` arrives
   * at its original status and is thrown like any other error.
   */
  get<T>(
    path: string,
    options?: Pick<RequestOptions, 'timeoutMs' | 'signal' | 'maxRetries'>,
  ): Promise<FinsourReadResponse<T>>
}

/**
 * B1, `src/core/body.ts`: `buildRequestBody(input, options)` → `{ input, options? }`, the platform's request shape.
 * It copies only `reference` and `consent` into `options` (filling `consent.at` with the current time when absent),
 * never sends `webhookUrl` (the platform refuses it), and omits `input` when it is `undefined` (the document upload's
 * `payload` part carries `{ options }` alone).
 */
export type BuildRequestBody = (
  input: unknown,
  options: RequestOptions | undefined,
) => {
  input?: unknown
  options?: { reference?: string; consent?: { obtained: true; at: string; purpose: string } }
}

// ---------------------------------------------------------------------------------------------------------------
// Errors (implemented by B1: src/core/errors.ts, which exports every class named in ERROR_CLASS_BY_CODE)
// ---------------------------------------------------------------------------------------------------------------

/** The 74 codes api-edge can put on the wire (the `EdgeApiError` code enum in the spec, `EDGE_RAISED_ERROR_CODES`). */
export const SERVER_ERROR_CODES = [
  'AUTH_KEY_MISSING',
  'AUTH_KEY_INVALID',
  'AUTH_KEY_REVOKED',
  'AUTH_KEY_EXPIRED',
  'AUTH_IP_NOT_ALLOWED',
  'ORGANIZATION_SUSPENDED',
  'SCOPE_INSUFFICIENT',
  'PRODUCT_NOT_FOUND',
  'PRODUCT_RETIRED',
  'PRODUCT_NOT_AVAILABLE',
  'ENTITLEMENT_MISSING',
  'RATE_LIMITED',
  'QUOTA_EXCEEDED',
  'CONCURRENCY_LIMIT',
  'SERVICE_OVERLOADED',
  'MAINTENANCE_MODE',
  'UNSUPPORTED_MEDIA_TYPE',
  'REQUEST_TOO_LARGE',
  'VALIDATION_FAILED',
  'CONSENT_REQUIRED',
  'API_VERSION_UNSUPPORTED',
  'API_VERSION_SUNSET',
  'IDEMPOTENCY_KEY_REQUIRED',
  'IDEMPOTENCY_KEY_INVALID',
  'IDEMPOTENCY_KEY_REUSED',
  'REQUEST_IN_PROGRESS',
  'SETTLEMENT_PENDING',
  'PRICE_UNAVAILABLE',
  'INSUFFICIENT_BALANCE',
  'NO_PROVIDER_AVAILABLE',
  'UPSTREAM_REJECTED',
  'UPSTREAM_UNAVAILABLE',
  'UPSTREAM_TIMEOUT',
  'OUTCOME_UNCERTAIN',
  'SANDBOX_FIXTURE_MISSING',
  'PLAYGROUND_GRANT_INVALID',
  'PLAYGROUND_GRANT_EXHAUSTED',
  'OCR_JOB_NOT_FOUND',
  'OCR_QUEUE_SATURATED',
  'OCR_UNSUPPORTED_MEDIA_TYPE',
  'OCR_FILE_TOO_LARGE',
  'OCR_PAGE_LIMIT_EXCEEDED',
  'OCR_INPUT_CORRUPT',
  'OCR_UNREADABLE',
  'OCR_LOW_CONFIDENCE',
  'OCR_DOCUMENT_TYPE_MISMATCH',
  'OCR_TIMEOUT',
  'OCR_RESULT_EXPIRED',
  'OCR_UNAVAILABLE',
  'DIGILOCKER_SESSION_NOT_FOUND',
  'DIGILOCKER_SESSION_EXPIRED',
  'DIGILOCKER_STEP_INVALID',
  'DIGILOCKER_OTP_INVALID',
  'DIGILOCKER_DETAILS_MISMATCH',
  'DIGILOCKER_CONSENT_PENDING',
  'DIGILOCKER_CONSENT_DENIED',
  'INTERNAL_ERROR',
  'NOT_FOUND',
  'REQUEST_MALFORMED',
  'FLOW_NOT_FOUND',
  'FLOW_VERSION_NOT_FOUND',
  'FLOW_INVALID',
  'FLOW_REVISION_CONFLICT',
  'FLOW_LIMIT_REACHED',
  'FLOW_RUN_NOT_FOUND',
  'FLOW_RUN_LIMIT_REACHED',
  'FLOW_RUN_NOT_CANCELLABLE',
  'FLOW_NODE_NOT_AWAITING',
  'FLOW_GRANT_INVALID',
  'FLOW_GRANT_EXHAUSTED',
  'COMPOSITE_RUN_NOT_FOUND',
  'COMPOSITE_RUN_NOT_AWAITING',
  'COMPOSITE_RUN_TERMINAL',
  'COMPOSITE_INPUT_INVALID',
] as const
export type ServerErrorCode = (typeof SERVER_ERROR_CODES)[number]

/** Raised by the SDK itself; never sent by the platform. */
export const CLIENT_ERROR_CODES = [
  /** No key in the options or the environment. */
  'MISSING_API_KEY',
  /** A key without the `fs_test_` / `fs_live_` prefix. */
  'MALFORMED_API_KEY',
  /** Running where `window` exists: the platform refuses a key sent from a browser. */
  'UNSUPPORTED_RUNTIME',
  /** Input refused before sending: a missing consent, "exactly one of", a file too large or of the wrong type. */
  'INVALID_INPUT',
  /** The request never got an answer: DNS, connection reset, TLS. It may or may not have reached the platform. */
  'CONNECTION_FAILED',
  /** No answer within `timeoutMs`. It may or may not have reached the platform. */
  'CLIENT_TIMEOUT',
  /** An answer that is not the platform's envelope (a proxy's HTML page, a truncated body). */
  'RESPONSE_UNREADABLE',
  /** The caller's `signal` aborted the call. */
  'ABORTED',
  /** `job.wait()` gave up. The job itself may still finish; `jobs.get()` still works. */
  'JOB_WAIT_TIMEOUT',
  /** The job reached `expired`: nothing processed it in time. Nothing is charged. */
  'JOB_EXPIRED',
  /** The job reached `cancelled`. Nothing is charged. */
  'JOB_CANCELLED',
  /**
   * An upload re-sent under its idempotency key after the job had finished: the platform replays the stored final
   * answer (a `200`, not the `202`), so there is no job to hand back. The error carries the `requestId`; read the
   * stored result with `requests.get(requestId)`. Retrying the upload again would replay the same answer for ever.
   */
  'UPLOAD_ALREADY_COMPLETED',
  /** `waitForConsent()` gave up. The session may still be agreed to until it expires. */
  'CONSENT_WAIT_TIMEOUT',
  /** `verifyWebhook()` refused a delivery. */
  'WEBHOOK_SIGNATURE_INVALID',
  /** A DigiLocker session asked for a step its flow does not allow, refused before sending. */
  'DIGILOCKER_STEP_NOT_ALLOWED',
] as const
export type ClientErrorCode = (typeof CLIENT_ERROR_CODES)[number]

/** A code the SDK does not know yet still arrives as a string; the class is then `FinsourError` itself. */
export type ErrorCode = ServerErrorCode | ClientErrorCode | (string & {})

export type ErrorClassName =
  | 'AuthenticationError'
  | 'PermissionError'
  | 'NotFoundError'
  | 'InvalidRequestError'
  | 'ApiVersionError'
  | 'InsufficientBalanceError'
  | 'ConflictError'
  | 'OutcomeUncertainError'
  | 'RateLimitError'
  | 'UpstreamError'
  | 'ServerError'
  | 'DocumentError'
  | 'DigilockerError'
  | 'ConnectionError'
  | 'WaitTimeoutError'
  | 'WebhookSignatureError'

/**
 * Which class each code is raised as. Every class extends `FinsourError`. Branch on `error.code` for anything finer.
 * `FinsourError` carries: `code`, `message`, `status` (null for a client code), `requestId` (null when the platform
 * never answered), `clientRequestId`, `retryable` (the wire flag, written for a person), `fields`, `details`,
 * `idempotencyKey` (null for a GET) and `operationId` (null for a GET).
 */
export const ERROR_CLASS_BY_CODE: Readonly<
  Record<ServerErrorCode | ClientErrorCode, ErrorClassName>
> = {
  AUTH_KEY_MISSING: 'AuthenticationError',
  AUTH_KEY_INVALID: 'AuthenticationError',
  AUTH_KEY_REVOKED: 'AuthenticationError',
  AUTH_KEY_EXPIRED: 'AuthenticationError',
  PLAYGROUND_GRANT_INVALID: 'AuthenticationError',
  FLOW_GRANT_INVALID: 'AuthenticationError',
  MISSING_API_KEY: 'AuthenticationError',
  MALFORMED_API_KEY: 'AuthenticationError',
  AUTH_IP_NOT_ALLOWED: 'PermissionError',
  ORGANIZATION_SUSPENDED: 'PermissionError',
  SCOPE_INSUFFICIENT: 'PermissionError',
  PRODUCT_RETIRED: 'PermissionError',
  PRODUCT_NOT_AVAILABLE: 'PermissionError',
  ENTITLEMENT_MISSING: 'PermissionError',
  PRODUCT_NOT_FOUND: 'NotFoundError',
  NOT_FOUND: 'NotFoundError',
  OCR_JOB_NOT_FOUND: 'NotFoundError',
  FLOW_NOT_FOUND: 'NotFoundError',
  FLOW_VERSION_NOT_FOUND: 'NotFoundError',
  FLOW_RUN_NOT_FOUND: 'NotFoundError',
  COMPOSITE_RUN_NOT_FOUND: 'NotFoundError',
  REQUEST_MALFORMED: 'InvalidRequestError',
  IDEMPOTENCY_KEY_REQUIRED: 'InvalidRequestError',
  IDEMPOTENCY_KEY_INVALID: 'InvalidRequestError',
  UNSUPPORTED_MEDIA_TYPE: 'InvalidRequestError',
  REQUEST_TOO_LARGE: 'InvalidRequestError',
  VALIDATION_FAILED: 'InvalidRequestError',
  CONSENT_REQUIRED: 'InvalidRequestError',
  FLOW_INVALID: 'InvalidRequestError',
  COMPOSITE_INPUT_INVALID: 'InvalidRequestError',
  SANDBOX_FIXTURE_MISSING: 'InvalidRequestError',
  INVALID_INPUT: 'InvalidRequestError',
  UNSUPPORTED_RUNTIME: 'InvalidRequestError',
  API_VERSION_UNSUPPORTED: 'ApiVersionError',
  API_VERSION_SUNSET: 'ApiVersionError',
  INSUFFICIENT_BALANCE: 'InsufficientBalanceError',
  IDEMPOTENCY_KEY_REUSED: 'ConflictError',
  REQUEST_IN_PROGRESS: 'ConflictError',
  PRICE_UNAVAILABLE: 'ConflictError',
  FLOW_REVISION_CONFLICT: 'ConflictError',
  FLOW_RUN_NOT_CANCELLABLE: 'ConflictError',
  FLOW_NODE_NOT_AWAITING: 'ConflictError',
  COMPOSITE_RUN_NOT_AWAITING: 'ConflictError',
  COMPOSITE_RUN_TERMINAL: 'ConflictError',
  OUTCOME_UNCERTAIN: 'OutcomeUncertainError',
  SETTLEMENT_PENDING: 'OutcomeUncertainError',
  RATE_LIMITED: 'RateLimitError',
  CONCURRENCY_LIMIT: 'RateLimitError',
  QUOTA_EXCEEDED: 'RateLimitError',
  OCR_QUEUE_SATURATED: 'RateLimitError',
  PLAYGROUND_GRANT_EXHAUSTED: 'RateLimitError',
  FLOW_LIMIT_REACHED: 'RateLimitError',
  FLOW_RUN_LIMIT_REACHED: 'RateLimitError',
  FLOW_GRANT_EXHAUSTED: 'RateLimitError',
  UPSTREAM_REJECTED: 'UpstreamError',
  UPSTREAM_UNAVAILABLE: 'UpstreamError',
  UPSTREAM_TIMEOUT: 'UpstreamError',
  NO_PROVIDER_AVAILABLE: 'UpstreamError',
  OCR_TIMEOUT: 'UpstreamError',
  INTERNAL_ERROR: 'ServerError',
  SERVICE_OVERLOADED: 'ServerError',
  MAINTENANCE_MODE: 'ServerError',
  OCR_UNAVAILABLE: 'ServerError',
  OCR_UNSUPPORTED_MEDIA_TYPE: 'DocumentError',
  OCR_FILE_TOO_LARGE: 'DocumentError',
  OCR_PAGE_LIMIT_EXCEEDED: 'DocumentError',
  OCR_INPUT_CORRUPT: 'DocumentError',
  OCR_UNREADABLE: 'DocumentError',
  OCR_LOW_CONFIDENCE: 'DocumentError',
  OCR_DOCUMENT_TYPE_MISMATCH: 'DocumentError',
  OCR_RESULT_EXPIRED: 'DocumentError',
  DIGILOCKER_SESSION_NOT_FOUND: 'DigilockerError',
  DIGILOCKER_SESSION_EXPIRED: 'DigilockerError',
  DIGILOCKER_STEP_INVALID: 'DigilockerError',
  DIGILOCKER_OTP_INVALID: 'DigilockerError',
  DIGILOCKER_DETAILS_MISMATCH: 'DigilockerError',
  DIGILOCKER_CONSENT_PENDING: 'DigilockerError',
  DIGILOCKER_CONSENT_DENIED: 'DigilockerError',
  DIGILOCKER_STEP_NOT_ALLOWED: 'DigilockerError',
  CONNECTION_FAILED: 'ConnectionError',
  CLIENT_TIMEOUT: 'ConnectionError',
  RESPONSE_UNREADABLE: 'ConnectionError',
  ABORTED: 'ConnectionError',
  JOB_WAIT_TIMEOUT: 'WaitTimeoutError',
  JOB_EXPIRED: 'DocumentError',
  JOB_CANCELLED: 'DocumentError',
  UPLOAD_ALREADY_COMPLETED: 'DocumentError',
  CONSENT_WAIT_TIMEOUT: 'WaitTimeoutError',
  WEBHOOK_SIGNATURE_INVALID: 'WebhookSignatureError',
}

/**
 * What every error class's constructor takes after `(code, message)`: `new DocumentError('JOB_EXPIRED', '…', ctx)`.
 * B1's `clientError(code, message, ctx?)` builds the right class for a client code from `ERROR_CLASS_BY_CODE`, and
 * `errorFromResponse(status, body, ctx)` does the same for a platform answer. Lanes B2 and B3 use those two; they never
 * pick a class by hand.
 */
export interface ErrorContext {
  readonly status?: number | null
  readonly requestId?: string | null
  readonly clientRequestId?: string | null
  readonly idempotencyKey?: string | null
  readonly operationId?: string | null
  readonly retryable?: boolean
  readonly retryAfterSeconds?: number | null
  /** `VALIDATION_FAILED`'s map of dotted path → message. */
  readonly fields?: Readonly<Record<string, string>>
  readonly details?: Readonly<Record<string, unknown>>
  readonly cause?: unknown
}

/** `details` of `402 INSUFFICIENT_BALANCE`; `InsufficientBalanceError` exposes these three as getters. */
export interface InsufficientBalanceDetails {
  readonly requiredMinor: string
  readonly availableMinor: string
  readonly currency: string
}

// ---------------------------------------------------------------------------------------------------------------
// Operations (generated by B2: scripts/generate.mjs → src/generated/operations.ts)
// ---------------------------------------------------------------------------------------------------------------

export const FAMILIES = [
  'vehicle',
  'identity',
  'business',
  'logistics',
  'banking',
  'legal',
  'documents',
  'composite',
] as const
export type Family = (typeof FAMILIES)[number]

/**
 * `sync`: one POST, one answer. `async-document`: multipart upload, `202`, then a job. `async-composite`: a `202`
 * with a run id, then `GET /v1/composite-runs/{runId}` (JSON, or multipart when `takesFile`). `digilocker`: a session step.
 */
export type OperationMode = 'sync' | 'async-document' | 'async-composite' | 'digilocker'

/** A self-contained JSON Schema object (every `$ref` resolved), usable as an MCP tool's input or output schema. */
export type JsonSchema = { readonly [key: string]: unknown }

export interface OperationMeta {
  /** The spec's `operationId`, e.g. `vehicle.rcByChassis`. */
  readonly id: string
  /** `group/name`, e.g. `vehicle/rc-by-chassis`: `/v1/products` lists products by this. */
  readonly slug: string
  readonly family: Family
  /** e.g. `/v1/vehicle/rc-by-chassis`. Always POST. */
  readonly path: string
  readonly mode: OperationMode
  readonly consentRequired: boolean
  /** `true` when the request is multipart with a `file` part: every document API and five of the composites. */
  readonly takesFile: boolean
  /** The spec's `summary`, e.g. `Vehicle RC`. */
  readonly summary: string
  /** The spec's `description`, which is vendor-free by the platform's own scan. */
  readonly description: string
  /** The `input` object's schema (`<Name>Input`), dereferenced. Not the `{ input, options }` wrapper. */
  readonly inputSchema: JsonSchema
  /** The `data` object's schema (`<Name>Output`), dereferenced. */
  readonly outputSchema: JsonSchema
}

/**
 * The operations whose description says "`options.consent` is mandatory". The generator derives the set from
 * the spec and FAILS if it differs from this list, so a new consent-bound API cannot slip through unmarked.
 */
export const CONSENT_REQUIRED_OPERATIONS = [
  'vehicle.rcAdvance',
  'vehicle.ownerMobile',
  'vehicle.rcByMobile',
  'identity.pan',
  'identity.voterId',
  'identity.faceMatch',
  'identity.panAdvance',
  'identity.panProfile',
  'identity.emailStart',
  'identity.idCardFields',
  'identity.digitalAge',
  'identity.faceCrop',
  'identity.digilockerStart',
  'identity.digilockerPan',
  'identity.panBasic',
  'identity.dlDigilocker',
  'banking.bankAccountByMobile',
  'banking.vpa',
  'banking.vpaByMobile',
  'banking.panBankLink',
  'banking.cheque',
  'legal.aadhaarEsign',
  'documents.panCard',
  'documents.aadhaarCard',
  'documents.drivingLicence',
  'documents.voterId',
  'documents.passport',
  'documents.photoId',
  'documents.utilityBill',
  'documents.form16',
  'documents.apaarCard',
  'documents.bloodTestReport',
  'documents.bankStatement',
  'documents.cheque',
  'documents.payslip',
  'composite.aadhaarDocumentVerify',
  'composite.panCardVerify',
  'composite.aadhaarSelfieKyc',
  'composite.individualKyc',
  'composite.chequeBankVerify',
] as const

/**
 * Rules the spec cannot express (platform follow-up F-3). `src/validate.ts` (B2) refuses a breach with
 * `INVALID_INPUT` before sending.
 */
export const EXACTLY_ONE_OF: Readonly<Record<string, readonly string[]>> = {
  'vehicle.fastagDetails': ['registrationNumber', 'tagId'],
  'vehicle.fastagTransactions': ['registrationNumber', 'chassisNumber'],
  'logistics.tollPlazaRates': ['tollPlazaCode', 'tollPlazaName', 'state'],
}

/** Never generated, never exposed: `x-internal` in the spec. */
export const EXCLUDED_OPERATIONS = ['internal.pinLookup'] as const

// ---------------------------------------------------------------------------------------------------------------
// Read routes (B2: src/resources/{products,account,requests}.ts; B3: src/resources/jobs.ts)
// ---------------------------------------------------------------------------------------------------------------

export interface Product {
  readonly slug: string
  readonly status: 'ACTIVE' | 'DEPRECATED'
  readonly executionKind: string
  readonly billable: boolean
  /** Resolved for the calling organisation. A decimal string in minor units. */
  readonly unitPriceMinor: string
  readonly currency: string
}

export interface ProductList {
  readonly environment: Environment
  readonly products: readonly Product[]
}

export interface Balance {
  readonly environment: Environment
  readonly currency: string
  readonly availableMinor: string
  readonly reservedMinor: string
}

// ---------------------------------------------------------------------------------------------------------------
// Documents and jobs (B3: src/resources/documents.ts, src/resources/jobs.ts)
// ---------------------------------------------------------------------------------------------------------------

/** Every `documents.*` operation: `documents.panCard`, `documents.payslip`, ... (the generated `OperationId` lists them). */
export type DocumentOperationId = `documents.${string}`

/**
 * Anything a document can come from. A path (`{ path }`) and the stream forms are read into memory once, before the
 * first attempt, so `RequestBody.build()` can make a fresh `FormData` for every retry.
 */
export type FileInput =
  | Blob
  | Uint8Array
  | ArrayBuffer
  | ReadableStream<Uint8Array>
  | AsyncIterable<Uint8Array>
  | { readonly path: string }

export interface DocumentUploadOptions extends RequestOptions {
  /** Sent as the file part's name; defaults to the path's base name or `document`. */
  readonly filename?: string
}

/**
 * The `202` body. On `FinSour-Version: 2026-11-01` (what the SDK sends) it is `{ jobId, status: 'queued' }`; the
 * default version `2026-09-01` adds `pollUrl` and `estimatedCompletionMs`, so they are optional here.
 */
export interface AcceptedJob {
  readonly jobId: string
  readonly status: 'queued'
  /** Relative, e.g. `/v1/jobs/01J...`. Only on `2026-09-01`. */
  readonly pollUrl?: string
  /** Only on `2026-09-01`. */
  readonly estimatedCompletionMs?: number
}

/**
 * How far a document job got AND how it came out (`2026-11-01`). `completed` (every field read with high confidence)
 * and `needs_review` (charged; `fieldsToReview` names what a person should confirm) are the two that carry fields;
 * `unreadable` and `failed` are not charged and carry a `failureReason`; `expired` and `cancelled` end the job.
 */
export type JobState =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'needs_review'
  | 'unreadable'
  | 'failed'
  | 'expired'
  | 'cancelled'

/** The lean result of one document job: `GET /v1/jobs/{jobId}`'s `data` on `2026-11-01`. `fields` are the API's own. */
export interface JobStatus {
  readonly jobId: string
  readonly status: JobState
  /** The kind of document found, once it has been read. */
  readonly documentType: string | null
  /** 0 to 1, to two places; `null` until the document has been read. */
  readonly confidence: number | null
  /** Every key the API declares is present; `null` (or `[]`) for what was not read. */
  readonly fields: Readonly<Record<string, unknown>> | null
  readonly fieldsToReview: readonly string[]
  /** Present only when `status` is `unreadable` or `failed`. */
  readonly failureReason?: string | null
}

export interface WaitOptions {
  /** Defaults to 120 000. */
  readonly timeoutMs?: number
  /** First poll after `estimatedCompletionMs` when the platform sent one, then backoff from this, capped at 5 000. Defaults to 1 000. */
  readonly pollIntervalMs?: number
  readonly signal?: AbortSignal
  readonly onProgress?: (status: JobStatus) => void
}

export interface JobHandle<T = unknown> {
  readonly jobId: string
  readonly operationId: DocumentOperationId
  /** The upload's request id: `GET /v1/requests/{requestId}` holds a failed job's error envelope. */
  readonly requestId: string
  readonly idempotencyKey: string
  readonly accepted: FinsourResponse<AcceptedJob>
  get(): Promise<FinsourReadResponse<JobStatus>>
  /**
   * Resolves on `completed` or `needs_review` with the lean result (`JobStatus`: `fields`, `fieldsToReview`,
   * `confidence`) as `data`. Rejects with the failure read from `GET /v1/requests/{requestId}` on `failed` or
   * `unreadable` (a `DocumentError` for `OCR_*`), with a `DocumentError` for `expired` or `cancelled`, and with
   * `WaitTimeoutError` (`JOB_WAIT_TIMEOUT`) on timeout.
   */
  wait(options?: WaitOptions): Promise<FinsourResponse<T>>
}

// ---------------------------------------------------------------------------------------------------------------
// Composite runs (src/resources/composite.ts)
// ---------------------------------------------------------------------------------------------------------------

/** Every `composite.*` start operation: `composite.vehicle360`, `composite.panCardVerify`, ... */
export type CompositeOperationId = `composite.${string}`

/** The `202` body of a composite start. */
export interface AcceptedCompositeRun {
  readonly requestId: string
  /** `flowrun_` and a ULID. */
  readonly runId: string
  readonly status: 'processing'
  /** Relative, `/v1/composite-runs/{runId}`. */
  readonly pollUrl: string
}

export type CompositeRunState =
  'processing' | 'awaiting_otp' | 'completed' | 'partial' | 'failed' | 'cancelled' | 'expired'

export type CompositeVerdict = 'VERIFIED' | 'MISMATCH' | 'NOT_FOUND' | 'INACTIVE' | 'PARTIAL'

/** `GET /v1/composite-runs/{runId}`'s `data` (`EdgeCompositeRun`). */
export interface CompositeRun {
  readonly runId: string
  readonly requestId: string
  /** `composite/vehicle-360`. */
  readonly product: string
  readonly status: CompositeRunState
  readonly verdict: CompositeVerdict | null
  readonly checks: Readonly<
    Record<string, { readonly result: string; readonly score?: number; readonly required: boolean }>
  >
  /** This composite's answer (`<Name>Output`); `null` until the run is terminal. */
  readonly result: Readonly<Record<string, unknown>> | null
  readonly steps: readonly {
    readonly id: string
    readonly status: string
    readonly product: string | null
  }[]
  /** Set while `status` is `awaiting_otp`: the person has been sent a code and the run waits for it. */
  readonly awaiting: {
    readonly kind: 'otp'
    readonly maskedMobile: string | null
    readonly expiresAt: string
    readonly attemptsLeft: number
  } | null
  readonly error: { readonly code: string; readonly message: string } | null
  /** Once settled. `amountMinor` is a decimal string. */
  readonly billing: {
    readonly charged: boolean
    readonly amountMinor: string
    readonly currency: string
  } | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly completedAt: string | null
}

export interface CompositeWaitOptions {
  /** Defaults to 120 000. */
  readonly timeoutMs?: number
  /** Defaults to 2 000, growing by 1.5 and capped at 5 000. */
  readonly pollIntervalMs?: number
  readonly signal?: AbortSignal
  readonly onProgress?: (run: CompositeRun) => void
}

export interface CompositeStartOptions extends RequestOptions {
  /** Sent as the file part's name when the composite takes a file. */
  readonly filename?: string
}

/**
 * A started composite run. `wait()` returns as soon as the run is in a state the caller must act on or is over:
 * terminal, or `awaiting_otp` (a person has to read a code out; `submitOtp` gives it to the run, then wait again).
 */
export interface CompositeRunHandle {
  readonly runId: string
  readonly operationId: CompositeOperationId
  readonly requestId: string
  readonly idempotencyKey: string
  readonly accepted: FinsourResponse<AcceptedCompositeRun>
  get(): Promise<FinsourReadResponse<CompositeRun>>
  wait(options?: CompositeWaitOptions): Promise<FinsourReadResponse<CompositeRun>>
  submitOtp(
    otp: string,
    options?: Pick<RequestOptions, 'timeoutMs' | 'signal'>,
  ): Promise<FinsourReadResponse<CompositeRun>>
  cancel(
    options?: Pick<RequestOptions, 'timeoutMs' | 'signal'>,
  ): Promise<FinsourReadResponse<CompositeRun>>
}

// ---------------------------------------------------------------------------------------------------------------
// DigiLocker (B3: src/digilocker/**)
// ---------------------------------------------------------------------------------------------------------------

export interface DigilockerSessionBase {
  readonly sessionId: string
  /** ISO time; a session lasts about 15 minutes. */
  readonly expiresAt: string
}

/** From `identity.digilockerStart`. Allows: `verifyOtp` (when `otpRequired`), then `aadhaar` and `pan`. */
export interface DigilockerOtpSession extends DigilockerSessionBase {
  readonly kind: 'otp'
  readonly otpRequired: boolean
  readonly maskedMobile: string | null
  verifyOtp(otp: string, options?: RequestOptions): Promise<FinsourResponse<unknown>>
  aadhaar(options?: RequestOptions): Promise<FinsourResponse<unknown>>
  pan(
    input: { readonly panNumber: string; readonly nameOnPan: string },
    options: RequestOptions,
  ): Promise<FinsourResponse<unknown>>
}

// ---------------------------------------------------------------------------------------------------------------
// Webhooks (B3: src/webhooks/**)
// ---------------------------------------------------------------------------------------------------------------

/** The eight types a customer endpoint can be sent (`webhookVisible: true` in the platform's catalogue). */
export const WEBHOOK_EVENT_TYPES = [
  'finsour.charge.settled',
  'finsour.wallet.credited',
  'finsour.wallet.reversed',
  'finsour.verification.failed',
  'ocr.job.completed',
  'ocr.job.failed',
  'ocr.job.low_confidence',
  'ops.webhook.endpoint_disabled',
] as const
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number]

export interface WebhookEventBase<TType extends string = WebhookEventType, TData = unknown> {
  /** The event id: the dedupe key. Process each `id` once. */
  readonly id: string
  readonly deliveryId: string
  readonly type: TType
  readonly apiVersion: string
  /** UPPERCASE here, unlike `meta.environment`. */
  readonly environment: 'SANDBOX' | 'PRODUCTION'
  readonly createdAt: string
  readonly attempt: number
  readonly data: TData
}

export interface VerifyWebhookInput {
  /** The body EXACTLY as received. Parsing and re-serialising it breaks the signature. */
  readonly rawBody: string | Uint8Array
  /** The `X-FinSour-Signature` header. */
  readonly signatureHeader: string
  /** The endpoint's `whsec_…` secret; pass two during a rotation. */
  readonly secrets: string | readonly string[]
  readonly toleranceSeconds?: number
  /** For tests; defaults to the current time. */
  readonly nowSeconds?: number
}

// ---------------------------------------------------------------------------------------------------------------
// The client (B2: src/client.ts implements it; the MCP server codes against it)
// ---------------------------------------------------------------------------------------------------------------

/**
 * What the MCP server, and any caller that dispatches by id, needs. The typed resources (`finsour.vehicle.rc(...)`)
 * are on the class as well; they are B2's and are not frozen here.
 */
export interface FinsourClientCore {
  readonly environment: Environment
  readonly apiVersion: string
  /** Any `sync` or `digilocker` operation by id. Runs `src/validate.ts` first. */
  call<T = unknown>(
    operationId: string,
    input: unknown,
    options?: RequestOptions,
  ): Promise<FinsourResponse<T>>
  readonly products: { list(): Promise<FinsourReadResponse<ProductList>> }
  readonly account: { balance(): Promise<FinsourReadResponse<Balance>> }
  readonly requests: { get<T = unknown>(requestId: string): Promise<FinsourReadResponse<T>> }
  readonly jobs: { get(jobId: string): Promise<FinsourReadResponse<JobStatus>> }
  readonly documents: {
    upload<T = unknown>(
      operationId: DocumentOperationId,
      file: FileInput,
      options?: DocumentUploadOptions,
    ): Promise<JobHandle<T>>
  }
  /** Composite APIs: `start` answers a handle at once (`202`), the run is read, answered with a code, or cancelled. */
  readonly composite: {
    start(
      operationId: CompositeOperationId,
      input: unknown,
      options?: CompositeStartOptions,
      file?: FileInput,
    ): Promise<CompositeRunHandle>
    readonly runs: {
      get(runId: string): Promise<FinsourReadResponse<CompositeRun>>
      submitOtp(runId: string, otp: string): Promise<FinsourReadResponse<CompositeRun>>
      cancel(runId: string): Promise<FinsourReadResponse<CompositeRun>>
    }
  }
}

/**
 * Frozen file and export names, so lanes import what another lane is writing:
 *
 * B1  src/core/transport.ts   createTransport(options: FinsourOptions): Transport
 *     src/core/errors.ts      FinsourError and every ErrorClassName class, each `constructor(code, message, ctx?:
 *                             ErrorContext)`; errorFromResponse(status: number, body: unknown, ctx: ErrorContext);
 *                             clientError(code: ClientErrorCode, message: string, ctx?: ErrorContext); isFinsourError(e)
 *     src/core/body.ts        buildRequestBody: BuildRequestBody
 *     src/core/idempotency.ts newIdempotencyKey(): string; newClientRequestId(): string
 *     src/core/retry.ts       withRetries(...) — B1's own seam with transport.ts
 *     src/core/retry-policy.ts  FROZEN, written in Phase A
 *     src/core/headers.ts     parseRateLimit(headers): RateLimitInfo | null; parseRetryAfter(headers): number | null
 *     src/core/versions.ts    warnOnDeprecation(headers, logger) — once per process per version
 *     src/core/logger.ts      defaultLogger: Logger
 * B2  src/generated/operations.ts  operations: readonly OperationMeta[]; type OperationId; operationById(id)
 *     src/generated/types.ts       openapi-typescript output plus `<Name>Input` / `<Name>Output` aliases
 *     src/resources/{vehicle,identity,business,logistics,banking,products,account,requests}.ts
 *                             one class per file, constructor (transport: Transport); IdentityResource takes
 *                             (transport, digilocker: DigilockerResource) and exposes it as `.digilocker`
 *     src/validate.ts         validateInput(operation: OperationMeta, input: unknown, options?: RequestOptions): void
 *     src/client.ts           class Finsour implements FinsourClientCore
 *     src/index.ts            the public exports (below)
 * B3  src/resources/jobs.ts       class JobsResource (constructor (transport)); class Job implements JobHandle
 *     src/resources/documents.ts  class DocumentsResource (constructor (transport, jobs: JobsResource));
 *                                 one method per documents.* operation (panCard, payslip, ...), and upload(...)
 *     src/resources/composite.ts  class CompositeResource (constructor (transport)): start(...), runs.get/submitOtp/cancel
 *     src/digilocker/index.ts     class DigilockerResource (constructor (transport)): start(input, options) →
 *                                 DigilockerOtpSession (the one-time-code flow)
 *     src/webhooks/index.ts       verifyWebhook(input: VerifyWebhookInput): Promise<WebhookEvent>; type WebhookEvent
 *                                 (the union of the eight typed events, in src/webhooks/events.ts)
 *
 * Public exports of src/index.ts: Finsour (default and named), every error class, verifyWebhook, operations,
 * operationById, decideRetry and RETRY_RULES (src/core/retry-policy.ts), and every constant and type in this file.
 */
