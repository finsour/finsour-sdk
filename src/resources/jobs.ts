// B3. `GET /v1/jobs/{jobId}` and the handle an upload returns.
//
// WHY A HANDLE AND NOT A PROMISE. A document upload is answered `202` with a job id, and the answer arrives later:
// seconds in the sandbox, longer in production. The upload call returns a `Job` at once so a caller that keeps the id
// (a queue worker, a webhook-driven flow) can look again with `jobs.get(jobId)` without ever calling `wait()`, and a
// caller that wants the answer calls `wait()`.
//
// THE VERSION. The SDK sends `FinSour-Version: 2026-11-01`, so the `202` is `{ jobId, status: 'queued' }` and a poll's
// `data` is the LEAN result, `{ jobId, status, documentType, confidence, fields, fieldsToReview, failureReason? }`, inside
// the standard envelope (with `meta`). `status` says how far the job got AND how it came out, so there is no stored
// "result" to dig out any more: the poll IS the result. On the default version `2026-09-01` the shapes differ
// (`succeeded`, `result`); a client built with that `apiVersion` is not served by `wait()`.
//
// THE WAIT SCHEDULE. The first poll comes after `estimatedCompletionMs` when the
// platform sends one (capped at 4 s: the estimate is the platform's guess and a wrong high one must not stall the
// caller; the lean `202` carries none, so the first wait is one poll interval), then every `pollIntervalMs` (default
// 1 s) growing by 1.5 and capped at 5 s. REJECTED: a fixed one-second poll, which is a request per second per job
// against the key's rate limit for a wait that can last minutes; and polling at once, which spends the first request
// on an answer that is never ready.
//
// WHAT EACH TERMINAL STATE DOES.
//   completed, needs_review
//              the poll's `data` is the lean result and is handed back as `FinsourResponse<T>.data`, so `job.wait()` and
//              a synchronous call hand back the same shape. `needs_review` is a success that was charged: `fieldsToReview`
//              names what a person should confirm. The poll's `meta` (with the charge) is kept; the idempotency key and
//              the client request id are the UPLOAD's: the polls carry none, and a caller who correlates by them wants
//              the upload's.
//   failed, unreadable
//              not charged. The poll carries `failureReason` and no error. The stored error envelope is re-served by
//              `GET /v1/requests/{requestId}` at its original status, which the transport throws as the right error
//              class, and `wait()` lets that error propagate. REJECTED: building an error from `failureReason`, which
//              names a reason and not the platform's wording, status or `retryable` flag. It is built only if the
//              request record unexpectedly answers instead of throwing (below).
//   expired    nothing processed the job in time. Nothing was charged. `JOB_EXPIRED`.
//   cancelled  `JOB_CANCELLED`, likewise.
//
// A TIMEOUT IS NOT A FAILURE OF THE JOB. `JOB_WAIT_TIMEOUT` says this caller stopped waiting; the job may still finish
// and be charged, and `jobs.get(jobId)` or a new `wait()` still reads it. The error carries the job id for that.
//
// SLEEPING IS INJECTABLE (`WaitTimers`) so the tests run with no real timers: they pass a `sleep` that advances a fake
// clock, and the deadline arithmetic is exercised exactly.

import type {
  AcceptedJob,
  DocumentOperationId,
  ErrorContext,
  FinsourReadResponse,
  FinsourResponse,
  JobHandle,
  JobStatus,
  RequestOptions,
  ResponseMeta,
  Transport,
  WaitOptions,
} from '../contract'
import { clientError, errorFromResponse } from '../core/errors'

const DEFAULT_WAIT_TIMEOUT_MS = 120_000
const DEFAULT_POLL_INTERVAL_MS = 1_000
/** The platform's estimate is a guess; never sit idle longer than this on it. */
const FIRST_WAIT_CAP_MS = 4_000
const POLL_INTERVAL_CAP_MS = 5_000
const POLL_BACKOFF_FACTOR = 1.5

/**
 * Resolves after `ms`, or early when `signal` aborts. It never rejects: the caller checks `signal.aborted` after the
 * sleep and builds the error itself, because only the caller has the context an error should carry.
 */
export type SleepFn = (ms: number, signal?: AbortSignal) => Promise<void>

/** Injected by tests; production code leaves it out. */
export interface WaitTimers {
  readonly sleep?: SleepFn
  /** Milliseconds, any epoch: only differences are read. */
  readonly now?: () => number
}

export const defaultSleep: SleepFn = (ms, signal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    function done(): void {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })

type ReadOptions = Pick<RequestOptions, 'timeoutMs' | 'signal' | 'maxRetries'>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function signalOptions(signal: AbortSignal | undefined): ReadOptions | undefined {
  return signal === undefined ? undefined : { signal }
}

export class JobsResource {
  private readonly transport: Transport

  constructor(transport: Transport) {
    this.transport = transport
  }

  /**
   * One read of a job: the lean result (`status`, `documentType`, `confidence`, `fields`, `fieldsToReview`,
   * `failureReason`). A job id that is no job of this organisation is `404 OCR_JOB_NOT_FOUND`.
   */
  get(jobId: string, options?: ReadOptions): Promise<FinsourReadResponse<JobStatus>> {
    return this.transport.get<JobStatus>(`/v1/jobs/${encodeURIComponent(jobId)}`, options)
  }
}

/**
 * Where a failed job's reason would map to, if the request record did not throw. These are the codes the platform's
 * settlement path writes for each reason (`FAILURE_REASON_TO_EDGE_CODE`); the two reasons that name nothing a customer
 * can act on, and any reason a newer platform adds, are the same "our side" answer every other 5xx gives.
 */
const FAILURE_REASON_CODES: Readonly<Record<string, string>> = {
  DOCUMENT_TYPE_MISMATCH: 'OCR_DOCUMENT_TYPE_MISMATCH',
  TIMEOUT: 'OCR_TIMEOUT',
  UNSUPPORTED_MEDIA_TYPE: 'OCR_UNSUPPORTED_MEDIA_TYPE',
  FILE_TOO_LARGE: 'OCR_FILE_TOO_LARGE',
  INPUT_CORRUPT: 'OCR_INPUT_CORRUPT',
  UNREADABLE_IMAGE: 'OCR_UNREADABLE',
  LOW_CONFIDENCE: 'OCR_LOW_CONFIDENCE',
  PAGE_LIMIT_EXCEEDED: 'OCR_PAGE_LIMIT_EXCEEDED',
}

export class Job<T = unknown> implements JobHandle<T> {
  readonly jobId: string
  readonly operationId: DocumentOperationId
  readonly requestId: string
  readonly idempotencyKey: string
  readonly accepted: FinsourResponse<AcceptedJob>

  private readonly transport: Transport
  private readonly jobs: JobsResource
  private readonly sleep: SleepFn
  private readonly now: () => number

  constructor(
    accepted: FinsourResponse<AcceptedJob>,
    operationId: DocumentOperationId,
    transport: Transport,
    jobs: JobsResource,
    timers: WaitTimers = {},
  ) {
    this.accepted = accepted
    this.jobId = accepted.data.jobId
    this.operationId = operationId
    this.requestId = accepted.requestId
    this.idempotencyKey = accepted.idempotencyKey
    this.transport = transport
    this.jobs = jobs
    this.sleep = timers.sleep ?? defaultSleep
    this.now = timers.now ?? (() => Date.now())
  }

  get(): Promise<FinsourReadResponse<JobStatus>> {
    return this.jobs.get(this.jobId)
  }

  async wait(options: WaitOptions = {}): Promise<FinsourResponse<T>> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS
    const baseInterval = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    // A caller who asks for a slower poll than the cap is not sped up by it.
    const intervalCap = Math.max(POLL_INTERVAL_CAP_MS, baseInterval)
    const { signal, onProgress } = options
    const deadline = this.now() + timeoutMs

    const estimate = this.accepted.data.estimatedCompletionMs
    let delay =
      typeof estimate === 'number' && Number.isFinite(estimate)
        ? Math.min(Math.max(estimate, 0), FIRST_WAIT_CAP_MS)
        : baseInterval
    let nextInterval = baseInterval
    let last: JobStatus | undefined

    for (;;) {
      this.throwIfAborted(signal)
      // Sleep no longer than the time left, then poll once more at the deadline: the answer may have just landed.
      // A zero timeout still polls once.
      const sleepMs = Math.min(delay, Math.max(deadline - this.now(), 0))
      if (sleepMs > 0) {
        // oxlint-disable-next-line no-await-in-loop
        await this.sleep(sleepMs, signal)
      }
      this.throwIfAborted(signal)

      // Polling is sequential by design: each answer decides whether there is a next one.
      // oxlint-disable-next-line no-await-in-loop
      const polled = await this.jobs.get(this.jobId, signalOptions(signal))
      last = polled.data
      onProgress?.(last)

      switch (last.status) {
        case 'completed':
        case 'needs_review':
          return this.unwrapResult(polled)
        case 'failed':
        case 'unreadable':
          // Terminal: this await ends the loop (it throws), so it is never one of many sequential waits.
          // oxlint-disable-next-line no-await-in-loop
          return await this.rethrowStoredFailure(last, signal)
        case 'expired':
          throw clientError(
            'JOB_EXPIRED',
            'The job expired before anything processed it. Nothing was charged.',
            this.errorContext(),
          )
        case 'cancelled':
          throw clientError(
            'JOB_CANCELLED',
            'The job was cancelled before it finished. Nothing was charged.',
            this.errorContext(),
          )
        default:
          // queued, processing, or a state a newer platform adds: keep waiting.
          break
      }

      if (this.now() >= deadline) {
        throw clientError(
          'JOB_WAIT_TIMEOUT',
          `Gave up waiting after ${timeoutMs} ms. The job may still finish: read it again with jobs.get(jobId), or call wait() again.`,
          this.errorContext({ lastStatus: last.status }),
        )
      }
      delay = nextInterval
      nextInterval = Math.min(nextInterval * POLL_BACKOFF_FACTOR, intervalCap)
    }
  }

  /** What every error raised here carries, so a caller can find the upload again: key, request id, operation. */
  private errorContext(extra?: Readonly<Record<string, unknown>>): ErrorContext {
    return {
      requestId: this.requestId,
      clientRequestId: this.accepted.clientRequestId,
      idempotencyKey: this.idempotencyKey,
      operationId: this.operationId,
      details: { jobId: this.jobId, ...extra },
    }
  }

  private throwIfAborted(signal: AbortSignal | undefined): void {
    if (signal?.aborted) {
      throw clientError('ABORTED', 'The wait was aborted by the caller. The job keeps running.', {
        ...this.errorContext(),
        cause: signal.reason,
      })
    }
  }

  private unwrapResult(polled: FinsourReadResponse<JobStatus>): FinsourResponse<T> {
    const result = polled.data
    if (!isRecord(result) || !isRecord(result.fields)) {
      throw clientError(
        'RESPONSE_UNREADABLE',
        'The job finished but its status carries no fields. Read it with requests.get(requestId).',
        this.errorContext(),
      )
    }
    return {
      data: result as unknown as T,
      meta: isRecord(polled.meta) ? (polled.meta as ResponseMeta) : this.accepted.meta,
      requestId: this.requestId,
      clientRequestId: this.accepted.clientRequestId,
      latencyMs: polled.latencyMs,
      status: 200,
      rateLimit: null,
      replayed: false,
      idempotencyKey: this.idempotencyKey,
    }
  }

  /**
   * `GET /v1/requests/{requestId}` re-serves the failed job's stored error at its original status, so the transport
   * throws it and this method never gets past the `await`. If the record answers instead, the platform and the job
   * disagree; say so with the error the job's own reason implies rather than returning a result nobody got.
   */
  private async rethrowStoredFailure(
    status: JobStatus,
    signal: AbortSignal | undefined,
  ): Promise<never> {
    await this.transport.get(
      `/v1/requests/${encodeURIComponent(this.requestId)}`,
      signalOptions(signal),
    )

    const reason = status.failureReason ?? null
    const code = (reason !== null ? FAILURE_REASON_CODES[reason] : undefined) ?? 'INTERNAL_ERROR'
    throw errorFromResponse(
      code === 'INTERNAL_ERROR' ? 500 : 422,
      {
        success: false,
        error: {
          code,
          message: `The job failed${reason === null ? '' : ` (${reason})`}, and its stored error could not be read from the request record.`,
          retryable: false,
        },
        requestId: this.requestId,
        latencyMs: 0,
      },
      this.errorContext({ failureReason: reason }),
    )
  }
}
