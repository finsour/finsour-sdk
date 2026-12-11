import { describe, expect, it } from 'vitest'

import type { FinsourReadResponse, JobStatus } from '../../src/contract'
import { DocumentError, WaitTimeoutError } from '../../src/core/errors'
import { Job, JobsResource } from '../../src/resources/jobs'
import {
  FakeTransport,
  JOB_ID,
  UPLOAD_CLIENT_ID,
  UPLOAD_KEY,
  UPLOAD_REQUEST_ID,
  acceptedJob,
  fakeClock,
  jobStatus,
  readResponse,
} from './fake-transport'

// A made-up result shape: the real ones are the generated `*Output` types, which the job does not interpret.
interface FakeCardData {
  readonly status: string
  readonly fields: { readonly maskedNumber: string | null }
  readonly fieldsToReview: readonly string[]
}

/** A finished poll: the lean result, whose `fields` are the API's own. */
const DONE = jobStatus('completed', {
  documentType: 'PAN_CARD',
  confidence: 0.97,
  fields: { maskedNumber: 'AAAXXXXX0A' },
})
const POLL_META = {
  productSlug: 'documents/pan-card',
  environment: 'sandbox',
  apiVersion: '2026-11-01',
  idempotentReplay: false,
  billing: { chargedMinor: '300', currency: 'INR', priceVersion: 3, billable: true },
} as const

function setup(estimatedCompletionMs = 2500) {
  const transport = new FakeTransport()
  const clock = fakeClock()
  const jobs = new JobsResource(transport)
  const accepted = acceptedJob({ estimatedCompletionMs })
  const job = new Job<FakeCardData>(accepted, 'documents.panCard', transport, jobs, clock)
  return { transport, clock, jobs, accepted, job }
}

/** Answers the nth poll with the nth status; the last status repeats. Reads of the request record are not scripted. */
function scriptPolls(transport: FakeTransport, statuses: readonly JobStatus[]): void {
  transport.getHandler = (_path, n) => {
    const status = statuses[Math.min(n - 1, statuses.length - 1)]
    if (status === undefined) throw new Error('scriptPolls needs at least one status')
    return readResponse(status, POLL_META)
  }
}

describe('Job', () => {
  it('carries the upload identifiers', () => {
    const { job, accepted } = setup()
    expect(job.jobId).toBe(JOB_ID)
    expect(job.operationId).toBe('documents.panCard')
    expect(job.requestId).toBe(UPLOAD_REQUEST_ID)
    expect(job.idempotencyKey).toBe(UPLOAD_KEY)
    expect(job.accepted).toBe(accepted)
  })

  it('get() reads the job once, by its id', async () => {
    const { job, transport } = setup()
    scriptPolls(transport, [jobStatus('processing')])
    const read = await job.get()
    expect(read.data.status).toBe('processing')
    expect(transport.gets.map((g) => g.path)).toEqual([`/v1/jobs/${JOB_ID}`])
  })
})

describe('JobsResource', () => {
  it('encodes the job id in the path', async () => {
    const transport = new FakeTransport()
    transport.getHandler = () => readResponse(jobStatus('queued'))
    await new JobsResource(transport).get('a/b c')
    expect(transport.gets[0]?.path).toBe('/v1/jobs/a%2Fb%20c')
  })
})

describe('Job.wait: completed', () => {
  it('waits the estimate, polls with backoff, and hands back the lean result', async () => {
    const { job, transport, clock } = setup(2500)
    scriptPolls(transport, [jobStatus('queued'), jobStatus('processing'), DONE])
    const progress: string[] = []

    const result = await job.wait({ onProgress: (status) => progress.push(status.status) })

    // The estimate first, then the poll interval (1 s) growing by half each time.
    expect(clock.sleeps).toEqual([2500, 1000, 1500])
    expect(progress).toEqual(['queued', 'processing', 'completed'])
    expect(transport.gets.map((g) => g.path)).toEqual(
      Array.from({ length: 3 }, () => `/v1/jobs/${JOB_ID}`),
    )

    // The data is typed as the caller's `T`.
    expect(result.data.status).toBe('completed')
    expect(result.data.fields.maskedNumber).toBe('AAAXXXXX0A')
    // The poll's meta carries the charge.
    expect(result.meta.billing?.chargedMinor).toBe('300')
    // The upload's identifiers, not the poll's.
    expect(result).toMatchObject({
      status: 200,
      replayed: false,
      rateLimit: null,
      requestId: UPLOAD_REQUEST_ID,
      clientRequestId: UPLOAD_CLIENT_ID,
      idempotencyKey: UPLOAD_KEY,
      latencyMs: 5,
    })
  })

  it('falls back to the 202 meta when the poll carries none', async () => {
    const { job, transport, accepted } = setup(0)
    transport.getHandler = () => readResponse(DONE)
    const result = await job.wait()
    expect(result.meta).toBe(accepted.meta)
  })

  it('needs_review is a success that names the fields to confirm', async () => {
    const { job, transport } = setup(0)
    scriptPolls(transport, [
      jobStatus('needs_review', {
        fields: { maskedNumber: 'AAAXXXXX0A' },
        fieldsToReview: ['name'],
      }),
    ])
    const result = await job.wait()
    expect(result.data.fieldsToReview).toEqual(['name'])
    expect(transport.gets).toHaveLength(1)
  })

  it('with no estimate on the 202 (the lean shape) waits one poll interval before the first poll', async () => {
    const transport = new FakeTransport()
    const clock = fakeClock()
    const accepted = acceptedJob()
    const job = new Job<FakeCardData>(
      accepted,
      'documents.panCard',
      transport,
      new JobsResource(transport),
      clock,
    )
    scriptPolls(transport, [jobStatus('processing'), DONE])
    await job.wait()
    expect(clock.sleeps).toEqual([1000, 1000])
  })

  it('caps the first wait at 4 s however high the estimate is', async () => {
    const { job, transport, clock } = setup(60_000)
    scriptPolls(transport, [DONE])
    await job.wait()
    expect(clock.sleeps).toEqual([4000])
  })

  it('does not sleep when the estimate is zero', async () => {
    const { job, transport, clock } = setup(0)
    scriptPolls(transport, [DONE])
    await job.wait()
    expect(clock.sleeps).toEqual([])
  })

  it('grows the poll interval by 1.5 and caps it at 5 s', async () => {
    const { job, transport, clock } = setup(10_000)
    scriptPolls(transport, [...Array.from({ length: 7 }, () => jobStatus('processing')), DONE])
    await job.wait({ timeoutMs: 10_000_000 })
    expect(clock.sleeps).toEqual([4000, 1000, 1500, 2250, 3375, 5000, 5000, 5000])
  })

  it('honours a slower pollIntervalMs than the cap', async () => {
    const { job, transport, clock } = setup(0)
    scriptPolls(transport, [jobStatus('processing'), jobStatus('processing'), DONE])
    await job.wait({ pollIntervalMs: 8000, timeoutMs: 1_000_000 })
    expect(clock.sleeps).toEqual([8000, 8000])
  })

  it('is an error, not a hang, when a finished job carries no fields', async () => {
    const { job, transport } = setup(0)
    scriptPolls(transport, [jobStatus('completed', { fields: null })])
    await expect(job.wait()).rejects.toMatchObject({
      code: 'RESPONSE_UNREADABLE',
      requestId: UPLOAD_REQUEST_ID,
    })
  })
})

describe('Job.wait: failed and unreadable', () => {
  it('reads the request record for an unreadable job too', async () => {
    const { job, transport } = setup(0)
    const stored = new DocumentError('OCR_UNREADABLE', 'The image could not be read.', {
      status: 422,
      requestId: UPLOAD_REQUEST_ID,
    })
    transport.getHandler = (path) => {
      if (path.startsWith('/v1/jobs/')) {
        return readResponse(jobStatus('unreadable', { failureReason: 'UNREADABLE_IMAGE' }))
      }
      throw stored
    }
    await expect(job.wait()).rejects.toBe(stored)
  })

  it.each([
    ['DOCUMENT_TYPE_MISMATCH', 'OCR_DOCUMENT_TYPE_MISMATCH'],
    ['TIMEOUT', 'OCR_TIMEOUT'],
  ] as const)('maps the reason %s to %s', async (reason, code) => {
    const { job, transport } = setup(0)
    transport.getHandler = (path): FinsourReadResponse<unknown> =>
      path.startsWith('/v1/jobs/')
        ? readResponse(jobStatus('failed', { failureReason: reason }))
        : readResponse({})
    await expect(job.wait()).rejects.toMatchObject({ code })
  })

  it('rethrows the stored error that the request record holds', async () => {
    const { job, transport } = setup(0)
    const stored = new DocumentError('OCR_UNREADABLE', 'The image could not be read.', {
      status: 422,
      requestId: UPLOAD_REQUEST_ID,
    })
    transport.getHandler = (path) => {
      if (path.startsWith('/v1/jobs/')) {
        return readResponse(jobStatus('failed', { failureReason: 'UNREADABLE_IMAGE' }))
      }
      throw stored
    }

    await expect(job.wait()).rejects.toBe(stored)
    expect(transport.gets.map((g) => g.path)).toEqual([
      `/v1/jobs/${JOB_ID}`,
      `/v1/requests/${UPLOAD_REQUEST_ID}`,
    ])
  })

  it('builds a document error from the reason if the request record unexpectedly answers', async () => {
    const { job, transport } = setup(0)
    transport.getHandler = (path): FinsourReadResponse<unknown> =>
      path.startsWith('/v1/jobs/')
        ? readResponse(jobStatus('failed', { failureReason: 'UNREADABLE_IMAGE' }))
        : readResponse({})

    const error = await job.wait().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(DocumentError)
    expect(error).toMatchObject({
      code: 'OCR_UNREADABLE',
      requestId: UPLOAD_REQUEST_ID,
      idempotencyKey: UPLOAD_KEY,
      operationId: 'documents.panCard',
    })
  })

  it('maps a reason with no customer-facing code to INTERNAL_ERROR', async () => {
    const { job, transport } = setup(0)
    transport.getHandler = (path): FinsourReadResponse<unknown> =>
      path.startsWith('/v1/jobs/')
        ? readResponse(jobStatus('failed', { failureReason: 'PROCESSING_ERROR' }))
        : readResponse({})
    await expect(job.wait()).rejects.toMatchObject({ code: 'INTERNAL_ERROR' })
  })
})

describe('Job.wait: expired and cancelled', () => {
  it.each([
    ['expired', 'JOB_EXPIRED'],
    ['cancelled', 'JOB_CANCELLED'],
  ] as const)('%s ends in %s, a DocumentError that names the upload', async (state, code) => {
    const { job, transport } = setup(0)
    scriptPolls(transport, [jobStatus(state)])

    const error = await job.wait().catch((e: unknown) => e)

    expect(error).toBeInstanceOf(DocumentError)
    expect(error).toMatchObject({
      code,
      requestId: UPLOAD_REQUEST_ID,
      idempotencyKey: UPLOAD_KEY,
      operationId: 'documents.panCard',
    })
    // Neither state has an error envelope to read.
    expect(transport.gets.map((g) => g.path)).toEqual([`/v1/jobs/${JOB_ID}`])
  })
})

describe('Job.wait: timeout and abort', () => {
  it('gives up with JOB_WAIT_TIMEOUT after a last poll at the deadline', async () => {
    const { job, transport, clock } = setup(2000)
    scriptPolls(transport, [jobStatus('processing')])

    const error = await job.wait({ timeoutMs: 5000 }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(WaitTimeoutError)
    expect(error).toMatchObject({
      code: 'JOB_WAIT_TIMEOUT',
      requestId: UPLOAD_REQUEST_ID,
      idempotencyKey: UPLOAD_KEY,
      operationId: 'documents.panCard',
    })
    // The sleeps shrink to fit: 2000 + 1000 + 1500 + the 500 left.
    expect(clock.sleeps).toEqual([2000, 1000, 1500, 500])
    expect(transport.gets).toHaveLength(4)
  })

  it('still polls once with a zero timeout', async () => {
    const { job, transport, clock } = setup(2500)
    scriptPolls(transport, [jobStatus('processing')])
    await expect(job.wait({ timeoutMs: 0 })).rejects.toMatchObject({ code: 'JOB_WAIT_TIMEOUT' })
    expect(transport.gets).toHaveLength(1)
    expect(clock.sleeps).toEqual([])
  })

  it('returns a result that lands on the final poll instead of timing out', async () => {
    const { job, transport } = setup(2000)
    scriptPolls(transport, [
      jobStatus('processing'),
      jobStatus('processing'),
      jobStatus('processing'),
      DONE,
    ])
    const result = await job.wait({ timeoutMs: 5000 })
    expect(result.data.status).toBe('completed')
  })

  it('stops with ABORTED when the signal aborts between polls', async () => {
    const { job, transport } = setup(0)
    scriptPolls(transport, [jobStatus('processing')])
    const controller = new AbortController()

    const error = await job
      .wait({ signal: controller.signal, onProgress: () => controller.abort() })
      .catch((e: unknown) => e)

    expect(error).toMatchObject({ code: 'ABORTED', requestId: UPLOAD_REQUEST_ID })
    expect(transport.gets).toHaveLength(1)
  })

  it('does not poll at all when the signal is already aborted', async () => {
    const { job, transport } = setup(0)
    const controller = new AbortController()
    controller.abort()
    await expect(job.wait({ signal: controller.signal })).rejects.toMatchObject({ code: 'ABORTED' })
    expect(transport.gets).toHaveLength(0)
  })

  it('passes the signal on to each poll', async () => {
    const { job, transport } = setup(0)
    scriptPolls(transport, [DONE])
    const controller = new AbortController()
    await job.wait({ signal: controller.signal })
    expect(transport.gets[0]?.options).toEqual({ signal: controller.signal })
  })
})
