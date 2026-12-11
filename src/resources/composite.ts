// `finsour.composite`: one request that combines several checks and answers with one verdict.
//
//   POST /v1/composite/{name}            starts a run and answers `202` with `{ requestId, runId, status, pollUrl }`
//   GET  /v1/composite-runs/{runId}      the run: `status`, `verdict`, `checks`, `result`, `awaiting`, `billing`
//   POST /v1/composite-runs/{runId}/otp  gives a run that is `awaiting_otp` the code the person read out
//   POST /v1/composite-runs/{runId}/cancel
//
// Nine composites, from the generated table (`mode: 'async-composite'`). Four take JSON (`{ input, options }`), five
// take a file: multipart, with a `file` part and a REQUIRED `payload` part, a JSON string carrying `input` and
// `options` (a document API's payload carries `options` alone). The file is read once and checked exactly as a
// document upload's is (`prepareFile`), so a retry never re-reads a stream.
//
// WHY `wait()` STOPS AT `awaiting_otp`. A run that needs the person's one-time code sits there until someone gives it,
// and that someone is not this loop: the code goes from the person to `submitOtp`, then `wait()` is called again. A
// wait that kept polling would burn its whole timeout on a run that cannot move. `wait()` returns the run in that
// state, with `awaiting.attemptsLeft` and `awaiting.expiresAt` for the caller to act on. It also returns (and does not
// throw) for `failed`, `cancelled` and `expired`, because the run carries its own `error` and `verdict`; a timeout is
// the only thing it throws, and that says this caller stopped waiting, not that the run failed.
//
// THE CODE IS NEVER LOGGED OR ECHOED. `submitOtp` checks the shape (4 to 8 digits, the spec's own pattern) and a
// refusal names the rule, not the value. It is sent with `maxRetries: 0`: a code is single-use, a wrong one costs an
// attempt (`attemptsLeft`), and a transparent retry of an answer that was lost could spend a second attempt.
//
// The two run POSTs are sent with an `Idempotency-Key` header because the transport adds one to every POST; the spec
// says neither takes one ("the answer depends on the run's state, not on the request"), so the header is ignored.
//
// Webhooks (`composite.run.awaiting|completed|failed`) are the platform's alternative to polling; the spec does not
// describe their body, so this SDK does not type them (see src/webhooks).

import type {
  AcceptedCompositeRun,
  CompositeOperationId,
  CompositeRun,
  CompositeRunHandle,
  CompositeStartOptions,
  CompositeWaitOptions,
  ConsentInput,
  FileInput,
  FinsourReadResponse,
  FinsourResponse,
  OperationMeta,
  PostRequest,
  RequestBody,
  RequestOptions,
  Transport,
} from '../contract'
import { buildRequestBody } from '../core/body'
import { clientError } from '../core/errors'
import { operationById, operations } from '../generated/operations'
import type {
  CompositeAadhaarDocumentVerifyInput,
  CompositeAadhaarSelfieKycInput,
  CompositeChequeBankVerifyInput,
  CompositeGstin360Input,
  CompositeGstCertificateVerifyInput,
  CompositeIndividualKycInput,
  CompositePanCardVerifyInput,
  CompositeRcDocumentVerifyInput,
  CompositeVehicle360Input,
} from '../generated/aliases'
import { validateInput } from '../validate'
import { prepareFile } from './documents'
import { defaultSleep, type SleepFn, type WaitTimers } from './jobs'

const DEFAULT_WAIT_TIMEOUT_MS = 120_000
const DEFAULT_POLL_INTERVAL_MS = 2_000
const POLL_INTERVAL_CAP_MS = 5_000
const POLL_BACKOFF_FACTOR = 1.5

/** `flowrun_` and a 26-character ULID, the spec's `runId` pattern. */
const RUN_ID_PATTERN = /^flowrun_[0-9A-HJKMNP-TV-Z]{26}$/
/** `CompositeOtpRequest.otp`: 4 to 8 digits. */
const OTP_PATTERN = /^[0-9]{4,8}$/

const SETTLED_STATES: ReadonlySet<string> = new Set([
  'completed',
  'partial',
  'failed',
  'cancelled',
  'expired',
])

type RunCallOptions = Pick<RequestOptions, 'timeoutMs' | 'signal'>

/** A consent-bound composite's options: the type makes a call without consent a compile error. */
export type ConsentBoundCompositeOptions = CompositeStartOptions & {
  readonly consent: ConsentInput
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function checkRunId(runId: unknown): string {
  if (typeof runId !== 'string' || !RUN_ID_PATTERN.test(runId)) {
    throw clientError(
      'INVALID_INPUT',
      'runId must be the `flowrun_...` id a composite start returned.',
    )
  }
  return runId
}

function runPath(runId: string, suffix = ''): string {
  return `/v1/composite-runs/${encodeURIComponent(checkRunId(runId))}${suffix}`
}

/** Only `signal` and `timeoutMs` are passed on: nothing else applies to a read, an answer or a cancel. */
function callOptions(
  options: RunCallOptions | undefined,
): Pick<RequestOptions, 'timeoutMs' | 'signal' | 'maxRetries'> {
  return {
    maxRetries: 0,
    ...(options?.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options?.signal === undefined ? {} : { signal: options.signal }),
  }
}

export class CompositeRunsResource {
  constructor(private readonly transport: Transport) {}

  /** The run as it stands. A run of another organisation or environment is `404 COMPOSITE_RUN_NOT_FOUND`. */
  async get(
    runId: string,
    options?: Pick<RequestOptions, 'timeoutMs' | 'signal' | 'maxRetries'>,
  ): Promise<FinsourReadResponse<CompositeRun>> {
    const path = runPath(runId)
    return options === undefined
      ? this.transport.get<CompositeRun>(path)
      : this.transport.get<CompositeRun>(path, options)
  }

  /**
   * Gives a run that is `awaiting_otp` the code the person read out. The answer is `202` with the run as it stands;
   * whether the code was accepted shows on the next read. A run that is not waiting is `409 COMPOSITE_RUN_NOT_AWAITING`.
   */
  async submitOtp(
    runId: string,
    otp: string,
    options?: RunCallOptions,
  ): Promise<FinsourReadResponse<CompositeRun>> {
    const path = runPath(runId, '/otp')
    if (typeof otp !== 'string' || !OTP_PATTERN.test(otp)) {
      throw clientError('INVALID_INPUT', 'otp must be the 4 to 8 digit code the person received.')
    }
    return this.transport.post<CompositeRun>({
      path,
      body: { kind: 'json', value: { otp } },
      options: callOptions(options),
    })
  }

  /**
   * Asks a run to stop. `202`, because cancelling is a request before it is a fact: read the run to see it settle. A
   * run that has already finished is `409 COMPOSITE_RUN_TERMINAL`. A cancelled run is not charged.
   */
  async cancel(
    runId: string,
    options?: RunCallOptions,
  ): Promise<FinsourReadResponse<CompositeRun>> {
    const path = runPath(runId, '/cancel')
    return this.transport.post<CompositeRun>({
      path,
      body: { kind: 'json', value: {} },
      options: callOptions(options),
    })
  }
}

export class CompositeRunHandleImpl implements CompositeRunHandle {
  readonly runId: string
  readonly operationId: CompositeOperationId
  readonly requestId: string
  readonly idempotencyKey: string
  readonly accepted: FinsourResponse<AcceptedCompositeRun>

  private readonly runs: CompositeRunsResource
  private readonly sleep: SleepFn
  private readonly now: () => number

  constructor(
    accepted: FinsourResponse<AcceptedCompositeRun>,
    operationId: CompositeOperationId,
    runs: CompositeRunsResource,
    timers: WaitTimers = {},
  ) {
    this.accepted = accepted
    this.runId = accepted.data.runId
    this.operationId = operationId
    this.requestId = accepted.requestId
    this.idempotencyKey = accepted.idempotencyKey
    this.runs = runs
    this.sleep = timers.sleep ?? defaultSleep
    this.now = timers.now ?? (() => Date.now())
  }

  get(): Promise<FinsourReadResponse<CompositeRun>> {
    return this.runs.get(this.runId)
  }

  submitOtp(otp: string, options?: RunCallOptions): Promise<FinsourReadResponse<CompositeRun>> {
    return this.runs.submitOtp(this.runId, otp, options)
  }

  cancel(options?: RunCallOptions): Promise<FinsourReadResponse<CompositeRun>> {
    return this.runs.cancel(this.runId, options)
  }

  async wait(options: CompositeWaitOptions = {}): Promise<FinsourReadResponse<CompositeRun>> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS
    const baseInterval = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    const intervalCap = Math.max(POLL_INTERVAL_CAP_MS, baseInterval)
    const { signal, onProgress } = options
    const deadline = this.now() + timeoutMs
    let delay = baseInterval
    let nextInterval = baseInterval

    for (;;) {
      this.throwIfAborted(signal)
      const sleepMs = Math.min(delay, Math.max(deadline - this.now(), 0))
      if (sleepMs > 0) {
        // oxlint-disable-next-line no-await-in-loop
        await this.sleep(sleepMs, signal)
      }
      this.throwIfAborted(signal)

      // Polling is sequential by design: each answer decides whether there is a next one.
      // oxlint-disable-next-line no-await-in-loop
      const polled = await this.runs.get(this.runId, signal === undefined ? undefined : { signal })
      onProgress?.(polled.data)
      const status = polled.data.status
      if (status === 'awaiting_otp' || SETTLED_STATES.has(status)) return polled

      if (this.now() >= deadline) {
        throw clientError(
          'JOB_WAIT_TIMEOUT',
          `Gave up waiting after ${timeoutMs} ms. The run may still finish: read it again with composite.runs.get(runId), or call wait() again.`,
          { ...this.errorContext(), details: { runId: this.runId, lastStatus: status } },
        )
      }
      delay = nextInterval
      nextInterval = Math.min(nextInterval * POLL_BACKOFF_FACTOR, intervalCap)
    }
  }

  private errorContext() {
    return {
      requestId: this.requestId,
      clientRequestId: this.accepted.clientRequestId,
      idempotencyKey: this.idempotencyKey,
      operationId: this.operationId,
    }
  }

  private throwIfAborted(signal: AbortSignal | undefined): void {
    if (signal?.aborted) {
      throw clientError('ABORTED', 'The wait was aborted by the caller. The run keeps going.', {
        ...this.errorContext(),
        details: { runId: this.runId },
        cause: signal.reason,
      })
    }
  }
}

function requireComposite(id: string): OperationMeta {
  const operation = operationById(id)
  if (operation === undefined || operation.mode !== 'async-composite') {
    const known = operations
      .filter((entry) => entry.mode === 'async-composite')
      .map((entry) => entry.id)
    throw clientError(
      'INVALID_INPUT',
      `${id} is not a composite operation. Use one of: ${known.join(', ')}.`,
    )
  }
  return operation
}

export class CompositeResource {
  /** The three run routes: `get`, `submitOtp`, `cancel`. */
  readonly runs: CompositeRunsResource

  private readonly transport: Transport
  private readonly timers: WaitTimers

  /** `timers` is for tests: the handles this resource hands out sleep through it. */
  constructor(transport: Transport, timers: WaitTimers = {}) {
    this.transport = transport
    this.runs = new CompositeRunsResource(transport)
    this.timers = timers
  }

  /**
   * Starts one composite run and returns its handle at once (`202`). Nothing is charged until the run reaches a verdict.
   * `file` is required exactly when the operation `takesFile`. `options.consent` is required for a consent-bound one.
   * A per-request `webhookUrl` is not supported on a composite, and the SDK never sends one.
   */
  async start(
    operationId: CompositeOperationId,
    input: unknown,
    options?: CompositeStartOptions,
    file?: FileInput,
  ): Promise<CompositeRunHandle> {
    const operation = requireComposite(operationId)
    validateInput(operation, input, options)

    // `buildRequestBody` is called once, outside any attempt, so `consent.at` is the same on every retry.
    const requestBody = buildRequestBody(input, options)
    let body: RequestBody
    if (operation.takesFile) {
      if (file === undefined) {
        throw clientError(
          'INVALID_INPUT',
          `${operationId} takes a file: pass it as the fourth argument.`,
        )
      }
      const { bytes, mediaType, filename } = await prepareFile(file, options?.filename)
      const payload = JSON.stringify(requestBody)
      body = {
        kind: 'multipart',
        build: () => {
          const form = new FormData()
          form.append('file', new Blob([bytes], { type: mediaType }), filename)
          form.append('payload', payload)
          return form
        },
      }
    } else {
      if (file !== undefined) {
        throw clientError('INVALID_INPUT', `${operationId} takes no file.`)
      }
      body = { kind: 'json', value: requestBody }
    }

    const request: PostRequest = {
      path: operation.path,
      body,
      ...(options === undefined ? {} : { options }),
    }
    const accepted = await this.transport.post<AcceptedCompositeRun>(request)
    const data: unknown = accepted.data
    if (accepted.status !== 202 || !isRecord(data) || typeof data.runId !== 'string') {
      // Whether the run was created is not known: the same key is the safe repeat, and replays the same run.
      throw clientError(
        'RESPONSE_UNREADABLE',
        'The platform accepted this request but its answer carries no run id. Send it again under the same idempotency key.',
        {
          requestId: accepted.requestId,
          clientRequestId: accepted.clientRequestId,
          idempotencyKey: accepted.idempotencyKey,
          operationId,
        },
      )
    }
    return new CompositeRunHandleImpl(accepted, operationId, this.runs, this.timers)
  }

  /** Aadhaar Document Verify: an Aadhaar card image, read and compared with the person's e-Aadhaar after a code. */
  aadhaarDocumentVerify(
    file: FileInput,
    input: CompositeAadhaarDocumentVerifyInput,
    options: ConsentBoundCompositeOptions,
  ): Promise<CompositeRunHandle> {
    return this.start('composite.aadhaarDocumentVerify', input, options, file)
  }

  /** RC Document Verify: a registration certificate, read and compared with the registry. */
  rcDocumentVerify(
    file: FileInput,
    input: CompositeRcDocumentVerifyInput,
    options?: CompositeStartOptions,
  ): Promise<CompositeRunHandle> {
    return this.start('composite.rcDocumentVerify', input, options, file)
  }

  /** PAN Card Verify: a PAN card image with the PAN number, compared with the Income Tax record. */
  panCardVerify(
    file: FileInput,
    input: CompositePanCardVerifyInput,
    options: ConsentBoundCompositeOptions,
  ): Promise<CompositeRunHandle> {
    return this.start('composite.panCardVerify', input, options, file)
  }

  /** Vehicle 360: registration, owner and finance, challans and FASTag from one registration number. */
  vehicle360(
    input: CompositeVehicle360Input,
    options?: CompositeStartOptions,
  ): Promise<CompositeRunHandle> {
    return this.start('composite.vehicle360', input, options)
  }

  /** Aadhaar Selfie KYC: a code to the Aadhaar-linked mobile, the e-Aadhaar record, and a selfie match. */
  aadhaarSelfieKyc(
    input: CompositeAadhaarSelfieKycInput,
    options: ConsentBoundCompositeOptions,
  ): Promise<CompositeRunHandle> {
    return this.start('composite.aadhaarSelfieKyc', input, options)
  }

  /** Individual KYC: a PAN and a bank account checked as belonging to the same person and name. */
  individualKyc(
    input: CompositeIndividualKycInput,
    options: ConsentBoundCompositeOptions,
  ): Promise<CompositeRunHandle> {
    return this.start('composite.individualKyc', input, options)
  }

  /** GSTIN 360: a GST registration checked, and every other registration under the same PAN. */
  gstin360(
    input: CompositeGstin360Input,
    options?: CompositeStartOptions,
  ): Promise<CompositeRunHandle> {
    return this.start('composite.gstin360', input, options)
  }

  /** GST Certificate Verify: a certificate, read and compared with the registration at the source. */
  gstCertificateVerify(
    file: FileInput,
    input: CompositeGstCertificateVerifyInput,
    options?: CompositeStartOptions,
  ): Promise<CompositeRunHandle> {
    return this.start('composite.gstCertificateVerify', input, options, file)
  }

  /** Cheque and Bank Account Verify: a cancelled cheque with the account number, read and checked. */
  chequeBankVerify(
    file: FileInput,
    input: CompositeChequeBankVerifyInput,
    options: ConsentBoundCompositeOptions,
  ): Promise<CompositeRunHandle> {
    return this.start('composite.chequeBankVerify', input, options, file)
  }
}
