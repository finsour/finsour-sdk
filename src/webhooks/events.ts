// B3. The eight events a customer endpoint can be sent, one typed shape each.
//
// WHERE THE SHAPES COME FROM. Hand-written (DECISIONS.md 8) from the platform's own sources, read on 13 October 2026:
//   - the envelope `{ id, deliveryId, type, apiVersion, environment, createdAt, attempt, data }`:
//     `packages/contracts/src/webhooks/envelope.ts` (`webhookEnvelopeV1`). `environment` is UPPERCASE here, unlike
//     `meta.environment` on an API answer, and `id` and `deliveryId` are bare ULIDs (the `evt_` / `dlv_` the older
//     design documents show are not what is sent).
//   - `data`: the stored outbox payload, delivered as it was written (`services/worker/src/webhooks/
//     webhook-delivery.processor.ts` sends `event.payload` unchanged). Its schemas are strict, so the field lists
//     below are exact: `packages/platform-core/src/money/outbox-events.ts` for the charge, wallet, verification and
//     OCR events, and `services/worker/src/webhooks/webhook-ops-events.ts` for the endpoint-disabled event.
//   - which eight types are visible to a customer: `webhookVisible: true` in `webhooks/catalogue.ts`.
//
// WHAT IS NOT CERTAIN, AND HOW IT IS MARKED.
//   - `requestId`: platform follow-up F-4 asks the platform to put the originating request's id in each event's
//     `data`, and it is not there today. It is typed optional on the events that come from a request, so code written
//     against it keeps working before and after.
//   - A type this SDK version does not know can still arrive (the platform adds events under a new `apiVersion`, but
//     a signed delivery of an unknown type is still a genuine one). `verifyWebhook` does not refuse it, so a
//     `switch` on `event.type` should keep a `default`.
//   - `data` of `ocr.job.completed` carries the MASKED field values (`masked: true` marks a value the platform
//     redacted). They are still a person's details: do not log them.
//
// Money is a decimal string in paise (`capturedMinor`, `availableAfterMinor`, `amountMinor`): never a float.

import type { WebhookEventBase } from '../contract'

/** Planned (platform follow-up F-4), absent today. See the header. */
export interface WithRequestId {
  readonly requestId?: string
}

export type OcrWarning =
  | 'LOW_RESOLUTION'
  | 'GLARE_DETECTED'
  | 'PARTIAL_CROP'
  | 'MULTIPLE_DOCUMENTS'
  | 'ROTATED_INPUT'
  | 'VALIDATOR_FAILED'
  | 'FIELD_MISSING'

export type OcrFailureReason =
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'FILE_TOO_LARGE'
  | 'INPUT_CORRUPT'
  | 'OBJECT_MISSING'
  | 'UNREADABLE_IMAGE'
  | 'LOW_CONFIDENCE'
  | 'PAGE_LIMIT_EXCEEDED'
  | 'PIPELINE_ERROR'
  | 'TIMEOUT'

export type WalletCreditReason =
  | 'PREPAID_BANK_TRANSFER'
  | 'GOODWILL'
  | 'SLA_CREDIT'
  | 'BILLING_ERROR_CORRECTION'
  | 'PILOT_GRANT'
  | 'MIGRATION_OPENING_BALANCE'
  | 'SANDBOX_TEST_GRANT'

/** A paid or free call settled successfully. A failed call is `finsour.verification.failed`, never this. */
export interface ChargeSettledData extends WithRequestId {
  readonly verificationId: string
  /** `group/name`, e.g. `vehicle/rc`. */
  readonly productSlug: string
  readonly status: 'SUCCESS'
  readonly billable: boolean
  /** Decimal string in paise. `"0"` for a free call. */
  readonly capturedMinor: string
  readonly currency: string
  /** `null` exactly when `billable` is `false`: a free call posts no ledger transaction. */
  readonly ledgerTransactionId: string | null
  /** The platform's reference to the price that applied. Opaque. */
  readonly commercialSnapshotId: string
  /** Decimal string in paise: the balance after this charge. */
  readonly availableAfterMinor: string
}

export interface WalletCreditedData {
  readonly ledgerTransactionId: string
  readonly amountMinor: string
  readonly currency: string
  readonly availableAfterMinor: string
  /** `null` for a customer-initiated top-up. */
  readonly reasonCode: WalletCreditReason | null
}

/** Deliberately narrow (the platform's owner ruling of 4 October 2026): fetch the statement for the amount. */
export interface WalletReversedData {
  /** The reversal's own transaction. */
  readonly ledgerTransactionId: string
  /** The transaction it reverses. */
  readonly reversesId: string
  readonly currency: string
}

export interface VerificationFailedData extends WithRequestId {
  readonly verificationId: string
  readonly productSlug: string
  /** The error code the call was answered with, e.g. `UPSTREAM_REJECTED`. */
  readonly errorCode: string
  /** Always `"0"`: a failed call is never charged. */
  readonly chargedMinor: '0'
}

export interface OcrFieldSummary {
  /** `null` when the field was not found. May be masked: see `masked`. */
  readonly value: string | null
  /** 0 to 1. */
  readonly confidence: number
  /** `null` when the field has no validator. */
  readonly valid: boolean | null
  readonly masked: boolean
}

export interface OcrJobCompletedData extends WithRequestId {
  readonly jobId: string
  readonly productSlug: string
  /** `LOW` is delivered as `ocr.job.low_confidence` instead, so this is `HIGH` or `MEDIUM` in practice. */
  readonly confidenceBand: 'HIGH' | 'MEDIUM' | 'LOW'
  readonly documentConfidence: number
  readonly fields: Readonly<Record<string, OcrFieldSummary>>
}

export interface OcrJobFailedData extends WithRequestId {
  readonly jobId: string
  readonly failureReason: OcrFailureReason | null
  readonly warnings: readonly OcrWarning[]
}

/** The read was usable-looking but below the platform's confidence floor: nothing is charged. */
export interface OcrJobLowConfidenceData extends WithRequestId {
  readonly jobId: string
  readonly failureReason: 'LOW_CONFIDENCE'
  readonly warnings: readonly OcrWarning[]
  readonly documentConfidence: number
}

/** Sent to the organisation's OTHER endpoints when one is switched off after repeated failures. */
export interface EndpointDisabledData {
  readonly endpointId: string
  readonly consecutiveFailures: number
}

export type ChargeSettledEvent = WebhookEventBase<'finsour.charge.settled', ChargeSettledData>
export type WalletCreditedEvent = WebhookEventBase<'finsour.wallet.credited', WalletCreditedData>
export type WalletReversedEvent = WebhookEventBase<'finsour.wallet.reversed', WalletReversedData>
export type VerificationFailedEvent = WebhookEventBase<
  'finsour.verification.failed',
  VerificationFailedData
>
export type OcrJobCompletedEvent = WebhookEventBase<'ocr.job.completed', OcrJobCompletedData>
export type OcrJobFailedEvent = WebhookEventBase<'ocr.job.failed', OcrJobFailedData>
export type OcrJobLowConfidenceEvent = WebhookEventBase<
  'ocr.job.low_confidence',
  OcrJobLowConfidenceData
>
export type EndpointDisabledEvent = WebhookEventBase<
  'ops.webhook.endpoint_disabled',
  EndpointDisabledData
>

/** Every event a customer endpoint can be sent. Switch on `type`; keep a `default` for types added later. */
export type WebhookEvent =
  | ChargeSettledEvent
  | WalletCreditedEvent
  | WalletReversedEvent
  | VerificationFailedEvent
  | OcrJobCompletedEvent
  | OcrJobFailedEvent
  | OcrJobLowConfidenceEvent
  | EndpointDisabledEvent

/** The event of one type: `WebhookEventOf<'ocr.job.completed'>`. */
export type WebhookEventOf<TType extends WebhookEvent['type']> = Extract<
  WebhookEvent,
  { readonly type: TType }
>
