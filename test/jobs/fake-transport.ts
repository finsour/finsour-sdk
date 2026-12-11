// Test support for the B3 suites: a `Transport` that records what it is sent and answers from a script, and a fake
// clock whose `sleep` advances time instead of waiting. No network, no real timers. Not a test file (vitest only runs
// `*.test.ts`), so the documents, jobs and DigiLocker suites share it.

import type {
  AcceptedJob,
  Environment,
  FinsourReadResponse,
  FinsourResponse,
  JobState,
  JobStatus,
  Logger,
  PostRequest,
  RequestBody,
  RequestOptions,
  ResponseMeta,
  Transport,
} from '../../src/contract'
import type { WaitTimers } from '../../src/resources/jobs'

export type ReadOptions = Pick<RequestOptions, 'timeoutMs' | 'signal' | 'maxRetries'>

/** Returns the answer, or throws the error the real transport would throw. */
export type PostHandler = (request: PostRequest, callNumber: number) => unknown
export type GetHandler = (path: string, callNumber: number) => unknown

export class FakeTransport implements Transport {
  readonly environment: Environment = 'sandbox'
  readonly apiVersion = '2026-11-01'
  readonly logger: Logger = { warn: () => undefined }

  readonly posts: PostRequest[] = []
  readonly gets: { readonly path: string; readonly options: ReadOptions | undefined }[] = []

  postHandler: PostHandler = () => {
    throw new Error('FakeTransport: no post handler set')
  }
  getHandler: GetHandler = () => {
    throw new Error('FakeTransport: no get handler set')
  }

  async post<T>(request: PostRequest): Promise<FinsourResponse<T>> {
    this.posts.push(request)
    return (await this.postHandler(request, this.posts.length)) as FinsourResponse<T>
  }

  async get<T>(path: string, options?: ReadOptions): Promise<FinsourReadResponse<T>> {
    this.gets.push({ path, options })
    return (await this.getHandler(path, this.gets.length)) as FinsourReadResponse<T>
  }

  /** The request sent by the `n`th post (1-based), or a failure that says what was actually sent. */
  sentPost(n: number): PostRequest {
    const request = this.posts[n - 1]
    if (request === undefined) {
      throw new Error(`FakeTransport: expected post #${n}, only ${this.posts.length} were sent`)
    }
    return request
  }
}

/** The JSON value a `json` body carries. */
export function jsonValueOf(body: RequestBody): unknown {
  if (body.kind !== 'json') throw new Error(`expected a json body, got ${body.kind}`)
  return body.value
}

/** The builder a `multipart` body carries. */
export function multipartOf(body: RequestBody): () => FormData {
  if (body.kind !== 'multipart') throw new Error(`expected a multipart body, got ${body.kind}`)
  return body.build
}

export const JOB_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
export const UPLOAD_REQUEST_ID = 'req-upload-0001'
export const UPLOAD_KEY = 'idem-upload-0001'
export const UPLOAD_CLIENT_ID = 'cli-upload-0001'

export function response<T>(
  data: T,
  overrides: Partial<FinsourResponse<T>> = {},
): FinsourResponse<T> {
  return {
    data,
    meta: {
      productSlug: 'documents/pan-card',
      environment: 'sandbox',
      apiVersion: '2026-09-01',
      idempotentReplay: false,
    },
    requestId: 'req-test-0001',
    clientRequestId: 'cli-test-0001',
    latencyMs: 12,
    status: 200,
    rateLimit: null,
    replayed: false,
    idempotencyKey: 'idem-test-0001',
    ...overrides,
  }
}

export function readResponse<T>(data: T, meta?: ResponseMeta): FinsourReadResponse<T> {
  return {
    data,
    ...(meta === undefined ? {} : { meta }),
    requestId: 'req-poll-0001',
    clientRequestId: 'cli-poll-0001',
    latencyMs: 5,
    status: 200,
    rateLimit: null,
  }
}

/** The `202` an upload is answered with. */
export function acceptedJob(
  data: Partial<AcceptedJob> = {},
  overrides: Partial<FinsourResponse<AcceptedJob>> = {},
): FinsourResponse<AcceptedJob> {
  return response<AcceptedJob>(
    {
      jobId: JOB_ID,
      status: 'queued',
      ...data,
    },
    {
      status: 202,
      requestId: UPLOAD_REQUEST_ID,
      clientRequestId: UPLOAD_CLIENT_ID,
      idempotencyKey: UPLOAD_KEY,
      ...overrides,
    },
  )
}

/** The lean result of a poll (`FinSour-Version: 2026-11-01`): every field key is present, `null` until read. */
export function jobStatus(status: JobState, extra: Partial<JobStatus> = {}): JobStatus {
  return {
    jobId: JOB_ID,
    status,
    documentType: null,
    confidence: null,
    fields: { maskedNumber: null, name: null },
    fieldsToReview: [],
    ...extra,
  }
}

export interface FakeClock extends Required<WaitTimers> {
  /** Every duration the code under test asked to sleep, in order. */
  readonly sleeps: number[]
}

/** Time starts at 0 and moves only when the code under test sleeps. */
export function fakeClock(): FakeClock {
  let current = 0
  const sleeps: number[] = []
  return {
    sleeps,
    now: () => current,
    sleep: async (ms) => {
      sleeps.push(ms)
      current += ms
    },
  }
}
