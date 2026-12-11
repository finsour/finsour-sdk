import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { WEBHOOK_TOLERANCE_SECONDS } from '../../src/contract'
import { WebhookSignatureError } from '../../src/core/errors'
import { verifyWebhook } from '../../src/webhooks'

// `webhook-vectors.json` was made by running the platform's own signer, so these cases hold this verifier to the
// real thing rather than to a reading of it. Case f has TWO bodies: `signedRawBody` is what was signed and `rawBody`
// is the altered one a receiver sees.
interface Vector {
  readonly name: string
  readonly rawBody: string
  readonly signedRawBody?: string
  readonly timestamp: number
  readonly signingSecrets: readonly string[]
  readonly header: string
  readonly verify: {
    readonly secrets: readonly string[]
    readonly nowSeconds: number
    readonly expected: 'valid' | 'invalid'
    readonly platformVerdict: { readonly valid: boolean; readonly reason?: string }
  }
}

const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/webhook-vectors.json', import.meta.url), 'utf8'),
) as readonly Vector[]

function vector(letter: string): Vector {
  const found = vectors.find((v) => v.name.startsWith(`${letter})`))
  if (found === undefined) throw new Error(`no vector ${letter}`)
  return found
}

/** An independent signer (Node's own HMAC), not the code under test. */
function hmacHex(secret: string, timestamp: number, body: string | Uint8Array): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex')
}

function reasonOf(error: unknown): unknown {
  return (error as { details?: { reason?: unknown } }).details?.reason
}

const SECRET = 'whsec_test_secret_one_for_unit_tests'
const OTHER_SECRET = 'whsec_test_secret_two_for_unit_tests'
const EVENT = {
  id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  deliveryId: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
  type: 'ocr.job.completed',
  apiVersion: '2026-09-01',
  environment: 'SANDBOX',
  createdAt: '2026-10-13T10:00:00.000Z',
  attempt: 1,
  data: { jobId: '01ARZ3NDEKTSV4RRFFQ69G5FAX' },
}

function signed(body: string, timestamp = 1_791_000_000, secret = SECRET): string {
  return `t=${timestamp},v1=${hmacHex(secret, timestamp, body)}`
}

describe('the platform vectors', () => {
  it('has all six cases', () => {
    expect(vectors.map((v) => v.name.slice(0, 2))).toEqual(['a)', 'b)', 'c)', 'd)', 'e)', 'f)'])
  })

  it.each(vectors.map((v) => [v.name, v] as const))('%s', async (_name, v) => {
    const attempt = verifyWebhook({
      rawBody: v.rawBody,
      signatureHeader: v.header,
      secrets: v.verify.secrets,
      nowSeconds: v.verify.nowSeconds,
    })

    if (v.verify.expected === 'valid') {
      const event = await attempt
      expect(event.id).toBe((JSON.parse(v.rawBody) as { id: string }).id)
    } else {
      const error = await attempt.catch((e: unknown) => e)
      expect(error).toBeInstanceOf(WebhookSignatureError)
      expect(error).toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
      // The same verdict name the platform's own verifier gave.
      expect(reasonOf(error)).toBe(v.verify.platformVerdict.reason)
    }
  })

  it('verifies the same body as bytes', async () => {
    const v = vector('a')
    const event = await verifyWebhook({
      rawBody: new TextEncoder().encode(v.rawBody),
      signatureHeader: v.header,
      secrets: v.verify.secrets[0] ?? '',
      nowSeconds: v.verify.nowSeconds,
    })
    expect(event.type).toBe('ocr.job.completed')
  })

  // A guard on the fixtures themselves: an independent signer must reproduce every header, so a corrupted vector
  // fails here with its name instead of passing a verifier that is wrong in the same way.
  it.each(vectors.map((v) => [v.name, v] as const))(
    'the header of %s is what the signing secrets produce',
    (_name, v) => {
      const body = v.signedRawBody ?? v.rawBody
      expect(v.header.startsWith(`t=${v.timestamp},`)).toBe(true)
      for (const secret of v.signingSecrets) {
        expect(v.header).toContain(`v1=${hmacHex(secret, v.timestamp, body)}`)
      }
    },
  )
})

describe('the tolerance', () => {
  const v = vector('a')
  const verifyAt = (offset: number, toleranceSeconds?: number) =>
    verifyWebhook({
      rawBody: v.rawBody,
      signatureHeader: v.header,
      secrets: v.verify.secrets,
      nowSeconds: v.timestamp + offset,
      ...(toleranceSeconds === undefined ? {} : { toleranceSeconds }),
    })

  it('defaults to 300 seconds', () => {
    expect(WEBHOOK_TOLERANCE_SECONDS).toBe(300)
  })

  it.each([0, 1, 300, -1, -300])(
    'accepts a clock %i seconds from the timestamp',
    async (offset) => {
      await expect(verifyAt(offset)).resolves.toMatchObject({ type: 'ocr.job.completed' })
    },
  )

  it.each([301, 3600, -301, -3600])(
    'refuses a clock %i seconds from the timestamp as STALE',
    async (offset) => {
      const error = await verifyAt(offset).catch((e: unknown) => e)
      expect(error).toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
      expect(reasonOf(error)).toBe('STALE')
    },
  )

  it('honours a tighter tolerance, in both directions', async () => {
    await expect(verifyAt(60, 60)).resolves.toBeDefined()
    await expect(verifyAt(-60, 60)).resolves.toBeDefined()
    expect(reasonOf(await verifyAt(61, 60).catch((e: unknown) => e))).toBe('STALE')
    expect(reasonOf(await verifyAt(-61, 60).catch((e: unknown) => e))).toBe('STALE')
  })

  it('honours a looser tolerance', async () => {
    await expect(verifyAt(3000, 3600)).resolves.toBeDefined()
  })

  it('checks the age before the signature, so a stale forgery is STALE and not MISMATCH', async () => {
    const error = await verifyWebhook({
      rawBody: 'not what was signed',
      signatureHeader: v.header,
      secrets: v.verify.secrets,
      nowSeconds: v.timestamp + 10_000,
    }).catch((e: unknown) => e)
    expect(reasonOf(error)).toBe('STALE')
  })

  it('reads the clock when nowSeconds is left out', async () => {
    const now = Math.floor(Date.now() / 1000)
    const body = JSON.stringify(EVENT)
    await expect(
      verifyWebhook({ rawBody: body, signatureHeader: signed(body, now), secrets: SECRET }),
    ).resolves.toMatchObject({ id: EVENT.id })

    const old = await verifyWebhook({
      rawBody: body,
      signatureHeader: signed(body, now - 3600),
      secrets: SECRET,
    }).catch((e: unknown) => e)
    expect(reasonOf(old)).toBe('STALE')
  })

  it.each([Number.NaN, -1])(
    'refuses a tolerance of %s as a bad input',
    async (toleranceSeconds) => {
      await expect(verifyAt(0, toleranceSeconds)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    },
  )
})

describe('the header', () => {
  const body = JSON.stringify(EVENT)
  const t = 1_791_000_000
  const good = hmacHex(SECRET, t, body)
  const verify = (signatureHeader: unknown) =>
    verifyWebhook({
      rawBody: body,
      signatureHeader: signatureHeader as string,
      secrets: SECRET,
      nowSeconds: t,
    })

  it.each([
    ['empty', ''],
    ['not a header at all', 'garbage'],
    ['a timestamp that is not a number', `t=abc,v1=${good}`],
    ['a negative timestamp', `t=-5,v1=${good}`],
    ['a timestamp with 13 digits', `t=1791000000000,v1=${good}`],
    ['no timestamp', `v1=${good}`],
    ['no signature', `t=${t}`],
    ['a signature that is not hex', `t=${t},v1=${'z'.repeat(64)}`],
    ['a signature one character short', `t=${t},v1=${good.slice(1)}`],
    ['a signature in uppercase', `t=${t},v1=${good.toUpperCase()}`],
    ['two timestamps', `t=${t},t=${t},v1=${good}`],
    ['a trailing comma', `t=${t},v1=${good},`],
    ['a part with no equals sign', `t=${t},v1=${good},oops`],
    ['a bare v1', `t=${t},v1`],
    ['undefined', undefined],
    ['a number', 12345],
  ])('refuses %s as MALFORMED', async (_label, header) => {
    const error = await verify(header).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(WebhookSignatureError)
    expect(error).toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    expect(reasonOf(error)).toBe('MALFORMED')
  })

  it('ignores keys it does not know, so a future v2 can ride beside v1', async () => {
    await expect(
      verify(`t=${t},v1=${good},v2=${'a'.repeat(64)},extra=whatever`),
    ).resolves.toMatchObject({
      id: EVENT.id,
    })
  })

  it('accepts the parts in any order and with spaces around them', async () => {
    await expect(verify(`v1=${good},t=${t}`)).resolves.toBeDefined()
    await expect(verify(`t=${t}, v1=${good}`)).resolves.toBeDefined()
  })

  it('accepts a header of which only one of two v1 values matches', async () => {
    const stale = 'f'.repeat(64)
    await expect(verify(`t=${t},v1=${stale},v1=${good}`)).resolves.toBeDefined()
    await expect(verify(`t=${t},v1=${good},v1=${stale}`)).resolves.toBeDefined()
  })
})

describe('the secrets', () => {
  const body = JSON.stringify(EVENT)
  const t = 1_791_000_000
  const header = signed(body, t)
  const verify = (secrets: string | readonly string[]) =>
    verifyWebhook({ rawBody: body, signatureHeader: header, secrets, nowSeconds: t })

  it('takes one secret as a string or as a list', async () => {
    await expect(verify(SECRET)).resolves.toBeDefined()
    await expect(verify([SECRET])).resolves.toBeDefined()
  })

  it('accepts when any of two secrets matches, in either position (a rotation)', async () => {
    await expect(verify([SECRET, OTHER_SECRET])).resolves.toBeDefined()
    await expect(verify([OTHER_SECRET, SECRET])).resolves.toBeDefined()
  })

  it('refuses when none matches, as MISMATCH, without echoing a secret', async () => {
    const error = await verify([OTHER_SECRET, 'whsec_test_secret_three']).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    expect(reasonOf(error)).toBe('MISMATCH')
    const text = `${(error as Error).message} ${JSON.stringify(error)}`
    expect(text).not.toContain('whsec_test_secret')
    expect(text).not.toContain(header)
  })

  it('uses the whole secret string as the key: the part after the prefix is a different key', async () => {
    // The platform signs with the `whsec_...` text AS GIVEN (the vectors above prove that); nothing is stripped or
    // decoded, so the bare remainder does not verify.
    const stripped = SECRET.slice('whsec_'.length)
    const error = await verify(stripped).catch((e: unknown) => e)
    expect(reasonOf(error)).toBe('MISMATCH')
  })

  const unusable: ReadonlyArray<readonly [string, string | readonly string[]]> = [
    ['an empty list', []],
    ['a list holding only an empty secret', ['']],
    ['a list with an empty secret beside a good one', [SECRET, '']],
    ['an empty string', ''],
  ]

  it.each(unusable)(
    'refuses %s as a bad input, not as a bad signature',
    async (_label, secrets) => {
      await expect(verify(secrets)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    },
  )
})

describe('the body', () => {
  const t = 1_791_000_000
  const verify = (rawBody: string | Uint8Array, signatureHeader: string) =>
    verifyWebhook({ rawBody, signatureHeader, secrets: SECRET, nowSeconds: t })

  it('is verified over its exact bytes: the same JSON re-serialised does not verify', async () => {
    const original = JSON.stringify(EVENT)
    const header = signed(original, t)
    const reformatted = JSON.stringify(JSON.parse(original), null, 2)

    const error = await verify(reformatted, header).catch((e: unknown) => e)

    expect(reasonOf(error)).toBe('MISMATCH')
  })

  it('verifies a body with non-ASCII text as a string and as bytes', async () => {
    const body = JSON.stringify({ ...EVENT, data: { note: 'café ₹ \u{1F44D}' } })
    const header = signed(body, t)

    await expect(verify(body, header)).resolves.toMatchObject({ id: EVENT.id })
    await expect(verify(new TextEncoder().encode(body), header)).resolves.toMatchObject({
      id: EVENT.id,
    })
  })

  it('does not change the bytes it was given', async () => {
    const bytes = new TextEncoder().encode(JSON.stringify(EVENT))
    const before = bytes.slice()
    await verify(bytes, signed(JSON.stringify(EVENT), t))
    expect(bytes).toEqual(before)
  })

  it('refuses a parsed object as a bad input and says what to do', async () => {
    const error = await verifyWebhook({
      rawBody: EVENT as unknown as string,
      signatureHeader: signed(JSON.stringify(EVENT), t),
      secrets: SECRET,
      nowSeconds: t,
    }).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'INVALID_INPUT' })
    expect((error as Error).message).toContain('raw body')
  })

  it('returns the event as sent', async () => {
    const body = JSON.stringify(EVENT)
    await expect(verify(body, signed(body, t))).resolves.toEqual(EVENT)
  })

  it.each([
    ['not JSON', 'this is not json'],
    ['a JSON array', '[1,2,3]'],
    ['a JSON string', '"event"'],
    ['an object without an id', JSON.stringify({ ...EVENT, id: undefined })],
    ['an object without a type', JSON.stringify({ ...EVENT, type: undefined })],
    ['an object with an unknown environment', JSON.stringify({ ...EVENT, environment: 'sandbox' })],
    ['an object with a fractional attempt', JSON.stringify({ ...EVENT, attempt: 1.5 })],
    ['an object whose data is not an object', JSON.stringify({ ...EVENT, data: 'x' })],
  ])('refuses a validly signed body that is %s, as MALFORMED', async (_label, body) => {
    const error = await verify(body, signed(body, t)).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' })
    expect(reasonOf(error)).toBe('MALFORMED')
  })

  it('does not refuse an event type it has not heard of, since the signature is genuine', async () => {
    const body = JSON.stringify({ ...EVENT, type: 'finsour.something.new' })
    await expect(verify(body, signed(body, t))).resolves.toMatchObject({
      type: 'finsour.something.new',
    })
  })
})
