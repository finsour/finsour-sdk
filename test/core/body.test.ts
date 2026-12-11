// `buildRequestBody`: the platform's `{ input, options? }` from what a caller passes. The cases that matter are the
// ones that keep the SDK from sending something the platform refuses or from saying something the caller did not: a
// `webhookUrl` smuggled in through a cast, an `options` object full of the SDK's own knobs, and a consent record the
// SDK would have completed on the caller's behalf.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RequestOptions } from '../../src/contract'
import { buildRequestBody } from '../../src/core/body'

afterEach(() => {
  vi.useRealTimers()
})

describe('buildRequestBody', () => {
  it('returns just the input when there are no options', () => {
    expect(buildRequestBody({ registrationNumber: 'MH12AB1234' }, undefined)).toEqual({
      input: { registrationNumber: 'MH12AB1234' },
    })
  })

  it('omits options when none of the copied fields are set, even if other options are', () => {
    const options: RequestOptions = {
      idempotencyKey: 'order-2026-10-13-0001',
      timeoutMs: 5000,
      maxRetries: 1,
      clientRequestId: 'order-1234-abcd',
      signal: new AbortController().signal,
    }
    const body = buildRequestBody({ a: 1 }, options)
    expect(body).toEqual({ input: { a: 1 } })
    expect('options' in body).toBe(false)
  })

  it('omits options for an empty options object', () => {
    expect('options' in buildRequestBody({ a: 1 }, {})).toBe(false)
  })

  it('copies reference', () => {
    expect(buildRequestBody({ a: 1 }, { reference: 'invoice-77' })).toEqual({
      input: { a: 1 },
      options: { reference: 'invoice-77' },
    })
  })

  it('omits input when it is undefined, and keeps options (a document upload sends options alone)', () => {
    const body = buildRequestBody(undefined, { reference: 'invoice-77' })
    expect('input' in body).toBe(false)
    expect(body).toEqual({ options: { reference: 'invoice-77' } })
  })

  it('keeps an input that is falsy but defined', () => {
    expect(buildRequestBody(null, undefined)).toEqual({ input: null })
    expect(buildRequestBody(0, undefined)).toEqual({ input: 0 })
    expect(buildRequestBody('', undefined)).toEqual({ input: '' })
  })

  it('fills consent.at with the time of the call when the caller gave none', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-13T10:15:30.000Z'))
    const body = buildRequestBody({ a: 1 }, { consent: { obtained: true, purpose: 'kyc' } })
    expect(body.options?.consent).toEqual({
      obtained: true,
      at: '2026-10-13T10:15:30.000Z',
      purpose: 'kyc',
    })
  })

  it('keeps a consent.at the caller gave', () => {
    const body = buildRequestBody(
      { a: 1 },
      { consent: { obtained: true, purpose: 'kyc', at: '2026-09-01T10:00:00Z' } },
    )
    expect(body.options?.consent?.at).toBe('2026-09-01T10:00:00Z')
  })

  it('copies the consent fields as given and never invents obtained', () => {
    // A JS caller (or a model) that passes obtained: false is not turned into a yes.
    const body = buildRequestBody(
      { a: 1 },
      {
        consent: { obtained: false as unknown as true, purpose: 'kyc', at: '2026-09-01T10:00:00Z' },
      },
    )
    expect(body.options?.consent?.obtained).toBe(false)
  })

  it('copies only the named consent fields', () => {
    // Cast through unknown to the real `ConsentInput`, so `consent` is present and never `undefined` (which
    // `exactOptionalPropertyTypes` refuses on an optional property).
    const smuggled = {
      obtained: true,
      purpose: 'kyc',
      at: '2026-09-01T10:00:00Z',
      extra: 'x',
    } as unknown as NonNullable<RequestOptions['consent']>
    const body = buildRequestBody({ a: 1 }, { consent: smuggled })
    expect(Object.keys(body.options?.consent ?? {}).sort()).toEqual(['at', 'obtained', 'purpose'])
  })

  it('never sends webhookUrl, even when it is smuggled in through a cast', () => {
    const options = {
      reference: 'invoice-77',
      webhookUrl: 'https://callbacks.example.test/hook',
    } as unknown as RequestOptions
    const body = buildRequestBody({ a: 1 }, options)
    expect(JSON.stringify(body)).not.toContain('webhookUrl')
    expect(JSON.stringify(body)).not.toContain('callbacks.example.test')
    expect(body.options).toEqual({ reference: 'invoice-77' })
  })

  it('never sends any option name beyond reference and consent', () => {
    const options = {
      reference: 'r-1',
      consent: { obtained: true, purpose: 'kyc', at: '2026-09-01T10:00:00Z' },
      webhookUrl: 'https://x.example.test',
      idempotencyKey: 'order-2026-10-13-0001',
      environment: 'PRODUCTION',
      anything: 'else',
    } as unknown as RequestOptions
    const body = buildRequestBody({ a: 1 }, options)
    expect(Object.keys(body.options ?? {}).sort()).toEqual(['consent', 'reference'])
  })

  it('does not modify the caller options or the input', () => {
    const input = { registrationNumber: 'MH12AB1234' }
    const options: RequestOptions = { consent: { obtained: true, purpose: 'kyc' } }
    buildRequestBody(input, options)
    expect(options.consent).toEqual({ obtained: true, purpose: 'kyc' })
    expect(input).toEqual({ registrationNumber: 'MH12AB1234' })
  })
})
