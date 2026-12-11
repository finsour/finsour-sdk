// finsour.composite: start (JSON and multipart), wait, the one-time code, cancel. No network: a recording transport.
import { describe, expect, it } from 'vitest'

import type { CompositeOperationId, CompositeRun } from '../../src/contract'
import { operations } from '../../src/generated/operations'
import { CompositeResource } from '../../src/resources/composite'
import {
  FakeTransport,
  fakeClock,
  jsonValueOf,
  multipartOf,
  readResponse,
  response,
} from '../jobs/fake-transport'

const RUN_ID = 'flowrun_01ARZ3NDEKTSV4RRFFQ69G5FAV'
const consent = { obtained: true, purpose: 'kyc', at: '2026-12-10T10:00:00.000Z' } as const
const PDF = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0, 0, 0, 0])

const ACCEPTED = {
  requestId: 'req-composite-0001',
  runId: RUN_ID,
  status: 'processing',
  pollUrl: `/v1/composite-runs/${RUN_ID}`,
} as const

function run(status: CompositeRun['status'], extra: Partial<CompositeRun> = {}): CompositeRun {
  return {
    runId: RUN_ID,
    requestId: ACCEPTED.requestId,
    product: 'composite/vehicle-360',
    status,
    verdict: null,
    checks: {},
    result: null,
    steps: [],
    awaiting: null,
    error: null,
    billing: null,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:01.000Z',
    completedAt: null,
    ...extra,
  }
}

function setup() {
  const transport = new FakeTransport()
  transport.postHandler = () => response(ACCEPTED, { status: 202 })
  const clock = fakeClock()
  return { transport, clock, composite: new CompositeResource(transport, clock) }
}

const compositeOperations = operations.filter((operation) => operation.mode === 'async-composite')

describe('the composite table', () => {
  it('has nine composites, four of them JSON and five with a file', () => {
    expect(compositeOperations).toHaveLength(9)
    expect(compositeOperations.filter((operation) => operation.takesFile)).toHaveLength(5)
  })

  it('has a method for each', () => {
    const { composite } = setup()
    for (const operation of compositeOperations) {
      const name = operation.id.split('.')[1] ?? ''
      expect(typeof (composite as unknown as Record<string, unknown>)[name], name).toBe('function')
    }
  })
})

describe('CompositeResource.start', () => {
  it('posts { input } as JSON to the composite path and returns a handle from the 202', async () => {
    const { transport, composite } = setup()
    const handle = await composite.vehicle360({ registrationNumber: 'MH12AB1234' })

    const request = transport.sentPost(1)
    expect(request.path).toBe('/v1/composite/vehicle-360')
    expect(jsonValueOf(request.body)).toEqual({ input: { registrationNumber: 'MH12AB1234' } })
    expect(handle.runId).toBe(RUN_ID)
    expect(handle.operationId).toBe('composite.vehicle360')
    expect(handle.requestId).toBeDefined()
  })

  it('sends consent in options, and refuses a consent-bound composite without it', async () => {
    const { transport, composite } = setup()
    const input = {
      name: 'Test Person',
      pan: 'ABCZE1234F',
      accountNumber: '10000000001',
      ifsc: 'ZZSB0SANDBX',
    }
    await expect(composite.individualKyc(input, {} as never)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    })
    expect(transport.posts).toHaveLength(0)

    await composite.individualKyc(input, { consent })
    expect(jsonValueOf(transport.sentPost(1).body)).toMatchObject({
      options: { consent: { obtained: true, purpose: 'kyc' } },
    })
  })

  it('sends a file composite as multipart, the payload carrying input and options', async () => {
    const { transport, composite } = setup()
    await composite.panCardVerify(PDF, { pan: 'ABCZE1234F' }, { consent, filename: 'card.pdf' })

    const request = transport.sentPost(1)
    expect(request.path).toBe('/v1/composite/pan-card-verify')
    expect(request.body.kind).toBe('multipart')
    const form = multipartOf(request.body)()
    const part = form.get('file')
    expect(part).toBeInstanceOf(Blob)
    expect((part as File).name).toBe('card.pdf')
    expect((part as Blob).type).toBe('application/pdf')
    expect(JSON.parse(String(form.get('payload')))).toEqual({
      input: { pan: 'ABCZE1234F' },
      options: { consent: { obtained: true, purpose: 'kyc', at: consent.at } },
    })
  })

  it('refuses a file composite with no file, a file where none is taken, and a non-document file', async () => {
    const { transport, composite } = setup()
    await expect(
      composite.start('composite.rcDocumentVerify', {}, undefined),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(
      composite.start('composite.vehicle360', { registrationNumber: 'MH12AB1234' }, undefined, PDF),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(
      composite.rcDocumentVerify(Uint8Array.from([1, 2, 3, 4]), {}),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(transport.posts).toHaveLength(0)
  })

  it('refuses an id that is not a composite', async () => {
    const { transport, composite } = setup()
    await expect(
      composite.start('composite.nope' as CompositeOperationId, {}),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(composite.start('vehicle.rc' as CompositeOperationId, {})).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    })
    expect(transport.posts).toHaveLength(0)
  })

  it('reports a 202 with no run id as unreadable, naming the idempotency key to repeat', async () => {
    const { transport, composite } = setup()
    transport.postHandler = () =>
      response({ requestId: 'x' }, { status: 202, idempotencyKey: 'idem-key-0001' })
    await expect(composite.vehicle360({ registrationNumber: 'MH12AB1234' })).rejects.toMatchObject({
      code: 'RESPONSE_UNREADABLE',
      idempotencyKey: 'idem-key-0001',
    })
  })
})

describe('CompositeRunHandle.wait', () => {
  it('polls the run until it is settled and returns it', async () => {
    const { transport, clock, composite } = setup()
    const handle = await composite.vehicle360({ registrationNumber: 'MH12AB1234' })
    const states = [run('processing'), run('processing'), run('completed', { verdict: 'VERIFIED' })]
    transport.getHandler = (_path, n) => readResponse(states[Math.min(n - 1, 2)])

    const seen: string[] = []
    const result = await handle.wait({ onProgress: (r) => seen.push(r.status) })

    expect(result.data.verdict).toBe('VERIFIED')
    expect(seen).toEqual(['processing', 'processing', 'completed'])
    expect(transport.gets.map((g) => g.path)).toEqual(
      Array.from({ length: 3 }, () => `/v1/composite-runs/${RUN_ID}`),
    )
    expect(clock.sleeps).toEqual([2000, 2000, 3000])
  })

  it('stops at awaiting_otp instead of polling out its timeout', async () => {
    const { transport, composite } = setup()
    const handle = await composite.aadhaarSelfieKyc(
      {
        aadhaarNumber: '222222222222',
        name: 'Test Person',
        dateOfBirth: '1990-01-01',
        gender: 'MALE',
        mobile: '6000000000',
        selfie: 'AAAA',
      },
      { consent },
    )
    transport.getHandler = () =>
      readResponse(
        run('awaiting_otp', {
          awaiting: {
            kind: 'otp',
            maskedMobile: 'XXXXXX0000',
            expiresAt: '2026-12-10T10:10:00.000Z',
            attemptsLeft: 3,
          },
        }),
      )
    const result = await handle.wait()
    expect(result.data.status).toBe('awaiting_otp')
    expect(transport.gets).toHaveLength(1)
  })

  it.each(['failed', 'cancelled', 'expired', 'partial'] as const)(
    'returns a %s run as it is, because the run carries its own error and verdict',
    async (status) => {
      const { transport, composite } = setup()
      const handle = await composite.vehicle360({ registrationNumber: 'MH12AB1234' })
      transport.getHandler = () => readResponse(run(status))
      expect((await handle.wait()).data.status).toBe(status)
    },
  )

  it('gives up with JOB_WAIT_TIMEOUT, naming the run, when it never settles', async () => {
    const { transport, composite } = setup()
    const handle = await composite.vehicle360({ registrationNumber: 'MH12AB1234' })
    transport.getHandler = () => readResponse(run('processing'))
    await expect(handle.wait({ timeoutMs: 3000 })).rejects.toMatchObject({
      code: 'JOB_WAIT_TIMEOUT',
      details: { runId: RUN_ID },
    })
  })

  it('stops with ABORTED when the signal is already aborted, without polling', async () => {
    const { transport, composite } = setup()
    const handle = await composite.vehicle360({ registrationNumber: 'MH12AB1234' })
    const controller = new AbortController()
    controller.abort()
    await expect(handle.wait({ signal: controller.signal })).rejects.toMatchObject({
      code: 'ABORTED',
    })
    expect(transport.gets).toHaveLength(0)
  })
})

describe('composite runs: the one-time code and cancel', () => {
  it('submitOtp posts { otp } to the run, once, and returns the run', async () => {
    const { transport, composite } = setup()
    transport.postHandler = () => response(run('processing'), { status: 202 })

    const answer = await composite.runs.submitOtp(RUN_ID, '123456')

    const request = transport.sentPost(1)
    expect(request.path).toBe(`/v1/composite-runs/${RUN_ID}/otp`)
    expect(jsonValueOf(request.body)).toEqual({ otp: '123456' })
    // A code is single-use and a wrong one spends an attempt: the transport must not send it twice by itself.
    expect(request.options).toMatchObject({ maxRetries: 0 })
    expect(answer.data.status).toBe('processing')
  })

  it.each(['', '123', '123456789', '12a456', 'abcdef'])(
    'refuses the code %j without sending it and without echoing it',
    async (otp) => {
      const { transport, composite } = setup()
      const error = await composite.runs.submitOtp(RUN_ID, otp).catch((e: unknown) => e)
      expect(error).toMatchObject({ code: 'INVALID_INPUT' })
      if (otp !== '') expect((error as Error).message).not.toContain(otp)
      expect(transport.posts).toHaveLength(0)
    },
  )

  it('cancel posts to the cancel path once', async () => {
    const { transport, composite } = setup()
    transport.postHandler = () => response(run('processing'), { status: 202 })
    await composite.runs.cancel(RUN_ID)
    expect(transport.sentPost(1).path).toBe(`/v1/composite-runs/${RUN_ID}/cancel`)
    expect(transport.sentPost(1).options).toMatchObject({ maxRetries: 0 })
  })

  it.each(['nope', '../../v1/account/balance', `${RUN_ID}/otp`])(
    'refuses the run id %j before sending anything',
    async (bad) => {
      const { transport, composite } = setup()
      await expect(composite.runs.get(bad)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
      await expect(composite.runs.cancel(bad)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
      await expect(composite.runs.submitOtp(bad, '123456')).rejects.toMatchObject({
        code: 'INVALID_INPUT',
      })
      expect(transport.gets).toHaveLength(0)
      expect(transport.posts).toHaveLength(0)
    },
  )

  it('the handle forwards the code and the cancel to its own run', async () => {
    const { transport, composite } = setup()
    const handle = await composite.vehicle360({ registrationNumber: 'MH12AB1234' })
    transport.postHandler = () => response(run('processing'), { status: 202 })
    await handle.submitOtp('654321')
    await handle.cancel()
    expect(transport.posts.slice(1).map((p) => p.path)).toEqual([
      `/v1/composite-runs/${RUN_ID}/otp`,
      `/v1/composite-runs/${RUN_ID}/cancel`,
    ])
  })
})
