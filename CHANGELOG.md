# Changelog

All notable changes to `@finsour/sdk` are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). From 1.0.0 a breaking change needs a new major version.

Each version's section is the text of its GitHub release (`scripts/release-notes.mjs` cuts it), and `npm run release:check` refuses a version that has no section here.

## [Unreleased]

## [1.0.0] - 2026-12-11

The first stable release, and the first published to npm (`npm install @finsour/sdk`), under the Apache-2.0 licence. No runtime dependencies. The 0.1.0-beta.0 build was never published.

Synced to the platform spec on `development` (commit 304701b8, see spec/SOURCE.json): 81 APIs, up from 33. API version sent: `2026-11-01`.

### Added

- 48 APIs: `vehicle.rcAdvance`; fourteen identity APIs (driving licence advance, voter ID, face match, PAN advance and profile, email OTP, ID-card fields, digital age, face crop, PAN and driving-licence DigiLocker consent-link reads); `business.gstinLite`, `udyamAdvance`, `gstinByPan`, `gstinAdvance`, `fssai`; `banking.ifsc` and `cheque`; `legal.aadhaarEsign` and `aadhaarEsignStatus` (new `legal` family); 19 more document readers (22 in all).
- Composites: `finsour.composite`, nine multi-step verifications run as one run, with a handle that waits, stops at `awaiting_otp`, takes the one-time code (never retried) and cancels, and `composite.runs.get/submitOtp/cancel`.
- 16 error codes (OCR_UNAVAILABLE, FLOW__, COMPOSITE__), mapped to error classes.
- `PUBLISHED_API_VERSIONS`; `OperationMeta.takesFile`; the `async-composite` mode and `composite` and `legal` families.
- `scripts/spec-sync.mjs --ref <git ref>` reads the spec from a commit without touching the platform working tree.

### Changed

- The SDK sends `FinSour-Version: 2026-11-01`. Document jobs now return the lean result (`status`, `documentType`, `confidence`, `fields`, `fieldsToReview`, `failureReason`); `needs_review` is a finished, charged state.
- The base URL defaults to `https://gateway.finsour.io` (no staging warning).
- GET answers keep their `meta` when the platform sends one.
- Consent-bound APIs: 40 now (was 12), taken from the spec.

### Removed

- `vehicle.rcByChassis`, `vehicle.rcByEngine`, `identity.digilockerConsent` and `identity.digilockerDrivingLicence` (gone from the spec), and the helpers `createConsentLink` and `waitForConsent`.

### Not done

- The `flows` routes are not in the published docs and are not implemented. Webhook event bodies for composites and `ocr.result` are not typed: the spec does not define them.

## [0.1.0-beta.0] - 2026-10-13

The first beta, built against API version `2026-09-01`. Never published to npm; superseded by 1.0.0.

### Added

- The `Finsour` client for Node 20 or later, with no runtime dependencies. It ships as ESM and CommonJS, with types. It reads `FINSOUR_API_KEY`, and the key's prefix picks the environment: `fs_test_` is the sandbox, `fs_live_` is production.
- All 33 customer APIs, in six families: vehicle, identity, business, logistics, banking and documents. Each has a typed `<Name>Input` and `<Name>Output`, generated from the platform's published API description. `finsour.call(name, input, options)` calls an API by name and runs the same checks as the typed method.
- The reads that need no idempotency key: `products.list()`, `account.balance()`, `requests.get()` and `jobs.get()`.
- Input checks before anything is sent. The "exactly one of" rules (FASTag details, FASTag transactions, toll plaza rates) and the consent record are refused with `INVALID_INPUT`, so a bad call costs no request.
- Consent: twelve APIs need it, and the type requires it. The caller supplies the literal `obtained: true`. The SDK fills only `at`, and never writes consent for anyone.
- Idempotency: an `Idempotency-Key` on every POST (made by the SDK when the caller gives none, and kept across retries), and `replayed` on every response.
- One retry policy, in one file: `same-key`, `new-key-if-sdk-key` or `never` for each error code, with `Retry-After` honoured up to 30 seconds. `OUTCOME_UNCERTAIN` and `SETTLEMENT_PENDING` are never retried with a new key, because that is how a customer is charged twice. `decideRetry` and `RETRY_RULES` are exported.
- Errors that are classes, one per family of codes, all extending `FinsourError`. Branch on `error.code`, never on the HTTP status. Every error keeps the platform's `requestId` and the SDK's own `clientRequestId`, and serialises without the input, the answer's data or the key.
- Money as a decimal string in paise, never a number.
- `response.rateLimit` on every answer that carries limit headers.
- Documents: PAN card, Aadhaar card and vehicle RC reading. A file can be a path, a `Blob`, bytes, an `ArrayBuffer`, a stream or an async iterable. The 10 MiB limit and the PDF, JPEG or PNG type (read from the file's first bytes) are checked before upload, and `job.wait()` polls to the answer.
- `UPLOAD_ALREADY_COMPLETED`: sending the same upload again under its key, after its job finished, raises a `DocumentError` that carries the `requestId`, because the platform replays the stored final answer and there is no job to return. It is never retried, and nothing is charged again.
- DigiLocker, both flows: the one-time code (`start`, `verifyOtp`, `aadhaar`, `pan`) and the consent link (`createConsentLink`, `waitForConsent`, `drivingLicence`). `resume` rebuilds a session in another process. `waitForConsent` uses a new key after each definitive "pending" and the same key after a lost connection.
- Webhooks: `verifyWebhook` checks the signature over the raw body, accepts two secrets during a rotation, applies the 300 second timestamp tolerance, and returns a typed event. There are types for the eight event types.
- Logging through a `logger` the caller supplies. The SDK logs codes, attempt counts and delays, and never an input, an answer's data, the key or a webhook secret.
- The SDK refuses to start where `window` exists (`UNSUPPORTED_RUNTIME`): the platform refuses an API key sent from a browser.
- Ten runnable examples and a live smoke script (`npm run smoke`) for the owner's own sandbox key.
- Release machinery: `npm run release:check`, a CI workflow for pull requests, and a release workflow that publishes with npm provenance.

### Changed

- The published type declarations shrank from 459 KB to 132 KB: the generated types are cut to the ones the API aliases reach.

### Notes

- The base URL defaults to the staging gateway, `https://gateway.staging.finsour.io`, with a one-time warning, because the production gateway is not deployed yet. Set `baseUrl` or `FINSOUR_BASE_URL` to choose a host. A 1.0 will default to production.
- DigiLocker is not available on the hosted sandbox.
- Some platform gaps are handled inside the SDK until the platform closes them (RELEASING.md lists what is deleted then): the retry table, the "exactly one of" rules, the consent literal, the refused document JSON body, the response headers, and the webhook event types.
- `npm audit` reports issues in the development dependencies only (the test runner and bundler). None is in the published package, which has no runtime dependencies.
