// @finsour/sdk's public surface. Nothing outside this file is a supported import.
//
//   import { Finsour, isFinsourError } from '@finsour/sdk'
//
// `Finsour` is both the default and a named export. Every error class is exported so a caller can narrow with
// `instanceof`, but the supported way to branch is `error.code`: the classes group codes, the code says what happened.
// `operations` and `operationById` are the generated operation table, which the MCP server builds its tools from.
// `decideRetry` and `RETRY_RULES` are exported so a caller who wraps the SDK in its own retry loop can read the same
// rules instead of guessing which failures are safe to send again.
//
// The generated `*Input` / `*Output` types come from `./generated/aliases`, not from `./generated/types`: the latter
// also exports `operations`, `components` and `paths`, and `operations` is the table's name.
export { Finsour, Finsour as default } from './client'

export {
  ApiVersionError,
  AuthenticationError,
  ConflictError,
  ConnectionError,
  DigilockerError,
  DocumentError,
  FinsourError,
  InsufficientBalanceError,
  InvalidRequestError,
  NotFoundError,
  OutcomeUncertainError,
  PermissionError,
  RateLimitError,
  ServerError,
  UpstreamError,
  WaitTimeoutError,
  WebhookSignatureError,
  isFinsourError,
} from './core/errors'

export { decideRetry, RETRY_RULES } from './core/retry-policy'
export { operationById, operations } from './generated/operations'
export type { OperationId } from './generated/operations'
export type { ConsentRequestOptions, ReadOptions } from './resources/base'
export type { ConsentBoundDocumentOptions } from './resources/documents'
export type { ConsentBoundCompositeOptions } from './resources/composite'

// DigiLocker: the input and option types a caller names when it builds a request or keeps a session id.
export type { DigilockerStartInput, DigilockerStartOptions, ResumeOtpSession } from './digilocker'

// Webhooks: `verifyWebhook` returns the `WebhookEvent` union; narrow it by `type`, or name one event's type directly.
export { verifyWebhook } from './webhooks'
export type {
  ChargeSettledData,
  ChargeSettledEvent,
  EndpointDisabledData,
  EndpointDisabledEvent,
  OcrFailureReason,
  OcrFieldSummary,
  OcrJobCompletedData,
  OcrJobCompletedEvent,
  OcrJobFailedData,
  OcrJobFailedEvent,
  OcrJobLowConfidenceData,
  OcrJobLowConfidenceEvent,
  OcrWarning,
  VerificationFailedData,
  VerificationFailedEvent,
  WalletCreditReason,
  WalletCreditedData,
  WalletCreditedEvent,
  WalletReversedData,
  WalletReversedEvent,
  WebhookEvent,
  WebhookEventOf,
  WithRequestId,
} from './webhooks'

export * from './generated/aliases'
export * from './contract'
