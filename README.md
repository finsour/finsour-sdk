# @finsour/sdk

The TypeScript SDK for the FinSour verification API. One key and one wallet cover vehicle, identity, business, logistics and banking checks, document reading, and DigiLocker.

```ts
import { Finsour } from '@finsour/sdk'

const finsour = new Finsour() // reads FINSOUR_API_KEY
const response = await finsour.vehicle.rc({ registrationNumber: 'MH12AB1234' })

console.log(response.data.found)
```

## Status

Stable: version `1.0.0`, API version `2026-11-01`. The public API follows Semantic Versioning from here: a breaking change to names or types needs a new major version.

## Install and requirements

```bash
npm install @finsour/sdk
```

- Node 20 or later. The SDK uses the built-in `fetch`, `FormData` and Web Crypto, and has no runtime dependencies.
- ESM and CommonJS are both supported.
- **Server-only.** The platform refuses an API key sent from a browser, and the SDK refuses to start where `window` exists (`UNSUPPORTED_RUNTIME`). Keep the key on your backend.

## Quickstart

Create a sandbox key (it starts with `fs_test_`) in the FinSour console and set it in your shell. Never write a key in code.

```bash
export FINSOUR_API_KEY='<your sandbox key>'
```

```ts
import { Finsour } from '@finsour/sdk'

const finsour = new Finsour() // reads FINSOUR_API_KEY

const response = await finsour.vehicle.rc({ registrationNumber: 'MH12AB1234' })

if (response.data.found) {
  console.log('Registration status:', response.data.registration?.status)
} else {
  // Not an error: the call worked and the source holds no record.
  console.log('No record for that registration number.')
}

console.log('Request id:', response.requestId)
```

`found: false` is an HTTP 200, not an error, and every other field is `null`. An error is thrown only when the call itself failed.

## Keys and environments

- `fs_test_...` is a **sandbox** key. Calls are paid from test credit, never rupees.
- `fs_live_...` is a **production** key. Calls are charged at your price.
- Both call the same host. The key's prefix picks the environment, and `finsour.environment` is `'sandbox'` or `'production'`.
- The base URL defaults to `https://gateway.finsour.io`. Set `baseUrl` or the `FINSOUR_BASE_URL` environment variable to choose another host yourself.
- A missing key raises `MISSING_API_KEY`. A key without one of the two prefixes raises `MALFORMED_API_KEY`. Neither message ever contains the key.

Client options, all optional:

```ts
const finsour = new Finsour({
  baseUrl: 'https://gateway.finsour.io',
  timeoutMs: 30_000,
  maxRetries: 2,
})
```

- `apiKey`: defaults to `FINSOUR_API_KEY`. It is never logged.
- `baseUrl`: defaults to `FINSOUR_BASE_URL`, then `https://gateway.finsour.io`.
- `apiVersion`: defaults to `2026-11-01`.
- `timeoutMs`: per attempt. Defaults to 30 000.
- `maxRetries`: retries after the first attempt. Defaults to 2. Use 0 to turn retries off.
- `fetch`: defaults to the global `fetch`.
- `logger`: see Logging.
- `userAgentSuffix`: added to the `User-Agent` header.

Every call also takes options as its last argument:

- `idempotencyKey`: see Idempotency and retries.
- `reference`: your own label, up to 128 characters. It comes back as `meta.reference`.
- `consent`: see Consent.
- `timeoutMs`, `maxRetries`: override the client's values for this call.
- `signal`: an `AbortSignal` to cancel the call.
- `clientRequestId`: your own correlation id (8 to 64 characters of letters, digits, `_` and `-`). The SDK makes one when you do not.

Every answer is a `FinsourResponse<T>`: `data`, `meta`, `requestId`, `clientRequestId`, `latencyMs`, `status`, `rateLimit`, `replayed` and `idempotencyKey`.

## Every API

Methods are on the `finsour` client. Each takes `(input, options?)`. The APIs marked `yes` need `options.consent`. Every API has `<Name>Input` and `<Name>Output` types, for example `VehicleRcInput` and `VehicleRcOutput`.

| Family    | Method                         | API                      | Consent        |
| --------- | ------------------------------ | ------------------------ | -------------- |
| vehicle   | `vehicle.rc`                   | Vehicle RC               | no             |
| vehicle   | `vehicle.rcAdvance`            | RC Advance               | no             |
| vehicle   | `vehicle.owner`                | Vehicle Ownership        | no             |
| vehicle   | `vehicle.ownerMobile`          | RC to Mobile             | yes            |
| vehicle   | `vehicle.rcByMobile`           | Mobile to RC             | yes            |
| vehicle   | `vehicle.challans`             | Vehicle Challans         | no             |
| vehicle   | `vehicle.fastagDetails`        | FASTag Details           | no             |
| vehicle   | `vehicle.fastagTransactions`   | FASTag Transactions      | no             |
| identity  | `identity.drivingLicence`      | Driving Licence          | no             |
| identity  | `identity.pan`                 | PAN                      | yes            |
| identity  | `identity.digilocker.start`    | DigiLocker: Start        | yes            |
| identity  | `session.verifyOtp`            | DigiLocker: Verify Code  | no             |
| identity  | `session.aadhaar`              | DigiLocker: Aadhaar      | no             |
| identity  | `session.pan`                  | DigiLocker: PAN          | yes            |
| business  | `business.gstin`               | GSTIN                    | no             |
| business  | `business.companyProfile`      | Company Profile          | no             |
| business  | `business.companyDirectors`    | Company Directors        | no             |
| business  | `business.directorProfile`     | Director Profile         | no             |
| business  | `business.udyam`               | Udyam                    | no             |
| logistics | `logistics.tollPlazaRates`     | Toll Plaza Rates         | no             |
| logistics | `logistics.ewayBill`           | e-Way Bill               | no             |
| banking   | `banking.bankAccountPennyDrop` | Bank Account Penny Drop  | no             |
| banking   | `banking.bankAccount`          | Bank Account             | no             |
| banking   | `banking.bankAccountByMobile`  | Mobile to Account Lookup | yes            |
| banking   | `banking.vpa`                  | UPI VPA                  | yes            |
| banking   | `banking.vpaByMobile`          | Mobile to VPA            | yes            |
| banking   | `banking.panBankLink`          | PAN Account Linkage      | yes            |
| documents | `documents.*` (22)             | Document readers         | see Documents  |
| composite | `composite.*` (9)              | Multi-step verifications | see Composites |

- The catalogue has 81 APIs: 46 synchronous, 4 DigiLocker steps, 22 document readers and 9 composites. The tables here list a few of each family; `operations` (exported) lists all of them, with their schemas. Newer methods, all on the same resources: `identity.drivingLicenceAdvance`, `voterId`, `faceMatch`, `panAdvance`, `panProfile`, `emailStart`, `emailVerifyOtp`, `idCardFields`, `digitalAge`, `faceCrop`, `panBasicLink`, `panBasic`, `dlDigilockerLink`, `dlDigilocker`; `business.gstinLite`, `udyamAdvance`, `gstinByPan`, `gstinAdvance`, `fssai`; `banking.ifsc`, `cheque`; `legal.aadhaarEsign`, `aadhaarEsignStatus`.
- `session.` methods are called on the object that `identity.digilocker.start` returns. See DigiLocker.
- `vehicle.fastagDetails` takes exactly one of `registrationNumber` or `tagId`. `vehicle.fastagTransactions` takes exactly one of `registrationNumber` or `chassisNumber`. `logistics.tollPlazaRates` takes exactly one of `tollPlazaCode`, `tollPlazaName` or `state`. The SDK refuses anything else with `INVALID_INPUT` before it sends.
- `banking.bankAccountPennyDrop` sends a small test deposit (₹1) to the account. `banking.bankAccount` moves no money.
- `documents.*` upload a file and return a job. See Documents.

Reads, which need no idempotency key:

- `finsour.products.list()`: the APIs this key may call, with the price for your organisation.
- `finsour.account.balance()`: the wallet in this key's environment. The key needs the `account:read` scope, or the call fails with `SCOPE_INSUFFICIENT`.
- `finsour.requests.get(requestId)`: the stored answer to an earlier call. A call that failed is read back as the same error.
- `finsour.jobs.get(jobId)`: one read of a document job.

A program that picks the API by name can call `finsour.call('vehicle.rc', input, options)`. It runs the same checks as the typed method. The generated table is exported as `operations` and `operationById`.

## Consent

Twelve APIs need the person's consent. The type requires it, so TypeScript will not compile a call without it. A JavaScript caller gets `INVALID_INPUT` before anything is sent.

```ts
const response = await finsour.identity.pan(
  { pan: 'ABCZE1234F' },
  { consent: { obtained: true, purpose: 'kyc' } },
)
```

- `obtained: true` is **your** statement that the person agreed. The SDK never writes it for you, and the type admits only the literal `true`. Set it after the person has agreed.
- `purpose` says why you are checking. It is 1 to 64 characters.
- `at` is the time the person agreed, as an ISO 8601 string. It defaults to the time of the call. Pass it when you recorded the consent earlier.

Keep your own record of each consent. The SDK passes your statement on; it cannot check it.

## Idempotency and retries

Every POST carries an `Idempotency-Key`. The SDK makes one (`sdk-` and a random UUID) when you do not, and keeps it across that call's retries.

Pass your own to make a call safe to repeat from your side:

```ts
const response = await finsour.vehicle.rc(
  { registrationNumber: 'MH12AB1234' },
  { idempotencyKey: 'order-1042-vehicle-rc' },
)

console.log(response.replayed) // true when an earlier call with this key already had its answer
```

- A key is 8 to 255 characters from letters, digits and `. _ : -`.
- Build it from your own record, such as an order id, and save it before you call. After a crash you can ask again with the same key and be answered, not charged twice.
- Keys are remembered for 24 hours. The same key with a different input fails with `IDEMPOTENCY_KEY_REUSED`.
- A replay returns the original answer with the **original** `requestId`, and `response.replayed` is `true`.
- The key is on every response (`response.idempotencyKey`), and on the error of any call that was sent (`error.idempotencyKey`).

### What the SDK retries

A failed call is tried again only when the rules in the table say it is safe. Up to `maxRetries` times (2 by default), after a random delay of up to 0.5 s, 1 s, 2 s and so on, capped at 8 s. When the platform sends `Retry-After`, the SDK waits that long instead. A `Retry-After` over 30 seconds is not waited for: the error is thrown and carries `retryAfterSeconds`.

- `same-key`: the call is sent again with the same key. The platform stored nothing under the key, or the SDK cannot know whether the call arrived, and the same key makes a repeat harmless.
- `new-key-if-sdk-key`: the platform stored the failure as final under the key, released the money and charged nothing. The same key would only replay the failure, so the SDK sends a new key, but **only when the SDK chose the key**. If you passed your own key, you chose what it means, so the SDK throws instead and you decide.
- `never`: the call is not retried.

| Code                    | Rule                 | What happened                                        |
| ----------------------- | -------------------- | ---------------------------------------------------- |
| `RATE_LIMITED`          | `same-key`           | Refused before the work started                      |
| `CONCURRENCY_LIMIT`     | `same-key`           | Refused before the work started                      |
| `OCR_QUEUE_SATURATED`   | `same-key`           | Refused before the work started                      |
| `SERVICE_OVERLOADED`    | `same-key`           | Refused before the work started                      |
| `MAINTENANCE_MODE`      | `same-key`           | Refused before the work started                      |
| `REQUEST_IN_PROGRESS`   | `same-key`           | The same key is still running                        |
| `CONNECTION_FAILED`     | `same-key`           | No answer reached the SDK; the call may have arrived |
| `CLIENT_TIMEOUT`        | `same-key`           | No answer reached the SDK; the call may have arrived |
| `RESPONSE_UNREADABLE`   | `same-key`           | No answer reached the SDK; the call may have arrived |
| `UPSTREAM_TIMEOUT`      | `new-key-if-sdk-key` | Stored as failed, hold released, nothing charged     |
| `UPSTREAM_UNAVAILABLE`  | `new-key-if-sdk-key` | Stored as failed, hold released, nothing charged     |
| `NO_PROVIDER_AVAILABLE` | `new-key-if-sdk-key` | Stored as failed, hold released, nothing charged     |
| `INTERNAL_ERROR`        | `new-key-if-sdk-key` | Stored as failed, hold released, nothing charged     |
| `OUTCOME_UNCERTAIN`     | `never`              | The call may have run and the money is held          |
| `SETTLEMENT_PENDING`    | `never`              | The money is held while the outcome is settled       |
| `QUOTA_EXCEEDED`        | `never`              | A limit a retry cannot clear                         |
| `INSUFFICIENT_BALANCE`  | `never`              | A limit a retry cannot clear                         |
| `PRICE_UNAVAILABLE`     | `never`              | A limit a retry cannot clear                         |
| every other code        | `never`              | A client, authorisation or input error               |

- `REQUEST_IN_PROGRESS` sends no `Retry-After` today, so the SDK waits at least one second between tries.
- `DIGILOCKER_CONSENT_PENDING` is not a retry. `waitForConsent` polls it. See DigiLocker.
- A cancelled call (`ABORTED`) is never retried.
- The `error.retryable` flag is the platform's hint for a person reading the error. The SDK does not use it. Its rules are the table above, and `decideRetry` and `RETRY_RULES` are exported if you wrap the SDK in a retry loop of your own.

## `OUTCOME_UNCERTAIN`: the money is held

`OUTCOME_UNCERTAIN` (and `SETTLEMENT_PENDING`) is thrown as an `OutcomeUncertainError`. It means the platform may have carried the call out, and **the money is held**.

- Retry **later** with the **same** `idempotencyKey`.
- **Never** send a new key. A new key is a new request, and it can charge the customer twice.
- The SDK never retries this error by itself.

```ts
import { Finsour, OutcomeUncertainError } from '@finsour/sdk'

const finsour = new Finsour()
const input = { registrationNumber: 'MH12AB1234' }
const idempotencyKey = 'order-1042-vehicle-rc' // saved with your order before the first call

try {
  await finsour.vehicle.rc(input, { idempotencyKey })
} catch (error) {
  if (error instanceof OutcomeUncertainError) {
    // Do not call again with a new key. Keep the key and ask again later.
    console.error(error.code, error.requestId, error.idempotencyKey)
  } else {
    throw error
  }
}

// Later, from a scheduled job or a queue worker, with the key you saved:
const response = await finsour.vehicle.rc(input, { idempotencyKey })
```

If it stays uncertain for a long time, contact support and quote the `requestId`.

## Errors

Every error extends `FinsourError`. **Branch on `error.code`**, never on the HTTP status. The classes group the codes, so `instanceof` is a convenient first step.

```ts
import { InsufficientBalanceError, isFinsourError } from '@finsour/sdk'

try {
  await finsour.vehicle.rc({ registrationNumber: 'MH12AB1234' })
} catch (error) {
  if (error instanceof InsufficientBalanceError) {
    console.error(`Need ${error.requiredMinor} paise, have ${error.availableMinor}`)
  } else if (isFinsourError(error)) {
    console.error(error.code, error.requestId)
  } else {
    throw error
  }
}
```

Every `FinsourError` has: `code`, `message`, `status` (null for an error the SDK raised), `requestId` (null when the platform never answered), `clientRequestId`, `retryable`, `fields`, `details`, `idempotencyKey` (null for a read), `operationId` and `retryAfterSeconds`. `JSON.stringify(error)` lists these fields only, and never your input, the answer's data or your key.

- `AuthenticationError`: the key is missing, malformed, revoked or expired.
- `PermissionError`: the key is valid but may not do this: scope, IP allow-list, suspended organisation, or an API that is retired or not enabled for you.
- `NotFoundError`: an unknown API, request or job.
- `InvalidRequestError`: the input was refused, including `VALIDATION_FAILED` (with `error.fields`), `CONSENT_REQUIRED`, `SANDBOX_FIXTURE_MISSING` and the SDK's own `INVALID_INPUT`.
- `ApiVersionError`: the API version is not supported or has been retired.
- `InsufficientBalanceError`: the wallet cannot cover the call. It has `requiredMinor`, `availableMinor` and `currency`, all strings or null.
- `ConflictError`: `IDEMPOTENCY_KEY_REUSED`, `REQUEST_IN_PROGRESS`, `PRICE_UNAVAILABLE`.
- `OutcomeUncertainError`: see above.
- `RateLimitError`: a rate, concurrency, quota or queue limit. `error.retryAfterSeconds` says how long to wait.
- `UpstreamError`: the data source could not answer (`UPSTREAM_REJECTED`, `UPSTREAM_UNAVAILABLE`, `UPSTREAM_TIMEOUT`, `NO_PROVIDER_AVAILABLE`).
- `ServerError`: `INTERNAL_ERROR`, `SERVICE_OVERLOADED`, `MAINTENANCE_MODE`.
- `DocumentError`: a document could not be read (`OCR_*`), a job expired or was cancelled, or an upload re-sent under its key had already finished (`UPLOAD_ALREADY_COMPLETED`; read the result with `requests.get`).
- `DigilockerError`: any `DIGILOCKER_*` code.
- `ConnectionError`: no usable answer (`CONNECTION_FAILED`, `CLIENT_TIMEOUT`, `RESPONSE_UNREADABLE`, `ABORTED`). The call may or may not have reached the platform.
- `WaitTimeoutError`: `job.wait()` or `waitForConsent()` gave up. The job or session may still finish.
- `WebhookSignatureError`: a webhook was refused. See Webhooks.

A code a newer platform adds still arrives, as a plain `FinsourError` carrying the new code.

**Quote the `requestId` when you contact support.** It is the platform's id for the call. The SDK also sends its own id as `X-Request-Id` and keeps it as `clientRequestId` on every response and error, so you always have an id to search for, even when `requestId` is null.

## Money

Money is a **decimal string in paise**, never a number: `"250"` is ₹2.50. Do not use `Number` or a float for it. Use `BigInt`.

```ts
function toRupees(minor: string): string {
  const paise = BigInt(minor)
  return `${paise / 100n}.${String(paise % 100n).padStart(2, '0')}`
}

const billing = response.meta.billing

if (billing?.billable) {
  console.log(`Charged ${toRupees(billing.chargedMinor)} ${billing.currency}`)
} else if (billing?.pending) {
  console.log('Not charged yet')
}
```

`meta.billing` has `chargedMinor`, `currency`, `priceVersion`, `billable` and sometimes `pending`.

- Switch on `billable`, not on `chargedMinor`. A call that is not billable is free.
- `pending: true` comes with `chargedMinor: "0"` and means nothing has been captured yet.
- A call that failed is not charged. While an outcome is uncertain the money is held, not charged.
- In the sandbox, amounts are test credit, never rupees.

## Rate limits

Every answer has `response.rateLimit`, or `null` when the platform sent no limit headers:

```ts
const { rateLimit } = await finsour.vehicle.rc({ registrationNumber: 'MH12AB1234' })

if (rateLimit !== null) {
  console.log(`${rateLimit.remaining} of ${rateLimit.limit} calls left`)
  console.log(`The bucket is full again in ${rateLimit.resetSeconds} seconds`)
}
```

`resetSeconds` is a number of **seconds from now**, not a timestamp. When a limit is hit, the call fails with a `RateLimitError`, after the SDK has retried it as the table above allows.

## API versions

- The SDK sends `FinSour-Version: 2026-11-01` on every request. Set `apiVersion` in the client options to pin another version. `finsour.apiVersion` says which one is in use.
- When FinSour deprecates a version, its answers carry `Deprecation` and `Sunset` headers. The SDK passes one warning per process per version to your `logger`, with the end date and the migration link. Upgrade before the end date.
- A version that is not accepted raises an `ApiVersionError` (`API_VERSION_UNSUPPORTED` or `API_VERSION_SUNSET`).

## Documents

Reading a document is an upload and a wait. The upload returns a job at once, and `wait()` polls it. There are 22 document readers (PAN card, Aadhaar card, vehicle RC, driving licence, voter ID, passport, bank statement, cheque, payslip and more): each is a method of `finsour.documents`, named as in the table from `operations`.

```ts
import { Finsour, type DocumentsPanCardOutput } from '@finsour/sdk'

const finsour = new Finsour()

const job = await finsour.documents.panCard<DocumentsPanCardOutput>(
  { path: './pan-card.jpg' },
  { consent: { obtained: true, purpose: 'kyc' } },
)

const result = await job.wait({ timeoutMs: 60_000 })

console.log(result.data.status, result.data.fieldsToReview, result.requestId)
```

- The SDK sends `FinSour-Version: 2026-11-01` (the version that gives document jobs their lean result). A finished job's `data` is `{ jobId, status, documentType, confidence, fields, fieldsToReview, failureReason? }`.
- `documents.panCard(file, options)` is short for `documents.upload('documents.panCard', file, options)`; every reader has such a method.
- A file can be a `{ path }`, a `Blob`, a `Uint8Array`, an `ArrayBuffer`, a `ReadableStream` or an async iterable of `Uint8Array`.
- The limit is **10 MiB**. The type must be **PDF, JPEG or PNG**, and the SDK reads it from the file's own first bytes, not from its name. Anything else is refused with `INVALID_INPUT` before it is sent.
- Readers of personal documents (PAN, Aadhaar, driving licence, voter ID, passport, bank statement and so on) need consent; `operations` says which (`consentRequired`).
- Job statuses: `queued`, `processing`, `completed`, `needs_review` (read, but some fields are named in `fieldsToReview`; charged), `unreadable`, `failed`, `expired`, `cancelled`. `wait()` returns a response for `completed` and `needs_review`.
- `job.wait()` options are `timeoutMs` (default 120 000), `pollIntervalMs`, `signal` and `onProgress`.
- A job that is `unreadable` or `failed` throws the stored error, usually a `DocumentError` with an `OCR_*` code (`failureReason` maps to it). A job that expired or was cancelled throws a `DocumentError` (`JOB_EXPIRED`, `JOB_CANCELLED`).
- `JOB_WAIT_TIMEOUT` (a `WaitTimeoutError`) means **you** stopped waiting. The job may still finish and be charged. Read it with `job.get()` or `finsour.jobs.get(job.jobId)`, or call `wait()` again.
- Sending the same upload again with the same key, after the job finished, raises `UPLOAD_ALREADY_COMPLETED` (a `DocumentError`). Do not retry it. Read the finished result with `finsour.requests.get(error.requestId)`.
- Identifier numbers come back masked. The other fields are still personal data: keep them out of logs.

## Composites

A composite runs several checks as one run and gives one verdict (`VERIFIED`, `MISMATCH`, `NOT_FOUND`, `INACTIVE` or `PARTIAL`). There are nine, on `finsour.composite`: `vehicle360`, `aadhaarSelfieKyc`, `individualKyc`, `gstin360` (JSON) and `aadhaarDocumentVerify`, `rcDocumentVerify`, `panCardVerify`, `gstCertificateVerify`, `chequeBankVerify` (a file plus an input).

```ts
const run = await finsour.composite.vehicle360({ registrationNumber: 'MH12AB1234' })
const settled = await run.wait({ timeoutMs: 120_000 })
console.log(settled.data.status, settled.data.verdict)
```

- A start returns a handle (`runId`, `wait()`, `get()`, `submitOtp(otp)`, `cancel()`). `composite.runs.get/submitOtp/cancel(runId)` do the same by id.
- A run can stop at `awaiting_otp`: the person gets a one-time code, and `wait()` returns the run at that point instead of polling out its timeout. Pass the code with `submitOtp`. A code is never retried by the SDK, and a wrong one uses up an attempt (`awaiting.attemptsLeft`).
- Consent-bound composites (`aadhaarDocumentVerify`, `panCardVerify`, `aadhaarSelfieKyc`, `individualKyc`, `chequeBankVerify`) need `options.consent`, as everywhere.
- Statuses: `processing`, `awaiting_otp`, `completed`, `partial`, `failed`, `cancelled`, `expired`. A run that ends `failed`, `partial`, `cancelled` or `expired` is returned, not thrown: it carries its own `error`, `checks` and `billing`.

## DigiLocker

DigiLocker reads a person's own government documents with their consent. It is **not available on the hosted sandbox**, where it answers `PRODUCT_NOT_AVAILABLE`. A session lasts about 15 minutes.

### One-time code

The person receives a code on the mobile registered with their Aadhaar.

```ts
const session = await finsour.identity.digilocker.start(
  {
    aadhaarNumber: '000000000000', // a placeholder: use what the person gave you
    name: 'Test Person',
    dateOfBirth: '1990-01-01',
    gender: 'MALE',
    mobile: '9000000001',
  },
  { consent: { obtained: true, purpose: 'kyc' } },
)

if (session.otpRequired) {
  await session.verifyOtp(codeThePersonTyped)
}

const response = await session.aadhaar()
```

1. `start` needs consent. It sends the person a code, unless none is needed (`session.otpRequired` is false).
2. `verifyOtp` checks the code. When a code was sent, `aadhaar()` and `pan()` refuse to run before it, with `DIGILOCKER_STEP_NOT_ALLOWED`, and send nothing.
3. `aadhaar()` reads the Aadhaar. `pan(input, options)` reads the PAN and needs consent.

### Consent link

The separate consent-link APIs are plain methods on `finsour.identity`: `panBasicLink` and `dlDigilockerLink` return a link (`consentUrl`, `sessionId`) to send the person to; `panBasic` and `dlDigilocker` read the document with that `sessionId` and need consent. Until the person agrees they answer `DIGILOCKER_CONSENT_PENDING`; a stored answer is replayed under the same key, so use a new key for each try. The old `createConsentLink` and `waitForConsent` helpers are gone: the API they wrapped was retired. See `examples/digilocker-pan-link.ts`.

### Resume a session

Keep the session id and rebuild the session in another process:

```ts
const session = finsour.identity.digilocker.resume(sessionId)
```

The platform decides whether the session is still open.

## Webhooks

FinSour sends signed events to your endpoint. You register endpoints in the FinSour console, which shows each endpoint's secret. The SDK does not register them. It checks them.

```ts
import { verifyWebhook } from '@finsour/sdk'

// rawBody is the request body exactly as received, as a string or bytes.
const event = await verifyWebhook({ rawBody, signatureHeader, secrets: [currentSecret] })

switch (event.type) {
  case 'finsour.charge.settled':
    console.log(event.data.capturedMinor)
    break
  default:
    // A type added later still arrives signed. Acknowledge it.
    break
}
```

- Pass the **raw body**: the bytes as they arrived, before any JSON parser. A body that is parsed and written out again no longer matches the signature. A parsed object is refused with `INVALID_INPUT`.
- `signatureHeader` is the `X-FinSour-Signature` header.
- `secrets` takes one secret, or two during a rotation, the new one and the old one. The delivery is genuine if the signature matches any of them.
- The timestamp must be within **300 seconds** of your clock, in both directions. Set `toleranceSeconds` to change it.
- **Dedupe on `event.id`.** The same event can be delivered more than once. Process each id once.
- A refused delivery throws a `WebhookSignatureError` (`WEBHOOK_SIGNATURE_INVALID`) with `error.details.reason` set to `MALFORMED`, `STALE` or `MISMATCH`. Answer 400 and do not process the body. Answer 2xx only for a delivery you have accepted.
- `Finsour.webhooks.verify` is the same function, for code that already imports `Finsour`.

The eight event types:

- `finsour.charge.settled`: a call settled and was charged (or was free).
- `finsour.verification.failed`: a call failed. Nothing was charged.
- `finsour.wallet.credited`: credit was added to the wallet.
- `finsour.wallet.reversed`: a wallet transaction was reversed.
- `ocr.job.completed`: a document job finished.
- `ocr.job.failed`: a document job failed. Nothing was charged.
- `ocr.job.low_confidence`: a document was read below the confidence floor. Nothing was charged.
- `ops.webhook.endpoint_disabled`: another of your endpoints was switched off after repeated failures.

`ocr.job.completed` carries masked field values. They are still personal data: log the job id, not the fields.

`examples/webhook-receiver.ts` is a complete receiver on `node:http`.

## Sandbox test values

The sandbox answers FinSour's published test values. Input that is not a published test value gets `422 SANDBOX_FIXTURE_MISSING`. The call reached the platform, so your key and setup work: use a different test value. When FinSour switches the hosted sandbox to real data sources, this error is no longer raised there, and you should use details you are entitled to look up.

The examples in this README and in `examples/` use the request examples from the API reference. None is a real person, vehicle, account or business:

- Registration number `MH12AB1234`, chassis number `ZZCHS00001`, engine number `ZZENG00001`.
- GSTIN `27ABCZE1234F1Z0` and PAN `ABCZE1234F`. Both are made-up values that fail their real checksums.
- E-way bill number `100000000001`.
- Bank account `10000000001` with IFSC `ZZSB0SANDBX`.
- Mobile `9000000001`, and licence number `ZZ0120250000001` with date of birth `1990-01-01`.

## Logging

By default the SDK writes only warnings, with `console.warn`. Pass a `logger` to send them, and the debug lines about retries, to your own logging:

```ts
const finsour = new Finsour({
  logger: {
    warn: (message, fields) => console.warn('[finsour]', message, fields),
    debug: (message, fields) => console.debug('[finsour]', message, fields),
  },
})
```

The SDK logs codes, attempt counts and delays. It **never logs** an input, an answer's `data`, your API key or a webhook secret, and you should not either: they hold personal data. Log `error.code`, `error.requestId` and `error.clientRequestId`.

## Examples

Run any of these with `npx tsx examples/<file>.ts`, with `FINSOUR_API_KEY` set to a sandbox key in your shell. They import `@finsour/sdk` exactly as your own code would.

- `vehicle-rc.ts`: a lookup, and `found: false`.
- `business-gstin.ts`: a business lookup.
- `banking-bank-account.ts`: a bank account check.
- `consent-pan.ts`: an API that needs consent.
- `errors-and-retries.ts`: catching errors by class, and what to do with `OutcomeUncertainError`.
- `document-pan-card.ts`: upload and wait.
- `digilocker-otp.ts`: the one-time-code flow.
- `digilocker-pan-link.ts`: the PAN consent-link APIs.
- `webhook-receiver.ts`: verifying webhooks.
- `list-products-and-balance.ts`: the catalogue, prices and the wallet.

## Smoke test

`npm run smoke` makes a few real calls to check the built SDK against the platform. Run it in your own shell with your own sandbox key, after `npm run build`:

```bash
npm run build
npm run smoke
```

It spends a little sandbox test credit, and prints `PASS` or `FAIL` for each step with the request id, the error code, whether the record was found and the amount charged. It prints no personal data. It exits 0 only if every step passed. It refuses a production key (`fs_live_`) unless you also pass `--allow-production` (`npm run smoke -- --allow-production`), and then the calls are real and charged.

## Releases and support

- Versions follow [Semantic Versioning](https://semver.org/). Read [CHANGELOG.md](CHANGELOG.md) before you upgrade.
- A stable version is published under the `latest` dist-tag. A prerelease goes under its own tag (for example `beta`) and never under `latest`.
- Report a bug as an issue in the repository. Report a security problem as [SECURITY.md](SECURITY.md) says, and never in a public issue.
- To contribute, read [CONTRIBUTING.md](CONTRIBUTING.md). The release procedure is [RELEASING.md](RELEASING.md).
