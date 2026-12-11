// The two ids the SDK mints itself. Both come from Web Crypto's `randomUUID()`, never `Math.random()`: an
// idempotency key that two callers could generate alike would replay one customer's answer to another.
//
// The platform's key alphabet is `[A-Za-z0-9._:-]`, 8 to 255 characters (`IDEMPOTENCY_KEY_PATTERN`), and the
// correlation id's is `[A-Za-z0-9_-]`, 8 to 64 (`CLIENT_REQUEST_ID_PATTERN`). A UUID with its dashes is inside both.
// The `sdk-` prefix is how a key in a support ticket is told apart from one a caller chose.

/** A fresh idempotency key: `sdk-` plus a random UUID, 40 characters. */
export function newIdempotencyKey(): string {
  return `sdk-${crypto.randomUUID()}`
}

/** A fresh correlation id for `X-Request-Id`: `req_` plus 32 hex characters, 36 in all. */
export function newClientRequestId(): string {
  return `req_${crypto.randomUUID().replaceAll('-', '')}`
}
