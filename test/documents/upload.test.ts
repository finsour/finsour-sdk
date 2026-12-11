import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { MAX_DOCUMENT_BYTES, type ConsentInput, type DocumentOperationId } from '../../src/contract'
import { FinsourError } from '../../src/core/errors'
import { DocumentsResource } from '../../src/resources/documents'
import { JobsResource } from '../../src/resources/jobs'
import {
  FakeTransport,
  JOB_ID,
  UPLOAD_KEY,
  UPLOAD_REQUEST_ID,
  acceptedJob,
  fakeClock,
  jobStatus,
  multipartOf,
  readResponse,
  response,
} from '../jobs/fake-transport'

const PDF_HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34] // %PDF-1.4
const JPEG_HEADER = [0xff, 0xd8, 0xff, 0xe0]
const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const consent: ConsentInput = { obtained: true, purpose: 'kyc', at: '2026-10-13T10:00:00.000Z' }

/** A file that starts with `header` and is padded with zeros: enough to be sniffed, nothing like a real document. */
function fileWith(header: readonly number[], total = 64): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(total)
  out.set(header)
  return out
}

function setup() {
  const transport = new FakeTransport()
  transport.postHandler = () => acceptedJob()
  const clock = fakeClock()
  const documents = new DocumentsResource(transport, new JobsResource(transport), clock)
  return { transport, clock, documents }
}

async function readFilePart(form: FormData) {
  const part = form.get('file')
  if (!(part instanceof Blob)) throw new Error('the file part is not a Blob')
  return { name: part.name, type: part.type, bytes: new Uint8Array(await part.arrayBuffer()) }
}

function chunked(bytes: Uint8Array, size: number): Uint8Array[] {
  const chunks: Uint8Array[] = []
  for (let offset = 0; offset < bytes.length; offset += size) {
    chunks.push(bytes.slice(offset, offset + size))
  }
  return chunks
}

async function* asyncChunks(chunks: readonly Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const chunk of chunks) yield chunk
}

/** A stream whose one chunk is text, which a JS caller could hand over by mistake. */
async function* strings(): AsyncGenerator<Uint8Array> {
  yield 'not bytes' as unknown as Uint8Array
}

function arrayBufferOf(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.length)
  new Uint8Array(buffer).set(bytes)
  return buffer
}

function webStream(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  let next = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[next]
      next += 1
      if (chunk === undefined) controller.close()
      else controller.enqueue(chunk)
    },
  })
}

// Compile-time proof, never called: a consent-bound shorthand without consent does not type-check.
export function typeChecks(documents: DocumentsResource, file: Uint8Array): void {
  // @ts-expect-error panCard needs its options, because consent is mandatory
  void documents.panCard(file)
  // @ts-expect-error options without a consent
  void documents.aadhaarCard(file, {})
  // No consent needed for a vehicle RC, so no options are needed.
  void documents.vehicleRc(file)
}

describe('DocumentsResource.upload', () => {
  it('sends a multipart POST to the operation path and returns the job', async () => {
    const { transport, documents } = setup()

    const job = await documents.upload('documents.panCard', fileWith(PDF_HEADER), { consent })

    expect(transport.posts).toHaveLength(1)
    const request = transport.sentPost(1)
    expect(request.path).toBe('/v1/documents/pan-card')
    expect(request.body.kind).toBe('multipart')
    expect(job.jobId).toBe(JOB_ID)
    expect(job.operationId).toBe('documents.panCard')
    expect(job.requestId).toBe(UPLOAD_REQUEST_ID)
    expect(job.idempotencyKey).toBe(UPLOAD_KEY)
  })

  it('passes the call options on to the transport, so its key is the one used', async () => {
    const { transport, documents } = setup()
    await documents.upload('documents.vehicleRc', fileWith(PDF_HEADER), {
      idempotencyKey: 'my-key-0001',
      reference: 'order-17',
    })
    expect(transport.sentPost(1).options).toMatchObject({
      idempotencyKey: 'my-key-0001',
      reference: 'order-17',
    })
  })

  it('hands a job whose wait() sleeps through the injected timers', async () => {
    const { transport, clock, documents } = setup()
    transport.getHandler = () => readResponse(jobStatus('completed', { fields: { ok: true } }))
    const job = await documents.vehicleRc<{ fields: { ok: boolean } }>(fileWith(PDF_HEADER))

    const result = await job.wait()

    expect(result.data.fields.ok).toBe(true)
    // The lean 202 carries no estimate, so the first poll comes after one poll interval.
    expect(clock.sleeps).toEqual([1000])
  })

  it('refuses an operation that is not a document operation', async () => {
    const { transport, documents } = setup()
    await expect(
      documents.upload('documents.nope' as DocumentOperationId, fileWith(PDF_HEADER)),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(transport.posts).toHaveLength(0)
  })

  it('refuses a consent-bound document without consent, before reading or sending anything', async () => {
    const { transport, documents } = setup()
    const error = await documents
      .upload('documents.panCard', fileWith(PDF_HEADER))
      .catch((e: unknown) => e)
    expect(['INVALID_INPUT', 'CONSENT_REQUIRED']).toContain((error as { code?: string }).code)
    expect(transport.posts).toHaveLength(0)
  })

  // The stored FINAL result of an OCR job (`ocr.result.v1`, the documents.* output schema). It has its own `jobId`,
  // which is why the SDK must tell a replay from an acceptance by the HTTP status and not by the presence of a job id.
  const finalResult = {
    schemaVersion: 'ocr.result.v1',
    jobId: JOB_ID,
    productSlug: 'documents/vehicle-rc',
    status: 'SUCCEEDED',
    failureReason: null,
    documentConfidence: 0.97,
    confidenceBand: 'HIGH',
    // A placeholder registration number, not a real vehicle.
    fields: {
      registrationNumber: { value: 'ZZ00ZZ0000', confidence: 0.98, valid: true, masked: false },
    },
    warnings: [],
  }

  it('says UPLOAD_ALREADY_COMPLETED, with the request id, for a replayed finished result', async () => {
    const { transport, documents } = setup()
    // The platform replays the stored FINAL answer once the job has finished: a 200 whose body carries a jobId.
    transport.postHandler = () =>
      response(finalResult, {
        status: 200,
        replayed: true,
        requestId: 'req-original-0001',
        idempotencyKey: 'idem-original-0001',
      })
    const error = await documents.vehicleRc(fileWith(PDF_HEADER)).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(FinsourError)
    expect(error).toMatchObject({
      code: 'UPLOAD_ALREADY_COMPLETED',
      requestId: 'req-original-0001',
      idempotencyKey: 'idem-original-0001',
      operationId: 'documents.vehicleRc',
    })
    // The message names the follow-up, and is not the "send it again" code (that would loop for ever).
    expect((error as Error).message).toContain('requests.get(requestId)')
    expect((error as FinsourError).code).not.toBe('RESPONSE_UNREADABLE')
    expect((error as FinsourError).retryable).toBe(false)
  })

  it('does not wrap a replayed 200 in a job handle, whatever its body holds', async () => {
    const { transport, documents } = setup()
    transport.postHandler = () => response(finalResult, { status: 200, replayed: true })
    const result = await documents.vehicleRc(fileWith(PDF_HEADER)).then(
      (job) => job,
      (e: unknown) => e,
    )
    expect(result).toBeInstanceOf(FinsourError)
    expect(result).not.toHaveProperty('wait')
  })

  it('keeps RESPONSE_UNREADABLE for a 202 whose body has no job id', async () => {
    const { transport, documents } = setup()
    transport.postHandler = () => response({ unexpected: true }, { status: 202 })
    await expect(documents.vehicleRc(fileWith(PDF_HEADER))).rejects.toMatchObject({
      code: 'RESPONSE_UNREADABLE',
    })
  })

  it('treats a 202 with a job id as a job', async () => {
    const { documents } = setup()
    const job = await documents.vehicleRc(fileWith(PDF_HEADER))
    expect(job.jobId).toBe(JOB_ID)
  })

  describe('the shorthands', () => {
    it.each([
      ['panCard', '/v1/documents/pan-card', 'documents.panCard'],
      ['aadhaarCard', '/v1/documents/aadhaar-card', 'documents.aadhaarCard'],
    ] as const)('%s uploads to %s', async (method, path, operationId) => {
      const { transport, documents } = setup()
      const job =
        method === 'panCard'
          ? await documents.panCard(fileWith(PDF_HEADER), { consent })
          : await documents.aadhaarCard(fileWith(PDF_HEADER), { consent })
      expect(transport.sentPost(1).path).toBe(path)
      expect(job.operationId).toBe(operationId)
    })

    it('vehicleRc uploads to its path with no options at all', async () => {
      const { transport, documents } = setup()
      const job = await documents.vehicleRc(fileWith(JPEG_HEADER))
      expect(transport.sentPost(1).path).toBe('/v1/documents/vehicle-rc')
      expect('options' in transport.sentPost(1)).toBe(false)
      expect(job.operationId).toBe('documents.vehicleRc')
    })
  })
})

describe('the multipart body', () => {
  it('builds a NEW FormData on every call, each with its own copy of the file', async () => {
    const { transport, documents } = setup()
    const pdf = fileWith(PDF_HEADER, 200)
    await documents.upload('documents.panCard', pdf, { consent })

    const build = multipartOf(transport.sentPost(1).body)
    const first = build()
    const second = build()

    expect(second).not.toBe(first)
    const firstFile = await readFilePart(first)
    // Reading the first attempt's file leaves the second attempt's intact.
    const secondFile = await readFilePart(second)
    expect(secondFile.bytes).toEqual(firstFile.bytes)
    expect(secondFile.bytes).toEqual(pdf)
  })

  it('does not follow later changes to the caller buffer', async () => {
    const { transport, documents } = setup()
    const pdf = fileWith(PDF_HEADER, 32)
    await documents.upload('documents.vehicleRc', pdf)
    pdf.fill(7)

    const sent = await readFilePart(multipartOf(transport.sentPost(1).body)())
    expect(sent.bytes[0]).toBe(0x25)
  })

  it('sends the file part with the detected type and the default filename', async () => {
    const { transport, documents } = setup()
    await documents.upload('documents.vehicleRc', fileWith(PNG_HEADER))
    const part = await readFilePart(multipartOf(transport.sentPost(1).body)())
    expect(part.type).toBe('image/png')
    expect(part.name).toBe('document')
  })

  it('uses options.filename when given', async () => {
    const { transport, documents } = setup()
    await documents.upload('documents.vehicleRc', fileWith(JPEG_HEADER), {
      filename: 'rc-front.jpg',
    })
    const part = await readFilePart(multipartOf(transport.sentPost(1).body)())
    expect(part).toMatchObject({ name: 'rc-front.jpg', type: 'image/jpeg' })
  })

  it('carries the consent in the payload part, with obtained: true and no input', async () => {
    const { transport, documents } = setup()
    await documents.upload('documents.panCard', fileWith(PDF_HEADER), {
      consent,
      reference: 'order-17',
    })

    const form = multipartOf(transport.sentPost(1).body)()
    const payload = JSON.parse(String(form.get('payload'))) as Record<string, unknown>

    expect(payload).toEqual({
      options: {
        reference: 'order-17',
        consent: { obtained: true, purpose: 'kyc', at: '2026-10-13T10:00:00.000Z' },
      },
    })
    expect(payload).not.toHaveProperty('input')
  })

  it('fills consent.at once, so every attempt sends the same payload', async () => {
    const { transport, documents } = setup()
    await documents.upload('documents.aadhaarCard', fileWith(PDF_HEADER), {
      consent: { obtained: true, purpose: 'kyc' },
    })

    const build = multipartOf(transport.sentPost(1).body)
    const first = String(build().get('payload'))
    const second = String(build().get('payload'))

    expect(second).toBe(first)
    const parsed = JSON.parse(first) as { options: { consent: { obtained: boolean; at: unknown } } }
    expect(parsed.options.consent.obtained).toBe(true)
    expect(typeof parsed.options.consent.at).toBe('string')
  })

  it('leaves the payload part out when there are no options', async () => {
    const { transport, documents } = setup()
    await documents.vehicleRc(fileWith(PDF_HEADER))
    const form = multipartOf(transport.sentPost(1).body)()
    expect(form.get('payload')).toBeNull()
    expect(form.get('file')).not.toBeNull()
  })

  it('sends a reference alone when that is all there is', async () => {
    const { transport, documents } = setup()
    await documents.vehicleRc(fileWith(PDF_HEADER), { reference: 'batch-9' })
    const form = multipartOf(transport.sentPost(1).body)()
    expect(JSON.parse(String(form.get('payload')))).toEqual({ options: { reference: 'batch-9' } })
  })
})

describe('refusals before sending', () => {
  it('refuses a file over 10 MiB, and sends nothing', async () => {
    const { transport, documents } = setup()
    const tooBig = fileWith(PDF_HEADER, MAX_DOCUMENT_BYTES + 1)
    const error = await documents.upload('documents.vehicleRc', tooBig).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'INVALID_INPUT' })
    expect((error as Error).message).toContain('limit')
    expect(transport.posts).toHaveLength(0)
  })

  it('accepts a file of exactly 10 MiB', async () => {
    const { transport, documents } = setup()
    await documents.upload('documents.vehicleRc', fileWith(PDF_HEADER, MAX_DOCUMENT_BYTES))
    expect(transport.posts).toHaveLength(1)
  })

  it('refuses a Blob over the limit', async () => {
    const { transport, documents } = setup()
    const blob = new Blob([fileWith(PDF_HEADER, MAX_DOCUMENT_BYTES + 1)])
    await expect(documents.upload('documents.vehicleRc', blob)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    })
    expect(transport.posts).toHaveLength(0)
  })

  it('stops reading an endless async iterable as soon as it passes the limit', async () => {
    const { transport, documents } = setup()
    const megabyte = fileWith(PDF_HEADER, 1024 * 1024)
    let produced = 0
    let closed = false
    async function* endless(): AsyncGenerator<Uint8Array> {
      try {
        for (;;) {
          produced += 1
          yield megabyte
        }
      } finally {
        closed = true
      }
    }

    await expect(documents.upload('documents.vehicleRc', endless())).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    })

    // 10 MiB is allowed; the 11th chunk crosses the line and ends the read.
    expect(produced).toBe(11)
    expect(closed).toBe(true)
    expect(transport.posts).toHaveLength(0)
  })

  it('cancels an endless web stream once it passes the limit', async () => {
    const { documents } = setup()
    const megabyte = fileWith(PDF_HEADER, 1024 * 1024)
    let produced = 0
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        produced += 1
        controller.enqueue(megabyte)
      },
      cancel() {
        cancelled = true
      },
    })

    await expect(documents.upload('documents.vehicleRc', stream)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    })

    expect(cancelled).toBe(true)
    // The stream may pull a little ahead of the reader, never without bound.
    expect(produced).toBeLessThan(20)
  })

  it.each([
    ['a GIF', Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0])],
    ['plain text', new TextEncoder().encode('hello, this is not a document')],
    ['a truncated JPEG signature', Uint8Array.from([0xff, 0xd8])],
  ])('refuses %s and names the accepted types', async (_label, bytes) => {
    const { transport, documents } = setup()
    const error = await documents.upload('documents.vehicleRc', bytes).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'INVALID_INPUT' })
    expect((error as Error).message).toContain('application/pdf')
    expect((error as Error).message).toContain('image/jpeg')
    expect((error as Error).message).toContain('image/png')
    expect(transport.posts).toHaveLength(0)
  })

  it('refuses an empty file', async () => {
    const { transport, documents } = setup()
    await expect(documents.upload('documents.vehicleRc', new Uint8Array(0))).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    })
    expect(transport.posts).toHaveLength(0)
  })

  it('refuses a type it was not built for', async () => {
    const { documents } = setup()
    await expect(
      documents.upload('documents.vehicleRc', { nope: true } as unknown as Uint8Array),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('refuses a stream chunk that is not bytes', async () => {
    const { documents } = setup()
    await expect(documents.upload('documents.vehicleRc', strings())).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    })
  })
})

describe('reading each kind of FileInput', () => {
  const original = Uint8Array.from({ length: 100 }, (_, i) => PDF_HEADER[i] ?? i)

  it.each([
    ['a Uint8Array', () => original.slice()],
    ['a Buffer', () => Buffer.from(original)],
    ['a Blob', () => new Blob([original])],
    ['an ArrayBuffer', () => arrayBufferOf(original)],
    ['a web ReadableStream', () => webStream(chunked(original, 7))],
    ['an async iterable', () => asyncChunks(chunked(original, 13))],
  ])('reads %s', async (_label, make) => {
    const { transport, documents } = setup()
    await documents.upload('documents.vehicleRc', make())
    const part = await readFilePart(multipartOf(transport.sentPost(1).body)())
    expect(part.type).toBe('application/pdf')
    expect(part.bytes).toEqual(original)
  })
})

describe('reading a path', () => {
  let directory = ''

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'finsour-sdk-docs-'))
  })

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('reads the file, and names the part after the path base name', async () => {
    const { transport, documents } = setup()
    const path = join(directory, 'pan-front.png')
    await writeFile(path, fileWith(PNG_HEADER, 90))

    await documents.upload('documents.vehicleRc', { path })

    const part = await readFilePart(multipartOf(transport.sentPost(1).body)())
    expect(part).toMatchObject({ name: 'pan-front.png', type: 'image/png' })
    expect(part.bytes).toHaveLength(90)
  })

  it('lets options.filename win over the base name', async () => {
    const { transport, documents } = setup()
    const path = join(directory, 'scan0001.pdf')
    await writeFile(path, fileWith(PDF_HEADER))

    await documents.upload('documents.vehicleRc', { path }, { filename: 'rc.pdf' })

    const part = await readFilePart(multipartOf(transport.sentPost(1).body)())
    expect(part.name).toBe('rc.pdf')
  })

  it('refuses a path that cannot be read, without putting the path in the error', async () => {
    const { transport, documents } = setup()
    const path = join(directory, 'does-not-exist.pdf')

    const error = await documents.upload('documents.vehicleRc', { path }).catch((e: unknown) => e)

    expect(error).toMatchObject({ code: 'INVALID_INPUT', details: { reason: 'ENOENT' } })
    expect((error as Error).message).not.toContain('does-not-exist')
    expect(JSON.stringify((error as { details?: unknown }).details)).not.toContain(directory)
    expect(transport.posts).toHaveLength(0)
  })

  it('refuses a file on disk over the limit', async () => {
    const { transport, documents } = setup()
    const path = join(directory, 'huge.pdf')
    await writeFile(path, fileWith(PDF_HEADER, MAX_DOCUMENT_BYTES + 1))

    await expect(documents.upload('documents.vehicleRc', { path })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    })
    expect(transport.posts).toHaveLength(0)
  })
})
