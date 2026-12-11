// FROZEN IN PHASE A, written by the orchestrator. The one place that decides whether a failed call is tried again,
// with which idempotency key, and after how long. It is the only code in this SDK that can charge a customer twice,
// so every rule below names what the PLATFORM did with the money and with the idempotency claim, read from the code
// on 13 October 2026 (`services/api-edge/src/stages/09-classify/outcome-tables.ts` OUTCOME_ROWS, the claim rules in
// `idempotency-claim.stage.ts` and `edge-compensation.ts`). Platform follow-up F-1 moves this table into the platform's
// contract so both SDKs read it instead of keeping a copy.
//
// The three rules:
//
// SAME KEY: the platform stored nothing under the key (a refusal before the claim, a claim it abandoned, a call still
//   running), or the SDK cannot know whether the request arrived at all (no answer). Sending the same key again is
//   always safe: at worst it replays the stored answer.
//
// NEW KEY, ONLY IF THE SDK CHOSE THE KEY: the platform stored the failure as final under the key AND released the hold
//   (OUTCOME_ROWS: PROVIDER_UNAVAILABLE, TIMEOUT_NOT_SENT, EDGE_INTERNAL are `RELEASE` + `FAILED_FINAL`). The same key
//   would only replay the failure; a new key is a new request and nothing was charged for the old one. A caller who
//   chose their own key chose what it means, so the SDK does not silently swap it: it raises, and the caller decides.
//
// NEVER: the money is held and the vendor may have answered (OUTCOME_UNCERTAIN: `HOLD` + `PENDING_RECONCILIATION`,
//   and SETTLEMENT_PENDING while it is parked), a limit a retry cannot clear (QUOTA_EXCEEDED, INSUFFICIENT_BALANCE,
//   PRICE_UNAVAILABLE, the last two stored and replayed under the same key), a person's decision (DIGILOCKER_CONSENT_PENDING
//   is `waitForConsent`'s job, not a retry), and every client or authorisation error.
//
// REJECTED: retrying every code the wire marks `retryable: true`. That flag is written for a person reading the
// error, and five of its codes either replay under the same key or must not be retried at all.

/** What a failed attempt allows. */
export type RetryRule = 'same-key' | 'new-key-if-sdk-key' | 'never'

export const RETRY_RULES: Readonly<Record<string, RetryRule>> = {
  // Refused before any claim, or the claim was abandoned (a stage-7 lock refusal). Nothing stored under the key.
  RATE_LIMITED: 'same-key',
  CONCURRENCY_LIMIT: 'same-key',
  OCR_QUEUE_SATURATED: 'same-key',
  SERVICE_OVERLOADED: 'same-key',
  MAINTENANCE_MODE: 'same-key',
  // The same key is still being worked on. Waiting and sending it again ends in the stored answer.
  REQUEST_IN_PROGRESS: 'same-key',
  // No answer reached the SDK. The request may have been processed; the same key makes that harmless.
  CONNECTION_FAILED: 'same-key',
  CLIENT_TIMEOUT: 'same-key',
  RESPONSE_UNREADABLE: 'same-key',

  // Stored as final with the hold released: the same key only replays the failure.
  UPSTREAM_TIMEOUT: 'new-key-if-sdk-key',
  NO_PROVIDER_AVAILABLE: 'new-key-if-sdk-key',
  UPSTREAM_UNAVAILABLE: 'new-key-if-sdk-key',
  INTERNAL_ERROR: 'new-key-if-sdk-key',
}

/**
 * Anything not in `RETRY_RULES` is never retried automatically. Own keys only: a bare `RETRY_RULES[code]` would answer
 * `Object.prototype`'s members (`constructor`, `toString`), and anything that is not one of the three rules would then
 * fall through to a retry.
 */
export function retryRuleFor(code: string): RetryRule {
  return Object.hasOwn(RETRY_RULES, code) ? (RETRY_RULES[code] ?? 'never') : 'never'
}

export const RETRY_TIMING = {
  /** Full-jitter backoff: a random delay in [0, min(maxDelayMs, baseDelayMs × 2^(attempt − 1))]. */
  baseDelayMs: 500,
  maxDelayMs: 8_000,
  /** `REQUEST_IN_PROGRESS` sends no `Retry-After` today (platform follow-up F-5); never poll it faster than this. */
  inProgressFloorMs: 1_000,
  /**
   * A `Retry-After` longer than this is not waited for: `MAINTENANCE_MODE` asks for 30 to 60 seconds, and a caller is
   * better served by the error (which carries `retryAfterSeconds`) than by a call that hangs for a minute.
   */
  maxRetryAfterSeconds: 30,
} as const

export interface RetryDecisionInput {
  readonly code: string
  /** Attempts already made, counting the first: 1 after the first failure. */
  readonly attempt: number
  readonly maxRetries: number
  readonly method: 'GET' | 'POST'
  /** Who chose the idempotency key. `null` for a GET, which carries none. */
  readonly keyOrigin: 'sdk' | 'caller' | null
  /** From the `Retry-After` header, or `details.retryAfterSeconds`; `null` when absent. */
  readonly retryAfterSeconds: number | null
  /** Injected by tests; defaults to `Math.random`. */
  readonly random?: () => number
}

export type RetryDecision =
  | { readonly retry: false; readonly reason: string }
  | { readonly retry: true; readonly delayMs: number; readonly newIdempotencyKey: boolean }

export function decideRetry(input: RetryDecisionInput): RetryDecision {
  if (input.attempt > input.maxRetries) {
    return { retry: false, reason: 'retries exhausted' }
  }

  const rule = retryRuleFor(input.code)
  if (rule === 'never') {
    return { retry: false, reason: `${input.code} is never retried automatically` }
  }

  let newIdempotencyKey = false
  if (rule === 'new-key-if-sdk-key' && input.method === 'POST') {
    if (input.keyOrigin !== 'sdk') {
      return {
        retry: false,
        reason: `${input.code} replays under the same idempotency key; retry with a new key if you intend a new request`,
      }
    }
    newIdempotencyKey = true
  }

  if (input.retryAfterSeconds !== null) {
    if (input.retryAfterSeconds > RETRY_TIMING.maxRetryAfterSeconds) {
      return { retry: false, reason: `the platform asked to wait ${input.retryAfterSeconds} s` }
    }
    return { retry: true, delayMs: Math.max(0, input.retryAfterSeconds * 1000), newIdempotencyKey }
  }

  const random = input.random ?? Math.random
  const ceiling = Math.min(
    RETRY_TIMING.maxDelayMs,
    RETRY_TIMING.baseDelayMs * 2 ** (input.attempt - 1),
  )
  let delayMs = Math.floor(random() * ceiling)
  if (input.code === 'REQUEST_IN_PROGRESS')
    delayMs = Math.max(delayMs, RETRY_TIMING.inProgressFloorMs)
  return { retry: true, delayMs, newIdempotencyKey }
}
