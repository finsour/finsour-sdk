// The retry loop. It owns three things and nothing else: WHEN to try again (asked of `decideRetry`, the only place
// those rules live), WHICH idempotency key the next attempt carries, and the abortable wait between attempts.
//
// WHY THE KEY LIVES HERE AND NOT IN THE TRANSPORT: the key is the one value that decides whether a retry is harmless
// or charges a customer twice. `decideRetry` says `newIdempotencyKey: true` only when the platform stored the failure
// as final AND released the hold AND the SDK chose the key, and this loop is the only code that acts on that. Every
// other path reuses the key the call began with.
//
// WHAT IS THROWN: when `decideRetry` says no, the LAST error, unchanged: same class, same `code`, same key. A retried
// call never turns one failure into another, so what the caller catches is what the platform (or the network) said.
// The one exception is the caller's own abort during the wait, which is `ABORTED` with the last error as its `cause`.
//
// REJECTED: retrying on the wire's `retryable: true`. That flag is written for a person; five of its codes replay
// under the same key or must never be retried (see `retry-policy.ts`).

// The loop is sequential on purpose: each attempt must finish (and be judged) before the next one is sent.
/* oxlint-disable no-await-in-loop */

import type { Logger } from '../contract'
import { clientError, isFinsourError, type FinsourError } from './errors'
import { newIdempotencyKey } from './idempotency'
import { decideRetry, RETRY_RULES } from './retry-policy'

/** Resolves after `ms`, or rejects as soon as `signal` aborts. Tests inject one that records and returns at once. */
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('aborted'))
      return
    }
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal?.reason ?? new Error('aborted'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export interface RetryConfig {
  readonly method: 'GET' | 'POST'
  /** Who chose the first attempt's key: `null` for a GET. */
  readonly keyOrigin: 'sdk' | 'caller' | null
  /** The first attempt's key: `null` for a GET. */
  readonly idempotencyKey: string | null
  /** Automatic retries after the first attempt. */
  readonly maxRetries: number
  readonly signal: AbortSignal | undefined
  readonly logger: Logger
  readonly sleep: Sleep
  readonly random: () => number
}

/**
 * Runs `attempt` with the key it should use, again after each failure the policy allows. `attempt` throws a
 * `FinsourError` on failure; anything else (a bug) is rethrown at once, because the policy has no rule for it.
 */
export async function withRetries<T>(
  config: RetryConfig,
  attempt: (idempotencyKey: string | null) => Promise<T>,
): Promise<T> {
  let key = config.idempotencyKey
  let attempts = 0

  for (;;) {
    attempts += 1
    try {
      return await attempt(key)
    } catch (error) {
      if (!isFinsourError(error)) throw error

      // `RETRY_RULES[code]` on a code like "constructor" would read Object's own members, so only a code the table
      // actually names is passed on; anything else is asked about as a code that is never retried.
      const code = Object.prototype.hasOwnProperty.call(RETRY_RULES, error.code)
        ? error.code
        : 'NOT_RETRIED'
      const decision = decideRetry({
        code,
        attempt: attempts,
        maxRetries: config.maxRetries,
        method: config.method,
        keyOrigin: config.keyOrigin,
        retryAfterSeconds: error.retryAfterSeconds,
        random: config.random,
      })

      if (!decision.retry) {
        config.logger.debug?.('not retrying', { code: error.code, attempt: attempts })
        throw error
      }

      config.logger.debug?.('retrying', {
        code: error.code,
        attempt: attempts,
        delayMs: decision.delayMs,
      })

      try {
        await config.sleep(decision.delayMs, config.signal)
      } catch (cause) {
        if (config.signal?.aborted) throw abortedWhileWaiting(error)
        throw cause
      }
      if (config.signal?.aborted) throw abortedWhileWaiting(error)

      if (decision.newIdempotencyKey) key = newIdempotencyKey()
    }
  }
}

/** The caller's abort during the wait. The failure that caused the wait stays reachable as `cause`. */
function abortedWhileWaiting(last: FinsourError): FinsourError {
  return clientError('ABORTED', 'The call was aborted while waiting to retry.', {
    requestId: last.requestId,
    clientRequestId: last.clientRequestId,
    idempotencyKey: last.idempotencyKey,
    cause: last,
  })
}
