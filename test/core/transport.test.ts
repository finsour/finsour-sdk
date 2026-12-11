// The transport end to end against a fake `fetch`: what it sends, how it reads an answer, how it resolves the key, the
// base URL and the runtime, and how a timeout, an abort and a dead connection are told apart. Retries have their own
// file (`retry.test.ts`); here the scripts end after the first failure on purpose, with `maxRetries: 0` where a
// failure is the subject.
//
// Red-proofs: the three refusals that protect the customer (a browser, a malformed key, a bad caller key) each assert
// that NO request reached `fetch`, so deleting the check fails the test by name rather than passing on a 401.

import { getEventListeners } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_BASE_URL, SDK_VERSION, type RequestOptions } from '../../src/contract'
import {
  ConnectionError,
  InvalidRequestError,
  AuthenticationError,
  isFinsourError,
  type FinsourError,
} from '../../src/core/errors'
import { createTransport, createTransportForTest } from '../../src/core/transport'
import { resetDeprecationWarnings } from '../../src/core/versions'
import {
  BASE_URL,
  LIVE_KEY,
  TEST_KEY,
  VEHICLE_NUMBER,
  caught,
  caughtSync,
  failureResponse,
  fakeFetch,
  hangUntilAborted,
  harness,
  htmlResponse,
  jsonPost,
  nth,
  readResponse,
  successResponse,
} from './helpers'

const ENV_NAMES = ['FINSOUR_API_KEY', 'FINSOUR_BASE_URL'] as const
const savedEnv: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const name of ENV_NAMES) {
    savedEnv[name] = process.env[name]
    delete process.env[name]
  }
  resetDeprecationWarnings()
})

afterEach(() => {
  for (const name of ENV_NAMES) {
    const value = savedEnv[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  delete (globalThis as { window?: unknown }).window
  vi.useRealTimers()
})

function asFinsourError(error: unknown): FinsourError {
  if (!isFinsourError(error)) throw new Error(`expected a FinsourError, got ${String(error)}`)
  return error
}

/** A custom `fetch` that never answers and ignores its signal. */
function stubborn(): Promise<Response> {
  return new Promise<Response>(() => undefined)
}

describe('a successful POST', () => {
  it('sends the platform headers and a JSON body, and returns the typed response', async () => {
    const h = harness([
      () =>
        successResponse(
          { found: true, registrationNumber: VEHICLE_NUMBER },
          {
            headers: {
              'x-ratelimit-limit': '60',
              'x-ratelimit-remaining': '59',
              'x-ratelimit-reset': '12',
            },
          },
        ),
    ])

    const response = await h.transport.post<{ found: boolean }>(jsonPost())

    expect(response.data).toEqual({ found: true, registrationNumber: VEHICLE_NUMBER })
    expect(response.status).toBe(200)
    expect(response.requestId).toBe('srv-request-0001')
    expect(response.latencyMs).toBe(12)
    expect(response.meta.productSlug).toBe('vehicle/rc')
    expect(response.meta.billing?.chargedMinor).toBe('300')
    expect(response.replayed).toBe(false)
    expect(response.rateLimit).toEqual({ limit: 60, remaining: 59, resetSeconds: 12 })
    expect(response.idempotencyKey).toMatch(/^sdk-[0-9a-f-]{36}$/)
    expect(response.clientRequestId).toMatch(/^req_[0-9a-f]{32}$/)

    expect(h.calls).toHaveLength(1)
    const request = nth(h.calls, 0)
    expect(request.url).toBe(`${BASE_URL}/v1/vehicle/rc`)
    expect(request.method).toBe('POST')
    expect(request.headers.get('X-Api-Key')).toBe(TEST_KEY)
    expect(request.headers.get('FinSour-Version')).toBe('2026-11-01')
    expect(request.headers.get('X-Request-Id')).toBe(response.clientRequestId)
    expect(request.headers.get('Idempotency-Key')).toBe(response.idempotencyKey)
    expect(request.headers.get('User-Agent')).toBe(`finsour-node/${SDK_VERSION}`)
    expect(request.headers.get('Accept')).toBe('application/json')
    expect(request.headers.get('Content-Type')).toBe('application/json')
    expect(JSON.parse(String(request.body))).toEqual({
      input: { registrationNumber: VEHICLE_NUMBER },
    })
  })

  it('takes replayed from the X-Idempotent-Replay header', async () => {
    const h = harness([
      () => successResponse({ found: true }, { headers: { 'x-idempotent-replay': 'true' } }),
    ])
    const response = await h.transport.post(jsonPost())
    expect(response.replayed).toBe(true)
  })

  it('accepts a 202 as a success', async () => {
    const accepted = {
      jobId: 'job-0001',
      status: 'queued',
      pollUrl: '/v1/jobs/job-0001',
      estimatedCompletionMs: 4000,
    }
    const h = harness([() => successResponse(accepted, { status: 202 })])
    const response = await h.transport.post<typeof accepted>(jsonPost())
    expect(response.status).toBe(202)
    expect(response.data.jobId).toBe('job-0001')
  })

  it('has rateLimit null when the headers are absent or partial', async () => {
    const h = harness([
      () => successResponse({ found: true }),
      () => successResponse({ found: true }, { headers: { 'x-ratelimit-limit': '60' } }),
    ])
    expect((await h.transport.post(jsonPost())).rateLimit).toBeNull()
    expect((await h.transport.post(jsonPost())).rateLimit).toBeNull()
  })

  it('builds a minimal meta from the headers when the platform sends none', async () => {
    const h = harness([
      () =>
        readResponse(
          { found: true },
          { 'x-finsour-api-version': '2026-09-01', 'x-idempotent-replay': 'true' },
        ),
    ])
    const response = await h.transport.post(jsonPost())
    expect(response.meta.environment).toBe('sandbox')
    expect(response.meta.idempotentReplay).toBe(true)
    expect(response.replayed).toBe(true)
  })

  it('appends the user agent suffix and uses a caller-chosen API version', async () => {
    const h = harness([() => successResponse()], {
      userAgentSuffix: 'finsour-mcp/0.1.0',
      apiVersion: '2026-10-01',
    })
    await h.transport.post(jsonPost())
    expect(nth(h.calls, 0).headers.get('User-Agent')).toBe(
      `finsour-node/${SDK_VERSION} finsour-mcp/0.1.0`,
    )
    expect(nth(h.calls, 0).headers.get('FinSour-Version')).toBe('2026-10-01')
    expect(h.transport.apiVersion).toBe('2026-10-01')
  })

  it('sends a multipart body with no Content-Type, and builds it again for every attempt', async () => {
    let builds = 0
    const h = harness([
      () => failureResponse(503, 'SERVICE_OVERLOADED', { headers: { 'retry-after': '1' } }),
      () => successResponse({ jobId: 'job-0002' }, { status: 202 }),
    ])
    const response = await h.transport.post({
      path: '/v1/documents/pan-card',
      body: {
        kind: 'multipart',
        build: () => {
          builds += 1
          const form = new FormData()
          form.set('payload', JSON.stringify({ options: {} }))
          form.set('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'doc.pdf')
          return form
        },
      },
    })

    expect(response.status).toBe(202)
    expect(builds).toBe(2)
    expect(h.calls).toHaveLength(2)
    for (const call of h.calls) {
      expect(call.body).toBeInstanceOf(FormData)
      expect(call.headers.has('Content-Type')).toBe(false)
    }
    expect(nth(h.calls, 0).body).not.toBe(nth(h.calls, 1).body)
  })
})

describe('a GET', () => {
  it('sends no idempotency key and returns a read response with no meta', async () => {
    const h = harness([
      () =>
        readResponse(
          { products: [] },
          { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '58', 'x-ratelimit-reset': '9' },
        ),
    ])

    const response = await h.transport.get<{ products: unknown[] }>('/v1/products')

    expect(response.data).toEqual({ products: [] })
    expect(response.requestId).toBe('srv-read-0001')
    expect(response.status).toBe(200)
    expect(response.rateLimit).toEqual({ limit: 60, remaining: 58, resetSeconds: 9 })
    expect(response.clientRequestId).toMatch(/^req_[0-9a-f]{32}$/)
    expect('meta' in response).toBe(false)
    const request = nth(h.calls, 0)
    expect(request.method).toBe('GET')
    expect(request.url).toBe(`${BASE_URL}/v1/products`)
    expect(request.headers.has('Idempotency-Key')).toBe(false)
    expect(request.headers.has('Content-Type')).toBe(false)
    expect(request.body).toBeUndefined()
    expect(request.headers.get('X-Request-Id')).toBe(response.clientRequestId)
  })

  it('keeps the meta of an answer that carries one (a document job poll is the standard envelope)', async () => {
    const h = harness([() => successResponse({ jobId: 'job', status: 'completed' })])

    const response = await h.transport.get<{ status: string }>('/v1/jobs/job')

    expect(response.data.status).toBe('completed')
    expect(response.meta?.productSlug).toBe('vehicle/rc')
  })

  it('sends FinSour-Version 2026-11-01 and the key header on a GET too', async () => {
    const h = harness([() => readResponse({ products: [] })])
    await h.transport.get('/v1/products')
    const request = nth(h.calls, 0)
    expect(request.headers.get('FinSour-Version')).toBe('2026-11-01')
    expect(request.headers.has('X-Api-Key')).toBe(true)
  })

  it('throws a stored failure replayed at its original status like any other error', async () => {
    const h = harness([
      () => failureResponse(422, 'OCR_UNREADABLE', { requestId: 'srv-original-1' }),
    ])
    const error = asFinsourError(await caught(() => h.transport.get('/v1/requests/srv-original-1')))
    expect(error.code).toBe('OCR_UNREADABLE')
    expect(error.name).toBe('DocumentError')
    expect(error.status).toBe(422)
    expect(error.requestId).toBe('srv-original-1')
    expect(error.idempotencyKey).toBeNull()
  })
})

describe('the caller-chosen ids', () => {
  it('sends the caller clientRequestId and keeps it on the response', async () => {
    const h = harness([() => successResponse()])
    const response = await h.transport.post({
      ...jsonPost(),
      options: { clientRequestId: 'order-1234-abcd' },
    })
    expect(nth(h.calls, 0).headers.get('X-Request-Id')).toBe('order-1234-abcd')
    expect(response.clientRequestId).toBe('order-1234-abcd')
  })

  it('refuses a clientRequestId the platform would drop, before any request', async () => {
    const h = harness([() => successResponse()])
    const error = asFinsourError(
      await caught(() =>
        h.transport.post({ ...jsonPost(), options: { clientRequestId: 'has a space' } }),
      ),
    )
    expect(error.code).toBe('INVALID_INPUT')
    expect(error).toBeInstanceOf(InvalidRequestError)
    expect(h.calls).toHaveLength(0)
  })

  it('uses a caller idempotency key as given, underscore and all, and marks it as theirs on the error', async () => {
    const h = harness([() => successResponse()])
    const response = await h.transport.post({
      ...jsonPost(),
      options: { idempotencyKey: 'order_2026.10:13-0001' },
    })
    expect(nth(h.calls, 0).headers.get('Idempotency-Key')).toBe('order_2026.10:13-0001')
    expect(response.idempotencyKey).toBe('order_2026.10:13-0001')
  })

  it.each([
    ['a space', 'has a space 0001'],
    ['fewer than 8 characters', 'short'],
    ['more than 255 characters', 'x'.repeat(256)],
    ['a slash', 'slash/not/allowed'],
  ])('refuses an idempotency key with %s before any request', async (_label, key) => {
    const h = harness([() => successResponse()])
    const error = asFinsourError(
      await caught(() => h.transport.post({ ...jsonPost(), options: { idempotencyKey: key } })),
    )
    expect(error.code).toBe('INVALID_INPUT')
    expect(h.calls).toHaveLength(0)
  })

  it('refuses a timeout or a retry count that makes no sense', async () => {
    const h = harness([() => successResponse()])
    const bad: RequestOptions[] = [
      { timeoutMs: 0 },
      { timeoutMs: Number.NaN },
      { maxRetries: -1 },
      { maxRetries: 1.5 },
    ]
    const thrown = await Promise.all(
      bad.map((options) => caught(() => h.transport.post({ ...jsonPost(), options }))),
    )
    expect(thrown.map((error) => asFinsourError(error).code)).toEqual(
      bad.map(() => 'INVALID_INPUT'),
    )
    expect(h.calls).toHaveLength(0)
  })

  it('refuses a body that cannot be serialised, before any request', async () => {
    const h = harness([() => successResponse()])
    const circular: Record<string, unknown> = {}
    circular.self = circular
    const error = asFinsourError(await caught(() => h.transport.post(jsonPost(circular))))
    expect(error.code).toBe('INVALID_INPUT')
    expect(h.calls).toHaveLength(0)
  })
})

describe('resolving the API key', () => {
  it('throws MISSING_API_KEY when neither the options nor the environment have one', () => {
    const error = asFinsourError(caughtSync(() => createTransport({})))
    expect(error.code).toBe('MISSING_API_KEY')
    expect(error).toBeInstanceOf(AuthenticationError)
    expect(error.status).toBeNull()
  })

  it('reads FINSOUR_API_KEY from the environment', async () => {
    process.env.FINSOUR_API_KEY = LIVE_KEY
    const { fetch, calls } = fakeFetch([() => successResponse()])
    const transport = createTransportForTest({ baseUrl: BASE_URL, fetch }, {})
    await transport.post(jsonPost())
    expect(nth(calls, 0).headers.get('X-Api-Key')).toBe(LIVE_KEY)
    expect(transport.environment).toBe('production')
  })

  it('lets the options win over the environment', () => {
    process.env.FINSOUR_API_KEY = LIVE_KEY
    const transport = createTransport({ apiKey: TEST_KEY, baseUrl: BASE_URL })
    expect(transport.environment).toBe('sandbox')
  })

  it.each([
    ['fs_test_', 'sandbox'],
    ['fs_live_', 'production'],
  ] as const)('derives the environment from the %s prefix alone', (prefix, environment) => {
    const transport = createTransport({ apiKey: `${prefix}${'x'.repeat(20)}`, baseUrl: BASE_URL })
    expect(transport.environment).toBe(environment)
  })

  it.each(['sk_live_abcdefghijklmnop', 'fs_dev_abcdefghijklmnop', 'fs_test_has space', 'nonsense'])(
    'throws MALFORMED_API_KEY for %j and the message does not contain the key',
    (key) => {
      const error = asFinsourError(
        caughtSync(() => createTransport({ apiKey: key, baseUrl: BASE_URL })),
      )
      expect(error.code).toBe('MALFORMED_API_KEY')
      expect(error).toBeInstanceOf(AuthenticationError)
      expect(error.message).not.toContain(key)
      expect(JSON.stringify(error)).not.toContain(key)
    },
  )

  it('trims the whitespace a copied key often carries', () => {
    const transport = createTransport({ apiKey: `${TEST_KEY}\n`, baseUrl: BASE_URL })
    expect(transport.environment).toBe('sandbox')
  })
})

describe('refusing a browser', () => {
  it('throws UNSUPPORTED_RUNTIME when window and window.document exist, even with a valid key', () => {
    ;(globalThis as { window?: unknown }).window = { document: {} }
    const error = asFinsourError(
      caughtSync(() => createTransport({ apiKey: TEST_KEY, baseUrl: BASE_URL })),
    )
    expect(error.code).toBe('UNSUPPORTED_RUNTIME')
    expect(error.message).toMatch(/server-only/)
  })

  it('does not refuse a runtime that merely defines a window global without a document', () => {
    ;(globalThis as { window?: unknown }).window = {}
    expect(() => createTransport({ apiKey: TEST_KEY, baseUrl: BASE_URL })).not.toThrow()
  })
})

describe('the base URL', () => {
  it('defaults to the public gateway, which serves both environments, without a warning', async () => {
    const warnings: string[] = []
    const { fetch, calls } = fakeFetch([() => successResponse(), () => successResponse()])
    const transport = createTransportForTest(
      { apiKey: TEST_KEY, fetch, logger: { warn: (message) => void warnings.push(message) } },
      {},
    )
    await transport.post(jsonPost())
    await transport.post(jsonPost())
    expect(DEFAULT_BASE_URL).toBe('https://gateway.finsour.io')
    expect(nth(calls, 0).url).toBe(`${DEFAULT_BASE_URL}/v1/vehicle/rc`)
    expect(warnings).toHaveLength(0)
  })

  it('uses FINSOUR_BASE_URL when the option is absent, with no warning, and strips a trailing slash', async () => {
    process.env.FINSOUR_BASE_URL = 'https://env.gateway.test///'
    const warnings: string[] = []
    const { fetch, calls } = fakeFetch([() => successResponse()])
    const transport = createTransportForTest(
      { apiKey: TEST_KEY, fetch, logger: { warn: (message) => void warnings.push(message) } },
      {},
    )
    await transport.post(jsonPost())
    expect(nth(calls, 0).url).toBe('https://env.gateway.test/v1/vehicle/rc')
    expect(warnings).toHaveLength(0)
  })

  it('refuses a base URL that is not absolute http(s)', () => {
    const error = asFinsourError(
      caughtSync(() => createTransport({ apiKey: TEST_KEY, baseUrl: 'gateway.test' })),
    )
    expect(error.code).toBe('INVALID_INPUT')
  })
})

describe('an answer that is not the platform envelope', () => {
  it('is RESPONSE_UNREADABLE with the status kept, for an HTML page on a 502', async () => {
    const h = harness([() => htmlResponse(502)])
    const error = asFinsourError(
      await caught(() => h.transport.post({ ...jsonPost(), options: { maxRetries: 0 } })),
    )
    expect(error.code).toBe('RESPONSE_UNREADABLE')
    expect(error).toBeInstanceOf(ConnectionError)
    expect(error.status).toBe(502)
    expect(error.retryable).toBe(true)
    expect(error.idempotencyKey).toMatch(/^sdk-/)
    expect(error.clientRequestId).toMatch(/^req_/)
    expect(error.message).not.toContain('Bad Gateway')
  })

  it.each([
    ['an empty body', ''],
    ['a JSON array', '[]'],
    ['an object with no success flag', '{"data":{}}'],
    ['a truncated body', '{"success":tr'],
  ])('is RESPONSE_UNREADABLE for %s', async (_label, text) => {
    const h = harness([() => new Response(text, { status: 200 })])
    const error = asFinsourError(
      await caught(() => h.transport.post({ ...jsonPost(), options: { maxRetries: 0 } })),
    )
    expect(error.code).toBe('RESPONSE_UNREADABLE')
    expect(error.status).toBe(200)
  })

  it('does not treat a success envelope on an unexpected status as a success', async () => {
    const h = harness([() => successResponse({ found: true }, { status: 201 })])
    const error = asFinsourError(
      await caught(() => h.transport.post({ ...jsonPost(), options: { maxRetries: 0 } })),
    )
    expect(error.code).toBe('RESPONSE_UNREADABLE')
    expect(error.status).toBe(201)
  })
})

describe('timeout, abort and a dead connection', () => {
  it('is CONNECTION_FAILED, with the cause, when fetch throws', async () => {
    const cause = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }),
    })
    const h = harness([cause])
    const error = asFinsourError(
      await caught(() => h.transport.post({ ...jsonPost(), options: { maxRetries: 0 } })),
    )
    expect(error.code).toBe('CONNECTION_FAILED')
    expect(error).toBeInstanceOf(ConnectionError)
    expect(error.status).toBeNull()
    expect(error.retryable).toBe(true)
    expect(error.cause).toBe(cause)
    expect(error.message).toContain('ECONNREFUSED')
    expect(error.idempotencyKey).toMatch(/^sdk-/)
  })

  it('is CLIENT_TIMEOUT when no answer comes within timeoutMs', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const h = harness([hangUntilAborted()], { timeoutMs: 1_000, maxRetries: 0 })
    const settled = h.transport.post(jsonPost()).then(
      () => null,
      (error: unknown) => error,
    )
    await vi.advanceTimersByTimeAsync(999)
    expect(h.calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(2)
    const error = asFinsourError(await settled)
    expect(error.code).toBe('CLIENT_TIMEOUT')
    expect(error).toBeInstanceOf(ConnectionError)
    expect(error.retryable).toBe(true)
    expect(error.status).toBeNull()
    expect(error.message).toContain('1000 ms')
  })

  it('times out a custom fetch that ignores its signal', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const transport = createTransportForTest(
      { apiKey: TEST_KEY, baseUrl: BASE_URL, fetch: stubborn, timeoutMs: 500, maxRetries: 0 },
      {},
    )
    const settled = transport.post(jsonPost()).then(
      () => null,
      (error: unknown) => error,
    )
    await vi.advanceTimersByTimeAsync(600)
    expect(asFinsourError(await settled).code).toBe('CLIENT_TIMEOUT')
  })

  it('is ABORTED when the caller aborts mid-flight, and says so rather than CLIENT_TIMEOUT', async () => {
    const controller = new AbortController()
    const h = harness([hangUntilAborted()])
    const settled = h.transport
      .post({ ...jsonPost(), options: { signal: controller.signal } })
      .then(
        () => null,
        (error: unknown) => error,
      )
    await Promise.resolve()
    controller.abort()
    const error = asFinsourError(await settled)
    expect(error.code).toBe('ABORTED')
    expect(error).toBeInstanceOf(ConnectionError)
    expect(error.retryable).toBe(false)
    expect(h.calls).toHaveLength(1)
    expect(h.sleeps).toEqual([])
  })

  it('is ABORTED before any request when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const h = harness([() => successResponse()])
    const error = asFinsourError(
      await caught(() => h.transport.get('/v1/products', { signal: controller.signal })),
    )
    expect(error.code).toBe('ABORTED')
    expect(h.calls).toHaveLength(0)
  })

  it('leaves no listener on a long-lived caller signal once each call is done', async () => {
    const controller = new AbortController()
    let during = -1
    const h = harness([
      () => {
        during = getEventListeners(controller.signal, 'abort').length
        return successResponse()
      },
      () => successResponse(),
      () => failureResponse(404, 'NOT_FOUND'),
    ])
    const options = { signal: controller.signal }
    await h.transport.post({ ...jsonPost(), options })
    await h.transport.post({ ...jsonPost(), options })
    await caught(() => h.transport.get('/v1/requests/nothing-here', options))
    expect(during).toBe(1)
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
  })
})

describe('deprecation', () => {
  const deprecated = {
    deprecation: 'true',
    sunset: 'Thu, 31 Dec 2026 23:59:59 GMT',
    link: '<https://docs.finsour.test/migrate>; rel="deprecation"',
  }

  it('warns once per process per answering version, with the sunset date and the link', async () => {
    const h = harness([
      () =>
        successResponse({}, { headers: { ...deprecated, 'x-finsour-api-version': '2025-01-01' } }),
      () =>
        successResponse({}, { headers: { ...deprecated, 'x-finsour-api-version': '2025-01-01' } }),
      () =>
        successResponse({}, { headers: { ...deprecated, 'x-finsour-api-version': '2025-02-01' } }),
    ])
    await h.transport.post(jsonPost())
    await h.transport.post(jsonPost())
    expect(h.warnings).toHaveLength(1)
    expect(h.warnings[0]).toContain('2025-01-01')
    expect(h.warnings[0]).toContain('Thu, 31 Dec 2026 23:59:59 GMT')
    expect(h.warnings[0]).toContain('https://docs.finsour.test/migrate')

    await h.transport.post(jsonPost())
    expect(h.warnings).toHaveLength(2)
    expect(h.warnings[1]).toContain('2025-02-01')
  })

  it('warns on an error answer too, and not at all when neither header is present', async () => {
    const h = harness([
      () =>
        failureResponse(404, 'NOT_FOUND', {
          headers: { sunset: deprecated.sunset, 'x-finsour-api-version': '2025-03-01' },
        }),
      () => successResponse(),
    ])
    await caught(() => h.transport.get('/v1/requests/nothing-here'))
    expect(h.warnings).toHaveLength(1)
    await h.transport.post(jsonPost())
    expect(h.warnings).toHaveLength(1)
  })
})

describe('what is never logged', () => {
  it('keeps the key and the input out of every log line, error message and serialised error', async () => {
    const secretInput = { registrationNumber: 'ZZ99ZZ9999' }
    const h = harness([
      () => failureResponse(429, 'RATE_LIMITED', { headers: { 'retry-after': '1' } }),
      () => failureResponse(502, 'OUTCOME_UNCERTAIN'),
    ])
    const error = asFinsourError(
      await caught(() => h.transport.post(jsonPost({ input: secretInput }))),
    )
    const everything = JSON.stringify([h.debugs, h.warnings, error.message, error])
    expect(everything).not.toContain(TEST_KEY)
    expect(everything).not.toContain('ZZ99ZZ9999')
  })
})
