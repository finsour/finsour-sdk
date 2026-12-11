import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { WEBHOOK_EVENT_TYPES, type WebhookEventType } from '../../src/contract'
import { verifyWebhook, type WebhookEvent, type WebhookEventOf } from '../../src/webhooks'

// One realistic delivery per type, typed as `WebhookEvent`: a field that drifts from the platform's payload shape
// stops these compiling. All ids are made up; the amounts are decimal strings in paise.
const base = {
  deliveryId: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
  apiVersion: '2026-09-01',
  environment: 'SANDBOX',
  createdAt: '2026-10-13T10:00:00.000Z',
  attempt: 1,
} as const

const samples = [
  {
    ...base,
    id: '01ARZ3NDEKTSV4RRFFQ69G5FA1',
    type: 'finsour.charge.settled',
    data: {
      verificationId: '01ARZ3NDEKTSV4RRFFQ69G5FB1',
      productSlug: 'vehicle/rc',
      status: 'SUCCESS',
      billable: true,
      capturedMinor: '300',
      currency: 'INR',
      ledgerTransactionId: '01ARZ3NDEKTSV4RRFFQ69G5FB2',
      commercialSnapshotId: '01ARZ3NDEKTSV4RRFFQ69G5FB3',
      availableAfterMinor: '9700',
    },
  },
  {
    ...base,
    id: '01ARZ3NDEKTSV4RRFFQ69G5FA2',
    type: 'finsour.wallet.credited',
    data: {
      ledgerTransactionId: '01ARZ3NDEKTSV4RRFFQ69G5FB4',
      amountMinor: '1000000',
      currency: 'INR',
      availableAfterMinor: '1000000',
      reasonCode: null,
    },
  },
  {
    ...base,
    id: '01ARZ3NDEKTSV4RRFFQ69G5FA3',
    type: 'finsour.wallet.reversed',
    data: {
      ledgerTransactionId: '01ARZ3NDEKTSV4RRFFQ69G5FB5',
      reversesId: '01ARZ3NDEKTSV4RRFFQ69G5FB4',
      currency: 'INR',
    },
  },
  {
    ...base,
    id: '01ARZ3NDEKTSV4RRFFQ69G5FA4',
    type: 'finsour.verification.failed',
    data: {
      verificationId: '01ARZ3NDEKTSV4RRFFQ69G5FB6',
      productSlug: 'vehicle/rc',
      errorCode: 'UPSTREAM_REJECTED',
      chargedMinor: '0',
    },
  },
  {
    ...base,
    id: '01ARZ3NDEKTSV4RRFFQ69G5FA5',
    type: 'ocr.job.completed',
    data: {
      jobId: '01ARZ3NDEKTSV4RRFFQ69G5FB7',
      productSlug: 'documents/pan-card',
      confidenceBand: 'HIGH',
      documentConfidence: 0.97,
      // A masked placeholder, not a PAN.
      fields: { panNumber: { value: 'AAAXXXXX0A', confidence: 0.98, valid: true, masked: true } },
    },
  },
  {
    ...base,
    id: '01ARZ3NDEKTSV4RRFFQ69G5FA6',
    type: 'ocr.job.failed',
    data: {
      jobId: '01ARZ3NDEKTSV4RRFFQ69G5FB8',
      failureReason: 'UNREADABLE_IMAGE',
      warnings: ['GLARE_DETECTED', 'LOW_RESOLUTION'],
    },
  },
  {
    ...base,
    id: '01ARZ3NDEKTSV4RRFFQ69G5FA7',
    type: 'ocr.job.low_confidence',
    data: {
      jobId: '01ARZ3NDEKTSV4RRFFQ69G5FB9',
      failureReason: 'LOW_CONFIDENCE',
      warnings: [],
      documentConfidence: 0.41,
    },
  },
  {
    ...base,
    id: '01ARZ3NDEKTSV4RRFFQ69G5FA8',
    type: 'ops.webhook.endpoint_disabled',
    data: { endpointId: '01ARZ3NDEKTSV4RRFFQ69G5FC1', consecutiveFailures: 10 },
  },
] satisfies readonly WebhookEvent[]

const SECRET = 'whsec_test_secret_for_event_shapes'
const T = 1_791_000_000

async function deliver(event: WebhookEvent): Promise<WebhookEvent> {
  const body = JSON.stringify(event)
  const digest = createHmac('sha256', SECRET).update(`${T}.`).update(body).digest('hex')
  return verifyWebhook({
    rawBody: body,
    signatureHeader: `t=${T},v1=${digest}`,
    secrets: SECRET,
    nowSeconds: T,
  })
}

/** Compiles only while every type in the union has a case: the `never` below is the exhaustiveness proof. */
function describeEvent(event: WebhookEvent): string {
  switch (event.type) {
    case 'finsour.charge.settled':
      return `${event.data.capturedMinor} ${event.data.currency}`
    case 'finsour.wallet.credited':
      return event.data.amountMinor
    case 'finsour.wallet.reversed':
      return event.data.reversesId
    case 'finsour.verification.failed':
      return event.data.errorCode
    case 'ocr.job.completed':
      return event.data.productSlug
    case 'ocr.job.failed':
      return event.data.failureReason ?? 'unknown'
    case 'ocr.job.low_confidence':
      return String(event.data.documentConfidence)
    case 'ops.webhook.endpoint_disabled':
      return event.data.endpointId
    default: {
      const unreachable: never = event
      return unreachable
    }
  }
}

// The union and the contract's list of eight types must be the same set, in both directions.
type MissingFromUnion = Exclude<WebhookEventType, WebhookEvent['type']>
type MissingFromList = Exclude<WebhookEvent['type'], WebhookEventType>
const unionCoversList: [MissingFromUnion] extends [never] ? true : false = true
const listCoversUnion: [MissingFromList] extends [never] ? true : false = true

describe('the typed events', () => {
  it('has one sample for each of the eight types, and no other', () => {
    expect(samples.map((s) => s.type).sort()).toEqual([...WEBHOOK_EVENT_TYPES].sort())
    expect(unionCoversList).toBe(true)
    expect(listCoversUnion).toBe(true)
  })

  it.each(samples.map((sample) => [sample.type, sample] as const))(
    'a signed %s delivery comes back as sent',
    async (_type, sample) => {
      const event = await deliver(sample)
      expect(event).toEqual(sample)
      expect(event.type).toBe(sample.type)
    },
  )

  it('narrows on type', async () => {
    const sample = samples.find((s) => s.type === 'finsour.charge.settled')
    if (sample === undefined) throw new Error('no charge.settled sample')
    const event = await deliver(sample)
    expect(describeEvent(event)).toBe('300 INR')

    const narrowed = event as WebhookEventOf<'finsour.charge.settled'>
    // Money stays a decimal string in paise: never a number.
    expect(typeof narrowed.data.capturedMinor).toBe('string')
    expect(narrowed.data.ledgerTransactionId).not.toBeNull()
  })

  it.each(samples.map((sample) => [sample.type, sample] as const))(
    '%s has a describing case',
    (_type, sample) => {
      expect(describeEvent(sample).length).toBeGreaterThan(0)
    },
  )

  it('keeps environment in the UPPERCASE the webhook uses', async () => {
    const events = await Promise.all(samples.map((sample) => deliver(sample)))
    expect(events.every((event) => event.environment === 'SANDBOX')).toBe(true)
  })
})
