// B3. `POST /v1/documents/{name}`, 22 document APIs: a multipart upload answered `202` with a job.
//
// THE FILE IS READ INTO MEMORY ONCE, BEFORE THE FIRST ATTEMPT. The transport may send the request again (a refused
// call, a lost connection), and a stream or a path cannot be read a second time. So whatever the caller hands over
// becomes one `Uint8Array`, and `RequestBody.build()` makes a NEW `FormData` around it for every attempt. REJECTED:
// handing the transport a `Blob` or a stream to reuse (a consumed stream sends an empty file on the second attempt and
// the platform charges nothing for it but answers with a confusing corrupt-input error), and a lazy read inside
// `build()` (a path could change between attempts, and every retry would re-read the disk).
//
// THE SIZE AND TYPE ARE CHECKED HERE, BEFORE ANYTHING IS SENT. The platform refuses a document over 10 MiB with
// `413 OCR_FILE_TOO_LARGE` after the whole body has crossed the network, and a wrong type with a 4xx; both are
// avoidable. A stream is counted as it is read and cancelled the moment it passes the limit, so an endless stream
// cannot fill memory. The type is read from the file's own first bytes (`%PDF`, `FF D8 FF`, `89 50 4E 47`), never from
// a name or a `Blob.type`, which are whatever the caller's framework guessed. The part is sent with the detected type.
//
// CONSENT. A personal document (a card, a passport, a payslip, a bank statement, a blood test report) needs
// `options.consent`; the generated table's `consentRequired` says which, from the spec's own words. `validateInput` refuses a missing one before the file is read. The consent travels in the
// multipart `payload` part (a JSON string: multipart has no object part) as `{ options: { consent } }`, and the part is
// left out when there are no options at all. `buildRequestBody` is called ONCE, outside `build()`, so `consent.at`
// (filled with the time of the call when the caller gave none) is the same on every attempt.
//
// The JSON body with an `objectKey`, which the spec still lists, is always refused by the platform and is not offered.

import {
  DOCUMENT_MEDIA_TYPES,
  MAX_DOCUMENT_BYTES,
  type AcceptedJob,
  type ConsentInput,
  type DocumentOperationId,
  type DocumentUploadOptions,
  type FileInput,
  type JobHandle,
  type OperationMeta,
  type RequestBody,
  type Transport,
} from '../contract'
import { buildRequestBody } from '../core/body'
import { clientError } from '../core/errors'
import { operationById, operations } from '../generated/operations'
import { validateInput } from '../validate'
import { Job, type JobsResource, type WaitTimers } from './jobs'

export type DocumentMediaType = (typeof DOCUMENT_MEDIA_TYPES)[number]

/** A consent-bound document API's options: the type makes a call without consent a compile error. */
export type ConsentBoundDocumentOptions = DocumentUploadOptions & { readonly consent: ConsentInput }

/** Every upload API in the generated table: the family is `documents`, not a list kept by hand. */
const DOCUMENT_OPERATION_IDS: readonly string[] = operations
  .filter((operation) => operation.mode === 'async-document')
  .map((operation) => operation.id)

/** Always a fresh `ArrayBuffer`, never a view onto the caller's memory or a shared buffer. */
type Bytes = Uint8Array<ArrayBuffer>

function requireOperation(id: Parameters<typeof operationById>[0]): OperationMeta {
  const operation = operationById(id)
  if (operation === undefined) {
    throw clientError('INVALID_INPUT', `Unknown operation ${id}.`)
  }
  return operation
}

/**
 * The document type from the file's first bytes, or `null` when it is none of the three the platform reads.
 * The PNG check is the first four bytes of its eight-byte signature, as the platform's own check is.
 */
export function detectDocumentMediaType(bytes: Uint8Array): DocumentMediaType | null {
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return 'application/pdf'
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png'
  }
  return null
}

function refuseTooLarge(): never {
  throw clientError(
    'INVALID_INPUT',
    `The document is over the ${MAX_DOCUMENT_BYTES}-byte (10 MiB) limit the platform accepts.`,
    { details: { maxBytes: MAX_DOCUMENT_BYTES } },
  )
}

function concatenate(chunks: readonly Uint8Array[], total: number): Bytes {
  const out = new Uint8Array(new ArrayBuffer(total))
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

function copyOf(source: Uint8Array): Bytes {
  return concatenate([source], source.byteLength)
}

function isReadableStream(value: unknown): value is ReadableStream<Uint8Array> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { getReader?: unknown }).getReader === 'function'
  )
}

function isAsyncIterable(value: unknown): value is AsyncIterable<Uint8Array> {
  return typeof value === 'object' && value !== null && Symbol.asyncIterator in value
}

function hasPath(value: unknown): value is { readonly path: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { path?: unknown }).path === 'string'
  )
}

/** A web stream as an async iterable, cancelling it if the consumer stops early (too large, or an error). */
async function* chunksOf(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader()
  try {
    for (;;) {
      // Reading is sequential by design: each chunk decides whether to read the next.
      // oxlint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read()
      if (done) return
      yield value
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

async function collect(source: AsyncIterable<unknown>): Promise<Bytes> {
  const chunks: Uint8Array[] = []
  let total = 0
  for await (const chunk of source) {
    if (!(chunk instanceof Uint8Array)) {
      throw clientError('INVALID_INPUT', 'A document stream must yield Uint8Array chunks.')
    }
    total += chunk.byteLength
    if (total > MAX_DOCUMENT_BYTES) refuseTooLarge()
    chunks.push(chunk)
  }
  return concatenate(chunks, total)
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] ?? ''
}

interface ReadFile {
  readonly bytes: Bytes
  /** Set only for a `{ path }` input: the default filename. */
  readonly pathName: string | undefined
}

async function readFileInput(file: FileInput): Promise<ReadFile> {
  if (file instanceof Blob) {
    if (file.size > MAX_DOCUMENT_BYTES) refuseTooLarge()
    return { bytes: new Uint8Array(await file.arrayBuffer()), pathName: undefined }
  }
  if (file instanceof Uint8Array) {
    if (file.byteLength > MAX_DOCUMENT_BYTES) refuseTooLarge()
    return { bytes: copyOf(file), pathName: undefined }
  }
  if (
    file instanceof ArrayBuffer ||
    Object.prototype.toString.call(file) === '[object ArrayBuffer]'
  ) {
    const buffer = file as ArrayBuffer
    if (buffer.byteLength > MAX_DOCUMENT_BYTES) refuseTooLarge()
    return { bytes: copyOf(new Uint8Array(buffer)), pathName: undefined }
  }
  if (isReadableStream(file)) {
    return { bytes: await collect(chunksOf(file)), pathName: undefined }
  }
  if (isAsyncIterable(file)) {
    return { bytes: await collect(file), pathName: undefined }
  }
  if (hasPath(file)) {
    // Loaded on use: a browser bundle never reaches this branch (the SDK refuses to run there), and a runtime
    // without `node:fs` fails here with a readable error instead of at import time.
    const { readFile, stat } = await import('node:fs/promises')
    const info = await stat(file.path).catch(unreadable)
    if (info.size > MAX_DOCUMENT_BYTES) refuseTooLarge()
    const bytes = await readFile(file.path).catch(unreadable)
    return { bytes: copyOf(bytes), pathName: baseName(file.path) }
  }
  throw clientError(
    'INVALID_INPUT',
    'A document must be a Blob, Uint8Array, ArrayBuffer, ReadableStream, async iterable of Uint8Array, or { path }.',
  )
}

/**
 * A path that cannot be read. The path itself stays out of the message and the details: file names carry people's
 * names. The system's code (`ENOENT`, `EACCES`) is kept, because it says what to fix.
 */
function unreadable(error: unknown): never {
  const code = (error as { code?: unknown } | null)?.code
  throw clientError('INVALID_INPUT', 'The file at the given path could not be read.', {
    cause: error,
    details: { reason: typeof code === 'string' ? code : 'UNKNOWN' },
  })
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value.length === 0 ? undefined : value
}

export interface PreparedFile {
  readonly bytes: Bytes
  readonly mediaType: DocumentMediaType
  readonly filename: string
}

/**
 * Reads a file input once and checks what the platform checks: not empty, within 10 MiB, one of the three types it
 * reads (from the first bytes, never from a name). Shared by a document upload and by a composite that takes a file,
 * so both refuse the same things before anything is sent.
 */
export async function prepareFile(file: FileInput, filename?: string): Promise<PreparedFile> {
  const { bytes, pathName } = await readFileInput(file)
  if (bytes.byteLength === 0) {
    throw clientError('INVALID_INPUT', 'The document is empty.')
  }
  const mediaType = detectDocumentMediaType(bytes)
  if (mediaType === null) {
    throw clientError(
      'INVALID_INPUT',
      `The file is not a type the platform reads. Send one of: ${DOCUMENT_MEDIA_TYPES.join(', ')}.`,
      { details: { accepted: [...DOCUMENT_MEDIA_TYPES] } },
    )
  }
  return { bytes, mediaType, filename: nonEmpty(filename) ?? nonEmpty(pathName) ?? 'document' }
}

export class DocumentsResource {
  private readonly transport: Transport
  private readonly jobs: JobsResource
  private readonly timers: WaitTimers

  /** `timers` is for tests: the jobs this resource hands out sleep through it. */
  constructor(transport: Transport, jobs: JobsResource, timers: WaitTimers = {}) {
    this.transport = transport
    this.jobs = jobs
    this.timers = timers
  }

  /**
   * Uploads one document and returns the job that will read it. Nothing is charged until the job succeeds.
   * `options.consent` is required for the consent-bound document APIs (`consentRequired` in the operation table).
   */
  async upload<T = unknown>(
    operationId: DocumentOperationId,
    file: FileInput,
    options?: DocumentUploadOptions,
  ): Promise<JobHandle<T>> {
    if (!DOCUMENT_OPERATION_IDS.includes(operationId)) {
      throw clientError(
        'INVALID_INPUT',
        `${String(operationId)} is not a document operation. Use one of: ${DOCUMENT_OPERATION_IDS.join(', ')}.`,
      )
    }
    const operation = requireOperation(operationId)
    // The consent check; the input is empty because a document upload has no JSON input.
    validateInput(operation, {}, options)

    const { bytes, mediaType, filename } = await prepareFile(file, options?.filename)

    const requestBody = buildRequestBody(undefined, options)
    const payload = requestBody.options === undefined ? undefined : JSON.stringify(requestBody)

    const body: RequestBody = {
      kind: 'multipart',
      build: () => {
        const form = new FormData()
        form.append('file', new Blob([bytes], { type: mediaType }), filename)
        if (payload !== undefined) form.append('payload', payload)
        return form
      },
    }

    const accepted = await this.transport.post<AcceptedJob>({
      path: operation.path,
      body,
      ...(options === undefined ? {} : { options }),
    })
    // WHAT THE ANSWER IS IS DECIDED BY ITS STATUS, NEVER BY ITS BODY. A replay of an upload that already finished is
    // answered `200` with the stored FINAL result, and that result (`ocr.result.v1`) carries a `jobId` of its own, so
    // "has a job id" cannot tell a job from a finished result: it would wrap the result in a handle whose wait() polls a
    // job that is over. Only a `202` is an acceptance. (The first version of this check tested for `jobId`; a live
    // replay found it.)
    //
    // WHY A `200` IS NOT `RESPONSE_UNREADABLE`: that code means "no usable answer reached us, send the same key again".
    // Here the answer is complete and the platform would only replay it, so a caller (or an assistant) that obeyed the
    // retry advice would re-send this upload for ever. `UPLOAD_ALREADY_COMPLETED` is never retried and says where the
    // result is. `clientError` pins `status` to null for every client code, so the 200 is not repeated in the context.
    const context = {
      requestId: accepted.requestId,
      clientRequestId: accepted.clientRequestId,
      idempotencyKey: accepted.idempotencyKey,
      operationId,
    }
    if (accepted.status === 200) {
      throw clientError(
        'UPLOAD_ALREADY_COMPLETED',
        'This upload already finished: re-sent under the same idempotency key, the platform answered with the stored final result instead of a job. Read it with requests.get(requestId), using the requestId on this error. Do not upload the file again.',
        context,
      )
    }
    const jobId = (accepted.data as Partial<AcceptedJob> | null)?.jobId
    if (accepted.status !== 202 || typeof jobId !== 'string') {
      // A `202` without a job id (or a success status that is neither): whether the upload was taken is not known, and
      // the same key is the safe repeat.
      throw clientError(
        'RESPONSE_UNREADABLE',
        'The platform accepted this upload but its answer carries no job id. Send it again under the same idempotency key.',
        context,
      )
    }
    return new Job<T>(accepted, operationId, this.transport, this.jobs, this.timers)
  }

  /** PAN Card OCR. `POST /v1/documents/pan-card`. Consent is mandatory, so `options` is too. */
  panCard<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.panCard', file, options)
  }

  /** Aadhaar ID OCR. `POST /v1/documents/aadhaar-card`. Consent is mandatory, so `options` is too. */
  aadhaarCard<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.aadhaarCard', file, options)
  }

  /** Vehicle Document OCR. `POST /v1/documents/vehicle-rc`. */
  vehicleRc<T = unknown>(file: FileInput, options?: DocumentUploadOptions): Promise<JobHandle<T>> {
    return this.upload<T>('documents.vehicleRc', file, options)
  }

  /** Driving Licence OCR. `POST /v1/documents/driving-licence`. Consent is mandatory, so `options` is too. */
  drivingLicence<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.drivingLicence', file, options)
  }

  /** Voter ID OCR. `POST /v1/documents/voter-id`. Consent is mandatory, so `options` is too. */
  voterId<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.voterId', file, options)
  }

  /** Passport OCR. `POST /v1/documents/passport`. Consent is mandatory, so `options` is too. */
  passport<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.passport', file, options)
  }

  /** Photo-ID OCR. `POST /v1/documents/photo-id`. Consent is mandatory, so `options` is too. */
  photoId<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.photoId', file, options)
  }

  /** Utility Bill OCR. `POST /v1/documents/utility-bill`. Consent is mandatory, so `options` is too. */
  utilityBill<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.utilityBill', file, options)
  }

  /** Form 16 OCR. `POST /v1/documents/form-16`. Consent is mandatory, so `options` is too. */
  form16<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.form16', file, options)
  }

  /** Apaar Card OCR. `POST /v1/documents/apaar-card`. Consent is mandatory, so `options` is too. */
  apaarCard<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.apaarCard', file, options)
  }

  /** Blood Test Report OCR. `POST /v1/documents/blood-test-report`. Consent is mandatory, so `options` is too. */
  bloodTestReport<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.bloodTestReport', file, options)
  }

  /** Invoice OCR. `POST /v1/documents/invoice`. */
  invoice<T = unknown>(file: FileInput, options?: DocumentUploadOptions): Promise<JobHandle<T>> {
    return this.upload<T>('documents.invoice', file, options)
  }

  /** Receipt OCR. `POST /v1/documents/receipt`. */
  receipt<T = unknown>(file: FileInput, options?: DocumentUploadOptions): Promise<JobHandle<T>> {
    return this.upload<T>('documents.receipt', file, options)
  }

  /** Bank Statement OCR. `POST /v1/documents/bank-statement`. Consent is mandatory, so `options` is too. */
  bankStatement<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.bankStatement', file, options)
  }

  /** Online OCR. `POST /v1/documents/text`. */
  text<T = unknown>(file: FileInput, options?: DocumentUploadOptions): Promise<JobHandle<T>> {
    return this.upload<T>('documents.text', file, options)
  }

  /** e-Invoice OCR. `POST /v1/documents/e-invoice`. */
  eInvoice<T = unknown>(file: FileInput, options?: DocumentUploadOptions): Promise<JobHandle<T>> {
    return this.upload<T>('documents.eInvoice', file, options)
  }

  /** Cheque OCR. `POST /v1/documents/cheque`. Consent is mandatory, so `options` is too. */
  cheque<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.cheque', file, options)
  }

  /** PDF to Excel OCR. `POST /v1/documents/pdf-tables`. */
  pdfTables<T = unknown>(file: FileInput, options?: DocumentUploadOptions): Promise<JobHandle<T>> {
    return this.upload<T>('documents.pdfTables', file, options)
  }

  /** Payslip OCR. `POST /v1/documents/payslip`. Consent is mandatory, so `options` is too. */
  payslip<T = unknown>(
    file: FileInput,
    options: ConsentBoundDocumentOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.payslip', file, options)
  }

  /** GST Certificate OCR. `POST /v1/documents/gst-certificate`. */
  gstCertificate<T = unknown>(
    file: FileInput,
    options?: DocumentUploadOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.gstCertificate', file, options)
  }

  /** MSME Certificate OCR. `POST /v1/documents/msme-certificate`. */
  msmeCertificate<T = unknown>(
    file: FileInput,
    options?: DocumentUploadOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.msmeCertificate', file, options)
  }

  /** Incorporation Certificate OCR. `POST /v1/documents/incorporation-certificate`. */
  incorporationCertificate<T = unknown>(
    file: FileInput,
    options?: DocumentUploadOptions,
  ): Promise<JobHandle<T>> {
    return this.upload<T>('documents.incorporationCertificate', file, options)
  }
}
