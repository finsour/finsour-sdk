// The HTTP seam every resource goes through: one `fetch` per attempt, the platform's envelope parsed, a failure turned
// into the right `FinsourError`, and retries delegated to `retry.ts` (which asks `retry-policy.ts` and nothing else).
//
// WHAT EVERY REQUEST CARRIES: `X-Api-Key`, `FinSour-Version`, `X-Request-Id` (the caller's `clientRequestId` or a
// generated one, the SAME across a call's retries so the attempts correlate), `User-Agent` and `Accept`. A POST adds
// `Idempotency-Key`. A JSON body adds `Content-Type`; a multipart body deliberately does NOT, because `fetch` must set
// the boundary itself, and its `build()` runs for EVERY attempt so a retry never re-reads a consumed stream.
//
// THE KEY, AND WHO CHOSE IT: a caller's `idempotencyKey` is validated and kept (`keyOrigin: 'caller'`); otherwise the
// SDK generates one (`'sdk'`). The origin is what lets the retry policy swap a key only when the SDK made it.
//
// TIMEOUT AND ABORT: each attempt has its own `timeoutMs` (covering the body read too) and the caller's `signal`,
// combined by hand in one AbortController. REJECTED: `AbortSignal.any`, which needs Node 20.3 and this SDK supports
// 20.0. Our timeout is `CLIENT_TIMEOUT`, the caller's abort is `ABORTED` (never retried), anything else `fetch` throws is
// `CONNECTION_FAILED`. The `fetch` is also raced against the abort, so a custom `fetch` that ignores its signal cannot
// hang a call past its timeout.
//
// THE ENVELOPE: read as text, then `JSON.parse`d. Anything that is not an object with a boolean `success` (a proxy's
// HTML page, a truncated body) is `RESPONSE_UNREADABLE` with the HTTP status kept. `success: true` with 200 or 202 is
// a response; everything else goes through `errorFromResponse`, which switches on `error.code`. This file branches on
// the status only to accept a success; it never decides an error's meaning from it.
//
// REJECTED: `redirect: 'follow'`, fetch's default. `X-Api-Key` is a custom header, which fetch does not strip on a
// cross-origin redirect, so following one would hand the key to another host. A redirect is an error here.
//
// NOTHING SECRET IS LOGGED OR PUT IN A MESSAGE: not the key (the malformed-key message does not echo it), not the
// input, not the response `data`. The only things logged are codes, attempt counts and delays (`retry.ts`).

import {
  API_VERSION,
  CLIENT_REQUEST_ID_PATTERN,
  DEFAULT_BASE_URL,
  DEFAULT_MAX_RETRIES,
  DEFAULT_TIMEOUT_MS,
  IDEMPOTENCY_KEY_PATTERN,
  REQUEST_HEADERS,
  RESPONSE_HEADERS,
  SDK_VERSION,
  type Environment,
  type ErrorContext,
  type FinsourOptions,
  type FinsourReadResponse,
  type FinsourResponse,
  type PostRequest,
  type RequestBody,
  type RequestOptions,
  type ResponseMeta,
  type Transport,
} from '../contract'
import { clientError, errorFromResponse, type FinsourError } from './errors'
import { parseRateLimit, parseRetryAfter } from './headers'
import { newClientRequestId, newIdempotencyKey } from './idempotency'
import { defaultLogger } from './logger'
import { defaultSleep, withRetries, type Sleep } from './retry'
import { warnOnDeprecation } from './versions'

/** `fs_test_` is the sandbox, `fs_live_` production; `API_KEY_SHAPE` admits no other prefix. */
const LIVE_KEY_PREFIX = 'fs_live_'
/** Visible ASCII after the prefix: a space or a newline in a header value would make `fetch` throw a TypeError. */
const API_KEY_SHAPE = /^fs_(?:test|live)_[\x21-\x7e]+$/
/** `setTimeout` treats anything above this as 1 ms. */
const MAX_TIMER_MS = 2_147_483_647

/** What a test may replace so it needs no real timers or randomness. */
export interface TransportHooks {
  readonly sleep?: Sleep
  readonly random?: () => number
  /** Milliseconds since the epoch: reads `Retry-After` dates and times an answer when the body gives no latency. */
  readonly now?: () => number
}

export function createTransport(options: FinsourOptions = {}): Transport {
  return createTransportForTest(options, {})
}

/** `createTransport` with the clock, the waiting and the jitter injectable. The product code calls it with no hooks. */
export function createTransportForTest(
  options: FinsourOptions = {},
  hooks: TransportHooks = {},
): Transport {
  const logger = options.logger ?? defaultLogger

  refuseBrowser()
  const apiKey = resolveApiKey(options.apiKey)
  const environment: Environment = apiKey.startsWith(LIVE_KEY_PREFIX) ? 'production' : 'sandbox'
  const baseUrl = resolveBaseUrl(options.baseUrl)
  const apiVersion = options.apiVersion ?? API_VERSION
  const suffix = options.userAgentSuffix?.trim()
  const userAgent = `finsour-node/${SDK_VERSION}${suffix === undefined || suffix === '' ? '' : ` ${suffix}`}`
  const defaultTimeoutMs = checkTimeout(options.timeoutMs) ?? DEFAULT_TIMEOUT_MS
  const defaultMaxRetries = checkMaxRetries(options.maxRetries) ?? DEFAULT_MAX_RETRIES
  const sleep = hooks.sleep ?? defaultSleep
  const random = hooks.random ?? Math.random
  const now = hooks.now ?? Date.now

  if (options.fetch === undefined && typeof globalThis.fetch !== 'function') {
    throw clientError(
      'UNSUPPORTED_RUNTIME',
      'This runtime has no global fetch. Use Node 20 or later, or pass `fetch` in the options.',
    )
  }
  const doFetch: typeof fetch = options.fetch ?? globalFetch

  interface Answer {
    readonly status: number
    readonly headers: Headers
    readonly envelope: Record<string, unknown>
    readonly elapsedMs: number
  }

  interface Exchange {
    readonly method: 'GET' | 'POST'
    readonly path: string
    readonly body: BodyPlan | null
    readonly idempotencyKey: string | null
    readonly clientRequestId: string
    readonly timeoutMs: number
    readonly signal: AbortSignal | undefined
  }

  /** One `fetch` and its read, under the attempt's timeout and the caller's signal. */
  async function receive(
    url: string,
    init: RequestInit,
    exchange: Exchange,
    context: ErrorContext,
  ): Promise<{ response: Response; text: string; elapsedMs: number }> {
    const controller = new AbortController()
    init.signal = controller.signal
    let timedOut = false
    const timer = setTimeout(
      () => {
        timedOut = true
        controller.abort()
      },
      Math.min(exchange.timeoutMs, MAX_TIMER_MS),
    )
    const callerSignal = exchange.signal
    const onCallerAbort = (): void => controller.abort()
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true })
    const startedAt = now()

    try {
      const read = async (): Promise<{ response: Response; text: string }> => {
        const response = await doFetch(url, init)
        return { response, text: await response.text() }
      }
      const received = await raceAbort(read(), controller.signal)
      return { ...received, elapsedMs: Math.max(0, now() - startedAt) }
    } catch (cause) {
      if (callerSignal?.aborted) throw abortedError(context, callerSignal)
      if (timedOut) {
        throw clientError(
          'CLIENT_TIMEOUT',
          `No answer within ${exchange.timeoutMs} ms. The request may or may not have reached the platform.`,
          { ...context, cause },
        )
      }
      throw clientError(
        'CONNECTION_FAILED',
        `Could not reach the FinSour API (${failureLabel(cause)}). The request may or may not have arrived.`,
        { ...context, cause },
      )
    } finally {
      clearTimeout(timer)
      callerSignal?.removeEventListener('abort', onCallerAbort)
    }
  }

  /** One attempt: the answer if it is a success envelope, otherwise a thrown `FinsourError`. */
  async function attemptOnce(exchange: Exchange): Promise<Answer> {
    const context: ErrorContext = {
      clientRequestId: exchange.clientRequestId,
      idempotencyKey: exchange.idempotencyKey,
    }
    if (exchange.signal?.aborted) throw abortedError(context, exchange.signal)

    const headers = new Headers()
    headers.set(REQUEST_HEADERS.apiKey, apiKey)
    headers.set(REQUEST_HEADERS.apiVersion, apiVersion)
    headers.set(REQUEST_HEADERS.clientRequestId, exchange.clientRequestId)
    headers.set(REQUEST_HEADERS.userAgent, userAgent)
    headers.set('Accept', 'application/json')
    if (exchange.idempotencyKey !== null) {
      headers.set(REQUEST_HEADERS.idempotencyKey, exchange.idempotencyKey)
    }

    const init: RequestInit = { method: exchange.method, headers, redirect: 'error' }
    if (exchange.body?.kind === 'json') {
      headers.set('Content-Type', 'application/json')
      init.body = exchange.body.text
    } else if (exchange.body?.kind === 'multipart') {
      // No Content-Type: fetch derives it, with the boundary, from the FormData. A fresh FormData per attempt.
      init.body = exchange.body.build()
    }

    const path = exchange.path.startsWith('/') ? exchange.path : `/${exchange.path}`
    const { response, text, elapsedMs } = await receive(
      `${baseUrl}${path}`,
      init,
      exchange,
      context,
    )
    warnOnDeprecation(response.headers, logger)

    const status = response.status
    const platformRequestId = response.headers.get(RESPONSE_HEADERS.requestId)
    const parsed = parseEnvelope(text)
    if (parsed !== null && parsed.success === true && (status === 200 || status === 202)) {
      return { status, headers: response.headers, envelope: parsed, elapsedMs }
    }

    // `errorFromResponse` turns a body with no usable `error.code` into RESPONSE_UNREADABLE with the status kept.
    throw errorFromResponse(status, parsed, {
      ...context,
      status,
      requestId: platformRequestId,
      retryAfterSeconds: parseRetryAfter(response.headers, now()),
    })
  }

  function commonFields(answer: Answer, clientRequestId: string) {
    const { envelope, headers } = answer
    return {
      requestId:
        typeof envelope.requestId === 'string'
          ? envelope.requestId
          : (headers.get(RESPONSE_HEADERS.requestId) ?? ''),
      clientRequestId,
      latencyMs: typeof envelope.latencyMs === 'number' ? envelope.latencyMs : answer.elapsedMs,
      status: answer.status,
      rateLimit: parseRateLimit(headers),
    }
  }

  function toPostResponse<T>(
    answer: Answer,
    clientRequestId: string,
    idempotencyKey: string,
  ): FinsourResponse<T> {
    const replayed = answer.headers.get(RESPONSE_HEADERS.replay) === 'true'
    const rawMeta = answer.envelope.meta
    // The spec requires `meta` on a success; if a proxy or a future version drops it, the money has already moved, so
    // a minimal meta is built from the headers rather than failing a call that succeeded.
    const meta: ResponseMeta = isRecord(rawMeta)
      ? (rawMeta as unknown as ResponseMeta)
      : {
          productSlug: '',
          environment,
          apiVersion: answer.headers.get(RESPONSE_HEADERS.apiVersion) ?? apiVersion,
          idempotentReplay: replayed,
        }
    return {
      ...commonFields(answer, clientRequestId),
      data: answer.envelope.data as T,
      meta,
      replayed,
      idempotencyKey,
    }
  }

  return {
    environment,
    apiVersion,
    logger,

    async post<T>(request: PostRequest): Promise<FinsourResponse<T>> {
      const callOptions = request.options
      const clientRequestId = resolveClientRequestId(callOptions?.clientRequestId)
      const callerKey = callOptions?.idempotencyKey
      if (callerKey !== undefined && !IDEMPOTENCY_KEY_PATTERN.test(callerKey)) {
        throw clientError(
          'INVALID_INPUT',
          'idempotencyKey must be 8 to 255 characters from letters, digits and . _ : -',
          { clientRequestId },
        )
      }
      const timeoutMs = checkTimeout(callOptions?.timeoutMs) ?? defaultTimeoutMs
      const maxRetries = checkMaxRetries(callOptions?.maxRetries) ?? defaultMaxRetries
      const body = planBody(request.body, clientRequestId)
      const firstKey = callerKey ?? newIdempotencyKey()

      return withRetries<FinsourResponse<T>>(
        {
          method: 'POST',
          keyOrigin: callerKey === undefined ? 'sdk' : 'caller',
          idempotencyKey: firstKey,
          maxRetries,
          signal: callOptions?.signal,
          logger,
          sleep,
          random,
        },
        async (idempotencyKey) => {
          const key = idempotencyKey ?? firstKey
          const answer = await attemptOnce({
            method: 'POST',
            path: request.path,
            body,
            idempotencyKey: key,
            clientRequestId,
            timeoutMs,
            signal: callOptions?.signal,
          })
          return toPostResponse<T>(answer, clientRequestId, key)
        },
      )
    },

    async get<T>(
      path: string,
      callOptions?: Pick<RequestOptions, 'timeoutMs' | 'signal' | 'maxRetries'>,
    ): Promise<FinsourReadResponse<T>> {
      const clientRequestId = newClientRequestId()
      const timeoutMs = checkTimeout(callOptions?.timeoutMs) ?? defaultTimeoutMs
      const maxRetries = checkMaxRetries(callOptions?.maxRetries) ?? defaultMaxRetries

      return withRetries<FinsourReadResponse<T>>(
        {
          method: 'GET',
          keyOrigin: null,
          idempotencyKey: null,
          maxRetries,
          signal: callOptions?.signal,
          logger,
          sleep,
          random,
        },
        async () => {
          const answer = await attemptOnce({
            method: 'GET',
            path,
            body: null,
            idempotencyKey: null,
            clientRequestId,
            timeoutMs,
            signal: callOptions?.signal,
          })
          const meta = answer.envelope.meta
          return {
            ...commonFields(answer, clientRequestId),
            data: answer.envelope.data as T,
            ...(isRecord(meta) ? { meta: meta as unknown as ResponseMeta } : {}),
          }
        },
      )
    },
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Resolving the options
// ---------------------------------------------------------------------------------------------------------------

type BodyPlan =
  | { readonly kind: 'json'; readonly text: string }
  | { readonly kind: 'multipart'; readonly build: () => FormData }

function globalFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  // Looked up per call, not captured, so a `fetch` installed after the client was made (a test double) is honoured.
  return globalThis.fetch(input, init)
}

function readEnv(name: string): string | undefined {
  if (typeof process === 'undefined') return undefined
  return process.env[name]
}

function firstNonEmpty(...values: readonly (string | undefined)[]): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim()
    if (trimmed !== undefined && trimmed !== '') return trimmed
  }
  return undefined
}

/** The platform refuses a key sent with an `Origin` header (`401`), which is what a browser adds. */
function refuseBrowser(): void {
  const host = globalThis as unknown as { window?: { document?: unknown } }
  if (typeof host.window !== 'undefined' && typeof host.window.document !== 'undefined') {
    throw clientError(
      'UNSUPPORTED_RUNTIME',
      'The FinSour SDK is server-only. The platform refuses an API key sent from a browser; call it from your backend.',
    )
  }
}

function resolveApiKey(explicit: string | undefined): string {
  const key = firstNonEmpty(explicit, readEnv('FINSOUR_API_KEY'))
  if (key === undefined) {
    throw clientError(
      'MISSING_API_KEY',
      'No API key. Pass `apiKey` in the options or set the FINSOUR_API_KEY environment variable.',
    )
  }
  // The message names the two prefixes and never the key: it is a secret, and this error goes to logs.
  if (!API_KEY_SHAPE.test(key)) {
    throw clientError(
      'MALFORMED_API_KEY',
      'The API key is not a FinSour key. It must start with fs_test_ (sandbox) or fs_live_ (production) and contain no spaces; check that all of it was copied.',
    )
  }
  return key
}

function resolveBaseUrl(explicit: string | undefined): string {
  const configured = firstNonEmpty(explicit, readEnv('FINSOUR_BASE_URL'))
  // The default is the public gateway, which serves both environments: no warning is needed any more.
  if (configured === undefined) return DEFAULT_BASE_URL
  if (!/^https?:\/\/\S+$/i.test(configured)) {
    throw clientError(
      'INVALID_INPUT',
      'baseUrl must be an absolute http(s) URL, for example https://gateway.finsour.io',
    )
  }
  return configured.replace(/\/+$/, '')
}

function checkTimeout(value: number | undefined): number | undefined {
  if (value === undefined) return undefined
  if (!Number.isFinite(value) || value <= 0) {
    throw clientError('INVALID_INPUT', 'timeoutMs must be a positive number of milliseconds.')
  }
  return value
}

function checkMaxRetries(value: number | undefined): number | undefined {
  if (value === undefined) return undefined
  if (!Number.isInteger(value) || value < 0) {
    throw clientError('INVALID_INPUT', 'maxRetries must be a whole number, 0 or more.')
  }
  return value
}

function resolveClientRequestId(value: string | undefined): string {
  if (value === undefined) return newClientRequestId()
  if (!CLIENT_REQUEST_ID_PATTERN.test(value)) {
    throw clientError(
      'INVALID_INPUT',
      'clientRequestId must be 8 to 64 characters from letters, digits, _ and -',
    )
  }
  return value
}

/** JSON is serialised once per call, before any attempt, so an unserialisable body fails before anything is sent. */
function planBody(body: RequestBody, clientRequestId: string): BodyPlan {
  if (body.kind === 'multipart') return body
  let text: string | undefined
  try {
    text = JSON.stringify(body.value)
  } catch (cause) {
    throw clientError('INVALID_INPUT', 'The request body cannot be serialised as JSON.', {
      clientRequestId,
      cause,
    })
  }
  // `JSON.stringify(undefined)` is undefined at run time although the type says string.
  return { kind: 'json', text: text ?? '{}' }
}

// ---------------------------------------------------------------------------------------------------------------
// Reading an answer
// ---------------------------------------------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The envelope if `text` is a JSON object with a boolean `success`, otherwise `null`. */
function parseEnvelope(text: string): Record<string, unknown> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  return isRecord(parsed) && typeof parsed.success === 'boolean' ? parsed : null
}

function abortedError(context: ErrorContext, signal: AbortSignal): FinsourError {
  return clientError('ABORTED', 'The call was aborted by the caller.', {
    ...context,
    cause: signal.reason,
  })
}

/** A short, secret-free label for why a `fetch` failed: Node's error code (ECONNREFUSED, ...) or the error's name. */
function failureLabel(cause: unknown): string {
  const inner = cause instanceof Error && cause.cause !== undefined ? cause.cause : cause
  if (isRecord(inner) && typeof inner.code === 'string') return inner.code
  if (inner instanceof Error) return inner.name
  return 'unknown error'
}

/**
 * Settles with `work`, or rejects the moment `signal` aborts, whichever comes first. A handler stays attached to `work`
 * so that its later rejection (the AbortError a real `fetch` throws) is never an unhandled rejection.
 */
function raceAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new Error('aborted'))
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}
