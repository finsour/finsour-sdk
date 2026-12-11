// The error classes and the two factories. The table-driven cases are the proof that `ERROR_CLASS_BY_CODE` is honoured
// for every code the contract names: each server code is built from a platform envelope through `errorFromResponse`,
// each client code through `clientError`, and the result must be an instance of the class the frozen table names, found
// by NAME on the module (so a class missing from `errors.ts` fails here and not at some caller's `instanceof`).

import { describe, expect, it } from 'vitest'
import {
  CLIENT_ERROR_CODES,
  ERROR_CLASS_BY_CODE,
  SERVER_ERROR_CODES,
  type ClientErrorCode,
  type ErrorClassName,
  type ErrorContext,
  type ServerErrorCode,
} from '../../src/contract'
import * as errors from '../../src/core/errors'
import { failureBody } from './helpers'

type ErrorClassConstructor = new (
  code: string,
  message: string,
  ctx?: ErrorContext,
) => errors.FinsourError

const CLASS_NAMES: readonly ErrorClassName[] = [
  'AuthenticationError',
  'PermissionError',
  'NotFoundError',
  'InvalidRequestError',
  'ApiVersionError',
  'InsufficientBalanceError',
  'ConflictError',
  'OutcomeUncertainError',
  'RateLimitError',
  'UpstreamError',
  'ServerError',
  'DocumentError',
  'DigilockerError',
  'ConnectionError',
  'WaitTimeoutError',
  'WebhookSignatureError',
]

function classNamed(name: ErrorClassName): ErrorClassConstructor {
  const found = (errors as unknown as Record<string, unknown>)[name]
  if (typeof found !== 'function') throw new Error(`errors.ts does not export ${name}`)
  return found as ErrorClassConstructor
}

const SERVER_CASES = SERVER_ERROR_CODES.map((code): [ServerErrorCode, ErrorClassName] => [
  code,
  ERROR_CLASS_BY_CODE[code],
])
const CLIENT_CASES = CLIENT_ERROR_CODES.map((code): [ClientErrorCode, ErrorClassName] => [
  code,
  ERROR_CLASS_BY_CODE[code],
])

describe('the class table', () => {
  it('covers every server and client code and no other', () => {
    expect(Object.keys(ERROR_CLASS_BY_CODE).sort()).toEqual(
      [...SERVER_ERROR_CODES, ...CLIENT_ERROR_CODES].sort(),
    )
  })

  it.each(CLASS_NAMES.map((name): [ErrorClassName] => [name]))(
    '%s exists, extends FinsourError, and sets its own name',
    (name) => {
      const Class = classNamed(name)
      const error = new Class('SOME_CODE', 'A message.', { status: 400 })
      expect(error).toBeInstanceOf(errors.FinsourError)
      expect(error).toBeInstanceOf(Error)
      expect(error).toBeInstanceOf(Class)
      expect(error.name).toBe(name)
      expect(error.code).toBe('SOME_CODE')
      expect(error.status).toBe(400)
    },
  )

  it('uses every class name the table names', () => {
    const used = new Set(Object.values(ERROR_CLASS_BY_CODE))
    expect([...used].sort()).toEqual([...CLASS_NAMES].sort())
  })
})

describe('errorFromResponse: every server code', () => {
  it.each(SERVER_CASES)('%s becomes a %s', (code, className) => {
    const error = errors.errorFromResponse(
      400,
      failureBody(code, { message: 'Platform text.', retryable: true, requestId: 'srv-777' }),
      { clientRequestId: 'req_abcdef12', idempotencyKey: 'key-00000001' },
    )
    const Class = classNamed(className)
    expect(error).toBeInstanceOf(Class)
    expect(error.constructor).toBe(Class)
    expect(error).toBeInstanceOf(errors.FinsourError)
    expect(error.name).toBe(className)
    expect(error.code).toBe(code)
    expect(error.status).toBe(400)
    expect(error.requestId).toBe('srv-777')
    expect(error.clientRequestId).toBe('req_abcdef12')
    expect(error.idempotencyKey).toBe('key-00000001')
    expect(error.retryable).toBe(true)
    expect(error.operationId).toBeNull()
    expect(error.message).toContain('Platform text.')
  })

  it('turns an unknown code into FinsourError itself, keeping the string', () => {
    const error = errors.errorFromResponse(418, failureBody('SOME_FUTURE_CODE'), {})
    expect(error.constructor).toBe(errors.FinsourError)
    expect(error.code).toBe('SOME_FUTURE_CODE')
    expect(error.status).toBe(418)
  })

  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
    'does not read %s off the table as a class name',
    (code) => {
      const error = errors.errorFromResponse(400, failureBody(code), {})
      expect(error.constructor).toBe(errors.FinsourError)
      expect(error.code).toBe(code)
    },
  )
})

describe('errorFromResponse: the rest of the envelope', () => {
  it('prefers the body requestId and falls back to the context, then null', () => {
    const bare = {
      success: false,
      error: { code: 'NOT_FOUND', message: 'Missing.', retryable: false },
    }
    expect(
      errors.errorFromResponse(404, failureBody('NOT_FOUND', { requestId: 'from-body' }), {
        requestId: 'from-ctx',
      }).requestId,
    ).toBe('from-body')
    expect(errors.errorFromResponse(404, bare, { requestId: 'from-ctx' }).requestId).toBe(
      'from-ctx',
    )
    expect(errors.errorFromResponse(404, bare, {}).requestId).toBeNull()
  })

  it('takes retryAfterSeconds from the context first, then details, else null', () => {
    const withDetails = failureBody('RATE_LIMITED', { details: { retryAfterSeconds: 9 } })
    expect(
      errors.errorFromResponse(429, withDetails, { retryAfterSeconds: 5 }).retryAfterSeconds,
    ).toBe(5)
    expect(
      errors.errorFromResponse(429, withDetails, { retryAfterSeconds: null }).retryAfterSeconds,
    ).toBe(9)
    expect(errors.errorFromResponse(429, withDetails, {}).retryAfterSeconds).toBe(9)
    expect(
      errors.errorFromResponse(429, failureBody('RATE_LIMITED'), {}).retryAfterSeconds,
    ).toBeNull()
  })

  it.each([[-1], ['3'], [Number.NaN], [null]])(
    'ignores a details.retryAfterSeconds of %j',
    (value) => {
      const body = failureBody('RATE_LIMITED', { details: { retryAfterSeconds: value } })
      expect(errors.errorFromResponse(429, body, {}).retryAfterSeconds).toBeNull()
    },
  )

  it('exposes RateLimitError.retryAfterSeconds', () => {
    const error = new errors.RateLimitError('RATE_LIMITED', 'Slow down.', { retryAfterSeconds: 4 })
    expect(error.retryAfterSeconds).toBe(4)
  })

  it('keeps string fields and details, and drops other entries of fields', () => {
    const body = failureBody('VALIDATION_FAILED', {
      fields: { 'input.registrationNumber': 'is required', 'input.other': 3 as unknown as string },
      details: { requiredScope: 'vehicle:read' },
    })
    const error = errors.errorFromResponse(422, body, {})
    expect(error.fields).toEqual({ 'input.registrationNumber': 'is required' })
    expect(error.details).toEqual({ requiredScope: 'vehicle:read' })
  })

  it('leaves fields and details undefined when the platform sent none', () => {
    const error = errors.errorFromResponse(404, failureBody('NOT_FOUND'), {})
    expect(error.fields).toBeUndefined()
    expect(error.details).toBeUndefined()
  })

  it('uses the wire retryable flag, and the context when the wire has none', () => {
    expect(
      errors.errorFromResponse(500, failureBody('INTERNAL_ERROR', { retryable: true }), {})
        .retryable,
    ).toBe(true)
    expect(
      errors.errorFromResponse(500, failureBody('INTERNAL_ERROR', { retryable: false }), {
        retryable: true,
      }).retryable,
    ).toBe(false)
    const noFlag = { success: false, error: { code: 'INTERNAL_ERROR', message: 'Oops.' } }
    expect(errors.errorFromResponse(500, noFlag, { retryable: true }).retryable).toBe(true)
    expect(errors.errorFromResponse(500, noFlag, {}).retryable).toBe(false)
  })

  it('writes a message when the platform sent none', () => {
    const body = { success: false, error: { code: 'NOT_FOUND' }, requestId: 'srv-1' }
    expect(errors.errorFromResponse(404, body, {}).message).toBe(
      'The request failed with NOT_FOUND.',
    )
  })

  it.each([
    ['no error object', { success: false }],
    ['an error with no code', { success: false, error: { message: 'x' } }],
    ['an error with a numeric code', { success: false, error: { code: 500 } }],
    ['a string body', 'Bad Gateway'],
    ['null', null],
    ['an array', []],
  ])('turns a body with %s into RESPONSE_UNREADABLE, keeping the status', (_label, body) => {
    const error = errors.errorFromResponse(502, body, { clientRequestId: 'req_abcdef12' })
    expect(error.code).toBe('RESPONSE_UNREADABLE')
    expect(error).toBeInstanceOf(errors.ConnectionError)
    expect(error.status).toBe(502)
    expect(error.retryable).toBe(true)
    expect(error.clientRequestId).toBe('req_abcdef12')
  })
})

describe('clientError', () => {
  it.each(CLIENT_CASES)('%s becomes a %s with status null', (code, className) => {
    const error = errors.clientError(code, 'Raised by the SDK.', {
      status: 500,
      requestId: 'srv-1',
      clientRequestId: 'req_abcdef12',
    })
    expect(error).toBeInstanceOf(classNamed(className))
    expect(error.name).toBe(className)
    expect(error.code).toBe(code)
    expect(error.message).toBe('Raised by the SDK.')
    expect(error.status).toBeNull()
    expect(error.clientRequestId).toBe('req_abcdef12')
  })

  it.each(CLIENT_ERROR_CODES.map((code): [ClientErrorCode] => [code]))(
    '%s has the right retryable flag, whatever the context says',
    (code) => {
      const retryable =
        code === 'CONNECTION_FAILED' || code === 'CLIENT_TIMEOUT' || code === 'RESPONSE_UNREADABLE'
      expect(errors.clientError(code, 'x', { retryable: !retryable }).retryable).toBe(retryable)
      expect(errors.clientError(code, 'x').retryable).toBe(retryable)
    },
  )

  it('carries the cause, the key and the operation id', () => {
    const cause = new TypeError('fetch failed')
    const error = errors.clientError('CONNECTION_FAILED', 'No answer.', {
      cause,
      idempotencyKey: 'key-00000001',
      operationId: 'vehicle.rc',
    })
    expect(error.cause).toBe(cause)
    expect(error.idempotencyKey).toBe('key-00000001')
    expect(error.operationId).toBe('vehicle.rc')
  })
})

describe('OutcomeUncertainError', () => {
  it('says plainly that the call may have happened, the money is held, and which key to reuse', () => {
    const error = new errors.OutcomeUncertainError('OUTCOME_UNCERTAIN', 'The result is not known', {
      idempotencyKey: 'sdk-1234-5678',
    })
    expect(error.message).toContain('The result is not known.')
    expect(error.message).toContain('may have been carried out')
    expect(error.message).toContain('money is held')
    expect(error.message).toContain('SAME idempotency key sdk-1234-5678')
    expect(error.message).toContain('a new key may charge twice')
    expect(error.idempotencyKey).toBe('sdk-1234-5678')
  })

  it('still gives the guidance when the key is not known', () => {
    const error = new errors.OutcomeUncertainError('SETTLEMENT_PENDING', 'Settling.')
    expect(error.message).toContain('SAME idempotency key as this call')
    expect(error.message).toContain('may charge twice')
  })
})

describe('InsufficientBalanceError', () => {
  it('exposes the three amounts from details, as strings', () => {
    const error = new errors.InsufficientBalanceError('INSUFFICIENT_BALANCE', 'Top up.', {
      details: { requiredMinor: '30000', availableMinor: '12000', currency: 'INR' },
    })
    expect(error.requiredMinor).toBe('30000')
    expect(error.availableMinor).toBe('12000')
    expect(error.currency).toBe('INR')
  })

  it('returns null for an amount that is missing or not a string, and never converts a number', () => {
    expect(
      new errors.InsufficientBalanceError('INSUFFICIENT_BALANCE', 'x').requiredMinor,
    ).toBeNull()
    const error = new errors.InsufficientBalanceError('INSUFFICIENT_BALANCE', 'x', {
      details: { requiredMinor: 30000, currency: 'INR' },
    })
    expect(error.requiredMinor).toBeNull()
    expect(error.availableMinor).toBeNull()
    expect(error.currency).toBe('INR')
  })
})

describe('FinsourError', () => {
  it('defaults every optional field to null or false', () => {
    const error = new errors.FinsourError('X', 'Message.')
    expect(error.status).toBeNull()
    expect(error.requestId).toBeNull()
    expect(error.clientRequestId).toBeNull()
    expect(error.idempotencyKey).toBeNull()
    expect(error.operationId).toBeNull()
    expect(error.retryAfterSeconds).toBeNull()
    expect(error.retryable).toBe(false)
    expect(error.cause).toBeUndefined()
    expect(error.name).toBe('FinsourError')
  })

  it('serialises the identifying fields only: no cause, no stack, nothing a caller passed in as input', () => {
    const error = new errors.FinsourError('VALIDATION_FAILED', 'Bad input.', {
      status: 422,
      requestId: 'srv-1',
      clientRequestId: 'req_abcdef12',
      idempotencyKey: 'key-00000001',
      retryable: false,
      fields: { 'input.x': 'is required' },
      details: { requiredScope: 'vehicle:read' },
      cause: new Error('inner detail that must not be serialised'),
    })
    const json = JSON.parse(JSON.stringify(error)) as Record<string, unknown>
    expect(Object.keys(json).sort()).toEqual([
      'clientRequestId',
      'code',
      'details',
      'fields',
      'idempotencyKey',
      'message',
      'name',
      'operationId',
      'requestId',
      'retryAfterSeconds',
      'retryable',
      'status',
    ])
    expect(JSON.stringify(error)).not.toContain('inner detail')
    expect(JSON.stringify(error)).not.toContain('stack')
    expect(json.name).toBe('FinsourError')
  })

  it('leaves fields and details out of the JSON when there are none', () => {
    const json = JSON.parse(JSON.stringify(new errors.FinsourError('X', 'Message.'))) as Record<
      string,
      unknown
    >
    expect('fields' in json).toBe(false)
    expect('details' in json).toBe(false)
  })
})

describe('isFinsourError', () => {
  it('is true for the base class and every subclass', () => {
    expect(errors.isFinsourError(new errors.FinsourError('X', 'x'))).toBe(true)
    for (const name of CLASS_NAMES)
      expect(errors.isFinsourError(new (classNamed(name))('X', 'x'))).toBe(true)
  })

  it('is false for anything else, including an object shaped like one', () => {
    expect(errors.isFinsourError(new Error('x'))).toBe(false)
    expect(errors.isFinsourError(null)).toBe(false)
    expect(errors.isFinsourError(undefined)).toBe(false)
    expect(errors.isFinsourError('FinsourError')).toBe(false)
    expect(errors.isFinsourError({ code: 'X', message: 'x', retryable: false })).toBe(false)
  })
})
