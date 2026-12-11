// Shared test support for `test/core/**`: a fake `fetch` that records what it was sent and answers from a script, the
// two envelope builders, and a harness that wires a transport to injected `sleep` and `random` so no test waits on a
// real timer or depends on real jitter.
//
// The script is strict on purpose: a call past the end of it rejects, so a retry the test did not expect shows up as a
// failure instead of quietly reusing the last answer. A step that must answer more than once is a function, because a
// `Response` body can be read only once.
//
// Every value here is made up. The key is assembled at run time so no secret scanner reads it as one, and the only
// vehicle number is the spec's sandbox example.

import type { FinsourOptions, Logger, Transport } from '../../src/contract'
import { createTransportForTest, type TransportHooks } from '../../src/core/transport'

export const TEST_KEY = `fs_test_${'a'.repeat(18)}_${'b'.repeat(43)}`
export const LIVE_KEY = `fs_live_${'c'.repeat(18)}_${'d'.repeat(43)}`
export const BASE_URL = 'https://gateway.test'
export const VEHICLE_NUMBER = 'MH12AB1234'

export interface RecordedRequest {
  readonly url: string
  readonly method: string
  readonly headers: Headers
  readonly body: unknown
  readonly signal: AbortSignal | null | undefined
}

export type Step = Error | ((request: RecordedRequest) => Response | Promise<Response>)

export type FakeFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export function fakeFetch(steps: readonly Step[]): { fetch: FakeFetch; calls: RecordedRequest[] } {
  const calls: RecordedRequest[] = []
  const fetchImpl: FakeFetch = async (input, init) => {
    const request: RecordedRequest = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: init?.body,
      signal: init?.signal,
    }
    calls.push(request)
    const step = steps[calls.length - 1]
    if (step === undefined)
      throw new Error(`fakeFetch: no scripted answer for call ${calls.length}`)
    if (step instanceof Error) throw step
    return step(request)
  }
  return { fetch: fetchImpl, calls }
}

/** What a real `fetch` rejects with when its signal aborts. */
function abortReason(): Error {
  return Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
}

/** A step that never answers until the request is aborted, then rejects as a real `fetch` does. */
export function hangUntilAborted(): Step {
  return (request) =>
    new Promise<Response>((_resolve, reject) => {
      if (request.signal?.aborted) reject(abortReason())
      request.signal?.addEventListener('abort', () => reject(abortReason()), { once: true })
    })
}

interface SuccessInit {
  readonly status?: number
  readonly headers?: Readonly<Record<string, string>>
  readonly meta?: Readonly<Record<string, unknown>>
}

export function successResponse(data: unknown = { found: true }, init: SuccessInit = {}): Response {
  const body = {
    success: true,
    data,
    requestId: 'srv-request-0001',
    latencyMs: 12,
    meta: {
      productSlug: 'vehicle/rc',
      environment: 'sandbox',
      apiVersion: '2026-09-01',
      idempotentReplay: false,
      billing: { chargedMinor: '300', currency: 'INR', priceVersion: 1, billable: true },
      ...init.meta,
    },
  }
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...init.headers },
  })
}

/** A success envelope with no `meta`, which is what the read routes send. */
export function readResponse(
  data: unknown,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return new Response(
    JSON.stringify({ success: true, data, requestId: 'srv-read-0001', latencyMs: 3 }),
    {
      status: 200,
      headers: { 'content-type': 'application/json', ...headers },
    },
  )
}

interface FailureInit {
  readonly message?: string
  readonly retryable?: boolean
  readonly headers?: Readonly<Record<string, string>>
  readonly details?: Readonly<Record<string, unknown>>
  readonly fields?: Readonly<Record<string, string>>
  readonly requestId?: string
}

export function failureBody(code: string, init: FailureInit = {}): Record<string, unknown> {
  return {
    success: false,
    error: {
      code,
      message: init.message ?? `The platform said ${code}.`,
      retryable: init.retryable ?? false,
      ...(init.fields === undefined ? {} : { fields: init.fields }),
      ...(init.details === undefined ? {} : { details: init.details }),
    },
    requestId: init.requestId ?? 'srv-request-0002',
    latencyMs: 5,
  }
}

export function failureResponse(status: number, code: string, init: FailureInit = {}): Response {
  return new Response(JSON.stringify(failureBody(code, init)), {
    status,
    headers: { 'content-type': 'application/json', ...init.headers },
  })
}

export function htmlResponse(status: number): Response {
  return new Response('<html><body>Bad Gateway</body></html>', {
    status,
    headers: { 'content-type': 'text/html' },
  })
}

/** The `i`-th element, or a thrown error: `noUncheckedIndexedAccess` makes a bare index possibly undefined. */
export function nth<T>(items: readonly T[], index: number): T {
  const item = items[index]
  if (item === undefined)
    throw new Error(`expected an element at index ${index}, found ${items.length} in all`)
  return item
}

export interface Harness {
  readonly transport: Transport
  readonly calls: RecordedRequest[]
  /** Every wait the retry loop asked for, in milliseconds. */
  readonly sleeps: number[]
  readonly warnings: string[]
  readonly debugs: { message: string; fields: unknown }[]
}

export function harness(
  steps: readonly Step[],
  options: FinsourOptions = {},
  hooks: TransportHooks = {},
): Harness {
  const { fetch, calls } = fakeFetch(steps)
  const sleeps: number[] = []
  const warnings: string[] = []
  const debugs: { message: string; fields: unknown }[] = []
  const logger: Logger = {
    warn(message) {
      warnings.push(message)
    },
    debug(message, fields) {
      debugs.push({ message, fields })
    },
  }
  const transport = createTransportForTest(
    { apiKey: TEST_KEY, baseUrl: BASE_URL, fetch, logger, ...options },
    {
      sleep: async (ms) => {
        sleeps.push(ms)
      },
      // 0.5 of the ceiling: attempt 1 waits 250 ms, attempt 2 waits 500 ms.
      random: () => 0.5,
      ...hooks,
    },
  )
  return { transport, calls, sleeps, warnings, debugs }
}

export function jsonPost(value: unknown = { input: { registrationNumber: VEHICLE_NUMBER } }) {
  return { path: '/v1/vehicle/rc', body: { kind: 'json' as const, value } }
}

/** Runs `fn` and returns what it threw, failing the test if it did not throw. */
export async function caught(fn: () => unknown): Promise<unknown> {
  try {
    await fn()
  } catch (error) {
    return error
  }
  throw new Error('expected the call to throw, but it returned')
}

/** Same for a synchronous throw. */
export function caughtSync(fn: () => unknown): unknown {
  try {
    fn()
  } catch (error) {
    return error
  }
  throw new Error('expected the call to throw, but it returned')
}
