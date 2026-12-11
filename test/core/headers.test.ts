// Response-header parsing (`parseRateLimit`, `parseRetryAfter`) and the two generated ids. The parsers return null
// rather than guess, so the cases are mostly the inputs a proxy or a half-upgraded server could send.

import { describe, expect, it } from 'vitest'
import { CLIENT_REQUEST_ID_PATTERN, IDEMPOTENCY_KEY_PATTERN } from '../../src/contract'
import { parseRateLimit, parseRetryAfter } from '../../src/core/headers'
import { newClientRequestId, newIdempotencyKey } from '../../src/core/idempotency'

function headers(values: Record<string, string>): Headers {
  return new Headers(values)
}

describe('parseRateLimit', () => {
  it('reads all three headers, with Reset as seconds and not as a date', () => {
    expect(
      parseRateLimit(
        headers({
          'X-RateLimit-Limit': '60',
          'X-RateLimit-Remaining': '41',
          'X-RateLimit-Reset': '17',
        }),
      ),
    ).toEqual({ limit: 60, remaining: 41, resetSeconds: 17 })
  })

  it('accepts a remaining of 0', () => {
    expect(
      parseRateLimit(
        headers({
          'x-ratelimit-limit': '60',
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': '3',
        }),
      ),
    ).toEqual({ limit: 60, remaining: 0, resetSeconds: 3 })
  })

  it.each([
    ['none', {}],
    ['only the limit', { 'x-ratelimit-limit': '60' }],
    ['no reset', { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '1' }],
    [
      'a non-numeric value',
      { 'x-ratelimit-limit': 'sixty', 'x-ratelimit-remaining': '1', 'x-ratelimit-reset': '3' },
    ],
    [
      'an empty value',
      { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '', 'x-ratelimit-reset': '3' },
    ],
    [
      'an infinite value',
      { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': 'Infinity', 'x-ratelimit-reset': '3' },
    ],
  ])('returns null for %s', (_label, values) => {
    expect(parseRateLimit(headers(values))).toBeNull()
  })
})

describe('parseRetryAfter', () => {
  const NOW = Date.parse('2026-10-13T10:00:00Z')

  it('reads integer seconds', () => {
    expect(parseRetryAfter(headers({ 'Retry-After': '2' }), NOW)).toBe(2)
    expect(parseRetryAfter(headers({ 'retry-after': '0' }), NOW)).toBe(0)
    expect(parseRetryAfter(headers({ 'retry-after': ' 45 ' }), NOW)).toBe(45)
  })

  it('turns an HTTP date into seconds from now', () => {
    expect(parseRetryAfter(headers({ 'retry-after': 'Tue, 13 Oct 2026 10:00:30 GMT' }), NOW)).toBe(
      30,
    )
  })

  it('rounds a fractional wait up, so the SDK never wakes early', () => {
    expect(
      parseRetryAfter(headers({ 'retry-after': 'Tue, 13 Oct 2026 10:00:00 GMT' }), NOW - 500),
    ).toBe(1)
  })

  it('is never below 0 for a date in the past', () => {
    expect(parseRetryAfter(headers({ 'retry-after': 'Tue, 13 Oct 2026 09:00:00 GMT' }), NOW)).toBe(
      0,
    )
  })

  it.each([
    ['absent', {}],
    ['empty', { 'retry-after': '' }],
    ['a decimal', { 'retry-after': '1.5' }],
    ['a negative', { 'retry-after': '-5' }],
    ['a bare number that Date.parse would read as a year', { 'retry-after': '2026-10' }],
    ['words that are not a date', { 'retry-after': 'soon' }],
  ])('returns null when it is %s', (_label, values) => {
    expect(parseRetryAfter(headers(values), NOW)).toBeNull()
  })

  it('defaults to the real clock', () => {
    const inTenSeconds = new Date(Date.now() + 10_000).toUTCString()
    const seconds = parseRetryAfter(headers({ 'retry-after': inTenSeconds }))
    expect(seconds).toBeGreaterThanOrEqual(9)
    expect(seconds).toBeLessThanOrEqual(11)
  })
})

describe('the generated ids', () => {
  it('newIdempotencyKey is sdk- plus a UUID and satisfies the platform pattern', () => {
    const key = newIdempotencyKey()
    expect(key).toMatch(/^sdk-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(IDEMPOTENCY_KEY_PATTERN.test(key)).toBe(true)
  })

  it('newClientRequestId is req_ plus 32 hex characters and satisfies the platform pattern', () => {
    const id = newClientRequestId()
    expect(id).toMatch(/^req_[0-9a-f]{32}$/)
    expect(CLIENT_REQUEST_ID_PATTERN.test(id)).toBe(true)
  })

  it('never repeats', () => {
    const keys = new Set(Array.from({ length: 500 }, () => newIdempotencyKey()))
    const ids = new Set(Array.from({ length: 500 }, () => newClientRequestId()))
    expect(keys.size).toBe(500)
    expect(ids.size).toBe(500)
  })
})
