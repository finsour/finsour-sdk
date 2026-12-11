// The retry loop through the real transport, scripted by a fake `fetch` and an injected `sleep`. Each case names what
// the PLATFORM did (the code), then asserts the three things a retry can get wrong: whether it happened, how long it
// waited, and which idempotency key it carried. The key is the one that can charge a customer twice, so every case
// that retries compares the `Idempotency-Key` header of each attempt, and every case that must not retry asserts the
// number of requests that reached `fetch`.
//
// The rules themselves live in `src/core/retry-policy.ts`; these tests pin that the loop ASKS it and acts on the
// answer, not the table (the table is the orchestrator's to read).
//
// Random jitter is fixed at 0.5, so attempt 1 waits 250 ms and attempt 2 waits 500 ms when the platform names no wait.

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ConnectionError,
  InsufficientBalanceError,
  OutcomeUncertainError,
  RateLimitError,
  ServerError,
  UpstreamError,
  isFinsourError,
  type FinsourError,
} from '../../src/core/errors'
import {
  caught,
  failureResponse,
  harness,
  hangUntilAborted,
  htmlResponse,
  jsonPost,
  nth,
  successResponse,
  readResponse,
  type Harness,
} from './helpers'

afterEach(() => {
  vi.useRealTimers()
})

function asFinsourError(error: unknown): FinsourError {
  if (!isFinsourError(error)) throw new Error(`expected a FinsourError, got ${String(error)}`)
  return error
}

function keys(h: Harness): (string | null)[] {
  return h.calls.map((call) => call.headers.get('Idempotency-Key'))
}

function clientIds(h: Harness): (string | null)[] {
  return h.calls.map((call) => call.headers.get('X-Request-Id'))
}

describe('the same key', () => {
  it('RATE_LIMITED with Retry-After: 2 retries once, after 2000 ms, with the SAME key', async () => {
    const h = harness([
      () =>
        failureResponse(429, 'RATE_LIMITED', { retryable: true, headers: { 'retry-after': '2' } }),
      () => successResponse({ found: true }),
    ])

    const response = await h.transport.post(jsonPost())

    expect(h.calls).toHaveLength(2)
    expect(h.sleeps).toEqual([2000])
    const [first, second] = keys(h)
    expect(first).toMatch(/^sdk-/)
    expect(second).toBe(first)
    expect(response.idempotencyKey).toBe(first)
    // One correlation id for the whole call, so the attempts line up in a log.
    expect(new Set(clientIds(h)).size).toBe(1)
  })

  it('takes the wait from details.retryAfterSeconds when there is no Retry-After header', async () => {
    const h = harness([
      () => failureResponse(429, 'RATE_LIMITED', { details: { retryAfterSeconds: 3 } }),
      () => successResponse(),
    ])
    await h.transport.post(jsonPost())
    expect(h.sleeps).toEqual([3000])
  })

  it('backs off with jitter when the platform names no wait, and grows the ceiling each attempt', async () => {
    const h = harness([
      () => failureResponse(503, 'SERVICE_OVERLOADED'),
      () => failureResponse(503, 'SERVICE_OVERLOADED'),
      () => successResponse(),
    ])
    await h.transport.post(jsonPost())
    expect(h.sleeps).toEqual([250, 500])
    expect(new Set(keys(h)).size).toBe(1)
  })

  it('REQUEST_IN_PROGRESS waits at least a second and keeps the key', async () => {
    const h = harness([() => failureResponse(409, 'REQUEST_IN_PROGRESS'), () => successResponse()])
    await h.transport.post(jsonPost())
    expect(h.sleeps).toEqual([1000])
    expect(new Set(keys(h)).size).toBe(1)
  })

  it('retries a CALLER key on RATE_LIMITED, with that key, unchanged', async () => {
    const h = harness([
      () => failureResponse(429, 'RATE_LIMITED', { headers: { 'retry-after': '1' } }),
      () => successResponse(),
    ])
    const response = await h.transport.post({
      ...jsonPost(),
      options: { idempotencyKey: 'order-2026-10-13-0001' },
    })
    expect(keys(h)).toEqual(['order-2026-10-13-0001', 'order-2026-10-13-0001'])
    expect(response.idempotencyKey).toBe('order-2026-10-13-0001')
  })

  it('CONNECTION_FAILED retries with the same key', async () => {
    const h = harness([new TypeError('fetch failed'), () => successResponse()])
    const response = await h.transport.post(jsonPost())
    expect(h.calls).toHaveLength(2)
    expect(h.sleeps).toEqual([250])
    expect(keys(h)[1]).toBe(keys(h)[0])
    expect(response.status).toBe(200)
  })

  it('CLIENT_TIMEOUT retries with the same key', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const h = harness([hangUntilAborted(), () => successResponse()], { timeoutMs: 1_000 })
    const settled = h.transport.post(jsonPost()).then(
      (response) => response,
      (error: unknown) => error,
    )
    await vi.advanceTimersByTimeAsync(1_001)
    const outcome = await settled
    expect(isFinsourError(outcome)).toBe(false)
    expect(h.calls).toHaveLength(2)
    expect(keys(h)[1]).toBe(keys(h)[0])
  })

  it('an unreadable answer (an HTML 502) retries with the same key and can then succeed', async () => {
    const h = harness([() => htmlResponse(502), () => successResponse()])
    const response = await h.transport.post(jsonPost())
    expect(h.calls).toHaveLength(2)
    expect(keys(h)[1]).toBe(keys(h)[0])
    expect(response.status).toBe(200)
  })

  it('retries a GET on the same rules, with no idempotency key at any attempt', async () => {
    const h = harness([
      () => failureResponse(429, 'RATE_LIMITED', { headers: { 'retry-after': '1' } }),
      () => readResponse({ products: [] }),
    ])
    const response = await h.transport.get('/v1/products')
    expect(h.calls).toHaveLength(2)
    expect(h.sleeps).toEqual([1000])
    expect(keys(h)).toEqual([null, null])
    expect(response.data).toEqual({ products: [] })
  })

  it('gives up after maxRetries and throws the LAST error, unchanged', async () => {
    const h = harness([
      () =>
        failureResponse(429, 'RATE_LIMITED', {
          headers: { 'retry-after': '1' },
          requestId: 'srv-1',
        }),
      () =>
        failureResponse(429, 'RATE_LIMITED', {
          headers: { 'retry-after': '1' },
          requestId: 'srv-2',
        }),
      () =>
        failureResponse(429, 'RATE_LIMITED', {
          headers: { 'retry-after': '1' },
          requestId: 'srv-3',
        }),
    ])
    const error = asFinsourError(await caught(() => h.transport.post(jsonPost())))
    expect(error).toBeInstanceOf(RateLimitError)
    expect(error.code).toBe('RATE_LIMITED')
    expect(error.requestId).toBe('srv-3')
    expect(error.retryAfterSeconds).toBe(1)
    expect(h.calls).toHaveLength(3)
    expect(h.sleeps).toEqual([1000, 1000])
  })
})

describe('a new key, only when the SDK chose the key', () => {
  it('UPSTREAM_TIMEOUT with an SDK key is retried with a DIFFERENT key', async () => {
    const h = harness([() => failureResponse(504, 'UPSTREAM_TIMEOUT'), () => successResponse()])

    const response = await h.transport.post(jsonPost())

    expect(h.calls).toHaveLength(2)
    const [first, second] = keys(h)
    expect(first).toMatch(/^sdk-/)
    expect(second).toMatch(/^sdk-/)
    expect(second).not.toBe(first)
    expect(response.idempotencyKey).toBe(second)
  })

  it.each([
    ['UPSTREAM_TIMEOUT', 504],
    ['NO_PROVIDER_AVAILABLE', 503],
    ['UPSTREAM_UNAVAILABLE', 502],
    ['INTERNAL_ERROR', 500],
  ])(
    '%s (%i) swaps the key too, because the platform stored it as final and released the hold',
    async (code, status) => {
      const h = harness([() => failureResponse(status, code), () => successResponse()])
      await h.transport.post(jsonPost())
      expect(keys(h)[1]).not.toBe(keys(h)[0])
    },
  )

  it('the same failure with a CALLER key is not retried: the error is thrown, key intact', async () => {
    const h = harness([() => failureResponse(504, 'UPSTREAM_TIMEOUT')])
    const error = asFinsourError(
      await caught(() =>
        h.transport.post({ ...jsonPost(), options: { idempotencyKey: 'order-2026-10-13-0002' } }),
      ),
    )
    expect(error).toBeInstanceOf(UpstreamError)
    expect(error.code).toBe('UPSTREAM_TIMEOUT')
    expect(error.idempotencyKey).toBe('order-2026-10-13-0002')
    expect(h.calls).toHaveLength(1)
    expect(h.sleeps).toEqual([])
  })

  it('a swapped key is the one the error carries if the second attempt also fails', async () => {
    const h = harness([
      () => failureResponse(504, 'UPSTREAM_TIMEOUT'),
      () => failureResponse(504, 'UPSTREAM_TIMEOUT'),
      () => failureResponse(504, 'UPSTREAM_TIMEOUT'),
    ])
    const error = asFinsourError(await caught(() => h.transport.post(jsonPost())))
    expect(h.calls).toHaveLength(3)
    expect(new Set(keys(h)).size).toBe(3)
    expect(error.idempotencyKey).toBe(keys(h)[2])
  })
})

describe('never', () => {
  it('OUTCOME_UNCERTAIN is never retried, and the error carries the key and says what to do', async () => {
    const h = harness([
      () =>
        failureResponse(502, 'OUTCOME_UNCERTAIN', {
          message: 'The outcome of the call is not known.',
        }),
    ])

    const error = asFinsourError(await caught(() => h.transport.post(jsonPost())))

    expect(error).toBeInstanceOf(OutcomeUncertainError)
    expect(error.code).toBe('OUTCOME_UNCERTAIN')
    expect(h.calls).toHaveLength(1)
    expect(h.sleeps).toEqual([])
    const key = nth(keys(h), 0)
    expect(error.idempotencyKey).toBe(key)
    expect(error.message).toContain(key ?? '')
    expect(error.message).toContain('may have been carried out')
    expect(error.message).toContain('money is held')
    expect(error.message).toContain('SAME')
    expect(error.message).toContain('may charge twice')
  })

  it('OUTCOME_UNCERTAIN keeps a caller key and still does not retry', async () => {
    const h = harness([() => failureResponse(502, 'OUTCOME_UNCERTAIN')])
    const error = asFinsourError(
      await caught(() =>
        h.transport.post({ ...jsonPost(), options: { idempotencyKey: 'order-2026-10-13-0003' } }),
      ),
    )
    expect(error.idempotencyKey).toBe('order-2026-10-13-0003')
    expect(error.message).toContain('order-2026-10-13-0003')
    expect(h.calls).toHaveLength(1)
  })

  it('SETTLEMENT_PENDING is never retried either', async () => {
    const h = harness([() => failureResponse(409, 'SETTLEMENT_PENDING')])
    const error = asFinsourError(await caught(() => h.transport.post(jsonPost())))
    expect(error).toBeInstanceOf(OutcomeUncertainError)
    expect(h.calls).toHaveLength(1)
  })

  it('INSUFFICIENT_BALANCE is never retried and exposes the amounts as strings', async () => {
    const h = harness([
      () =>
        failureResponse(402, 'INSUFFICIENT_BALANCE', {
          details: { requiredMinor: '30000', availableMinor: '12000', currency: 'INR' },
        }),
    ])
    const error = await caught(() => h.transport.post(jsonPost()))
    expect(error).toBeInstanceOf(InsufficientBalanceError)
    const balance = error as InsufficientBalanceError
    expect(balance.requiredMinor).toBe('30000')
    expect(balance.availableMinor).toBe('12000')
    expect(balance.currency).toBe('INR')
    expect(h.calls).toHaveLength(1)
    expect(h.sleeps).toEqual([])
  })

  it.each([
    ['QUOTA_EXCEEDED', 429],
    ['PRICE_UNAVAILABLE', 409],
    ['VALIDATION_FAILED', 422],
    ['AUTH_KEY_INVALID', 401],
    ['SCOPE_INSUFFICIENT', 403],
    ['IDEMPOTENCY_KEY_REUSED', 409],
    ['DIGILOCKER_CONSENT_PENDING', 409],
    ['SOME_FUTURE_CODE', 418],
  ])('%s (%i) is not retried', async (code, status) => {
    const h = harness([() => failureResponse(status, code, { retryable: true })])
    const error = asFinsourError(await caught(() => h.transport.post(jsonPost())))
    expect(error.code).toBe(code)
    expect(h.calls).toHaveLength(1)
    expect(h.sleeps).toEqual([])
  })

  it('does not retry on the wire retryable flag alone', async () => {
    const h = harness([() => failureResponse(429, 'QUOTA_EXCEEDED', { retryable: true })])
    await caught(() => h.transport.post(jsonPost()))
    expect(h.calls).toHaveLength(1)
  })

  it('MAINTENANCE_MODE with Retry-After: 60 is not retried: the wait is longer than the SDK will hold a call', async () => {
    const h = harness([
      () => failureResponse(503, 'MAINTENANCE_MODE', { headers: { 'retry-after': '60' } }),
    ])
    const error = asFinsourError(await caught(() => h.transport.post(jsonPost())))
    expect(error).toBeInstanceOf(ServerError)
    expect(error.retryAfterSeconds).toBe(60)
    expect(h.calls).toHaveLength(1)
    expect(h.sleeps).toEqual([])
  })

  it('MAINTENANCE_MODE with a short Retry-After is retried with the same key', async () => {
    const h = harness([
      () => failureResponse(503, 'MAINTENANCE_MODE', { headers: { 'retry-after': '5' } }),
      () => successResponse(),
    ])
    await h.transport.post(jsonPost())
    expect(h.sleeps).toEqual([5000])
    expect(keys(h)[1]).toBe(keys(h)[0])
  })

  it('maxRetries: 0 turns retries off for the call', async () => {
    const h = harness([
      () => failureResponse(429, 'RATE_LIMITED', { headers: { 'retry-after': '1' } }),
    ])
    const error = asFinsourError(
      await caught(() => h.transport.post({ ...jsonPost(), options: { maxRetries: 0 } })),
    )
    expect(error.code).toBe('RATE_LIMITED')
    expect(h.calls).toHaveLength(1)
  })

  it('maxRetries: 0 on the transport turns them off for every call, and a call can turn them back on', async () => {
    const off = harness(
      [() => failureResponse(429, 'RATE_LIMITED', { headers: { 'retry-after': '1' } })],
      { maxRetries: 0 },
    )
    await caught(() => off.transport.post(jsonPost()))
    expect(off.calls).toHaveLength(1)

    const on = harness(
      [
        () => failureResponse(429, 'RATE_LIMITED', { headers: { 'retry-after': '1' } }),
        () => successResponse(),
      ],
      { maxRetries: 0 },
    )
    const response = await on.transport.post({ ...jsonPost(), options: { maxRetries: 1 } })
    expect(on.calls).toHaveLength(2)
    expect(response.status).toBe(200)
  })

  it('a GET with maxRetries: 0 is not retried', async () => {
    const h = harness([
      () => failureResponse(429, 'RATE_LIMITED', { headers: { 'retry-after': '1' } }),
    ])
    await caught(() => h.transport.get('/v1/products', { maxRetries: 0 }))
    expect(h.calls).toHaveLength(1)
  })
})

describe('the caller aborts', () => {
  it('during the request: ABORTED, one request, no retry', async () => {
    const controller = new AbortController()
    const h = harness([hangUntilAborted(), () => successResponse()])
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
    expect(h.calls).toHaveLength(1)
    expect(h.sleeps).toEqual([])
  })

  it('while waiting to retry: ABORTED, carrying the key and the failure that caused the wait', async () => {
    const controller = new AbortController()
    const h = harness(
      [
        () => failureResponse(429, 'RATE_LIMITED', { headers: { 'retry-after': '2' } }),
        () => successResponse(),
      ],
      {},
      {
        // A wait that ends only when the signal aborts, as the default sleep does.
        sleep: (ms, signal) =>
          new Promise<void>((_resolve, reject) => {
            signal?.addEventListener(
              'abort',
              () => reject(new Error(`aborted after waiting for ${ms} ms`)),
              {
                once: true,
              },
            )
            queueMicrotask(() => controller.abort())
          }),
      },
    )
    const error = asFinsourError(
      await caught(() =>
        h.transport.post({ ...jsonPost(), options: { signal: controller.signal } }),
      ),
    )
    expect(error.code).toBe('ABORTED')
    expect(error.idempotencyKey).toBe(keys(h)[0])
    expect((error.cause as FinsourError).code).toBe('RATE_LIMITED')
    expect(h.calls).toHaveLength(1)
  })

  it('an abort that lands just as the wait ends sends no further request', async () => {
    const controller = new AbortController()
    const h = harness(
      [
        () => failureResponse(429, 'RATE_LIMITED', { headers: { 'retry-after': '1' } }),
        () => successResponse(),
      ],
      {},
      {
        sleep: async () => {
          controller.abort()
        },
      },
    )
    const error = asFinsourError(
      await caught(() =>
        h.transport.post({ ...jsonPost(), options: { signal: controller.signal } }),
      ),
    )
    expect(error.code).toBe('ABORTED')
    expect(h.calls).toHaveLength(1)
  })
})

describe('what the loop logs', () => {
  it('says the code, the attempt and the delay, and nothing else: no key, no input, no data', async () => {
    const h = harness([
      () => failureResponse(429, 'RATE_LIMITED', { headers: { 'retry-after': '2' } }),
      () => successResponse({ found: true }),
    ])
    await h.transport.post(jsonPost())
    expect(h.debugs).toEqual([
      { message: 'retrying', fields: { code: 'RATE_LIMITED', attempt: 1, delayMs: 2000 } },
    ])
  })
})
