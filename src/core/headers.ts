// Reading the platform's response headers. Both parsers return `null` rather than guess: a rate-limit reading that is
// half there, or a `Retry-After` the SDK cannot interpret, is treated as absent, and the retry policy then falls
// back to its own backoff.

import { RESPONSE_HEADERS, type RateLimitInfo } from '../contract'

function toNumber(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null
  const value = Number(raw.trim())
  return Number.isFinite(value) ? value : null
}

/**
 * `X-RateLimit-Limit`, `-Remaining` and `-Reset`, all three or none. `Reset` is seconds until the bucket is full again,
 * NOT an epoch time, so it is kept as `resetSeconds` and never converted to a date.
 */
export function parseRateLimit(headers: Headers): RateLimitInfo | null {
  const limit = toNumber(headers.get(RESPONSE_HEADERS.rateLimitLimit))
  const remaining = toNumber(headers.get(RESPONSE_HEADERS.rateLimitRemaining))
  const resetSeconds = toNumber(headers.get(RESPONSE_HEADERS.rateLimitReset))
  if (limit === null || remaining === null || resetSeconds === null) return null
  return { limit, remaining, resetSeconds }
}

/**
 * `Retry-After` as whole seconds to wait: either a non-negative integer, or an HTTP date turned into seconds from
 * `nowMs` (never below 0). `nowMs` is a parameter only so a test needs no real clock.
 *
 * An HTTP date must contain a letter ("Wed, 21 Oct 2026 ..."). Without that guard `Date.parse('2')` and its kin read a
 * stray number as a date in 2001, and a malformed header would become a wait of years.
 */
export function parseRetryAfter(headers: Headers, nowMs: number = Date.now()): number | null {
  const raw = headers.get(RESPONSE_HEADERS.retryAfter)?.trim()
  if (raw === undefined || raw === '') return null
  if (/^\d+$/.test(raw)) return Number(raw)
  if (!/[A-Za-z]/.test(raw)) return null
  const at = Date.parse(raw)
  if (Number.isNaN(at)) return null
  return Math.max(0, Math.ceil((at - nowMs) / 1000))
}
