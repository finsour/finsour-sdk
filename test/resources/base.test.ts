// postOperation: the one path every typed method and `Finsour.call` takes to the transport.
import { describe, expect, test } from 'vitest'
import { postOperation } from '../../src/resources/base'
import { CONSENT, FakeTransport, jsonBodyOf } from './fake-transport'
import { refusalOf } from './refusals'

describe('postOperation', () => {
  test('an unknown operation id is refused, by name, and nothing is sent', async () => {
    const transport = new FakeTransport()

    const message = await refusalOf(postOperation(transport, 'vehicle.nothing', {}))

    expect(message).toContain('vehicle.nothing')
    expect(transport.posts).toHaveLength(0)
  })

  test('an operation the SDK never exposes is unknown too', async () => {
    const transport = new FakeTransport()
    const input = { pincode: '560001' }

    const message = await refusalOf(postOperation(transport, 'internal.pinLookup', input))

    expect(message).toContain('internal.pinLookup')
    expect(transport.posts).toHaveLength(0)
  })

  test('the read routes are not POST operations', async () => {
    const transport = new FakeTransport()

    await refusalOf(postOperation(transport, 'listProducts', {}))
    await refusalOf(postOperation(transport, 'readRequest', {}))

    expect(transport.posts).toHaveLength(0)
  })

  test('a document API is refused: a JSON body cannot carry its file', async () => {
    const transport = new FakeTransport()
    const options = { consent: CONSENT }

    const message = await refusalOf(postOperation(transport, 'documents.panCard', {}, options))

    expect(message).toContain('use documents.upload for document APIs')
    expect(transport.posts).toHaveLength(0)
  })

  test('validation runs before the transport is touched', async () => {
    const transport = new FakeTransport()
    const owner = { registrationNumber: 'ZZ01AA0001' }

    await refusalOf(postOperation(transport, 'vehicle.rc', {}))
    await refusalOf(postOperation(transport, 'vehicle.ownerMobile', owner))

    expect(transport.posts).toHaveLength(0)
  })

  test('posts the operation path with a JSON body of { input, options }', async () => {
    const transport = new FakeTransport()
    const owner = { registrationNumber: 'ZZ01AA0001' }

    await postOperation(transport, 'vehicle.ownerMobile', owner, {
      consent: CONSENT,
      reference: 'case-17',
    })

    const post = transport.onlyPost()
    expect(post.path).toBe('/v1/vehicle/owner-mobile')
    expect(post.body.kind).toBe('json')
    expect(jsonBodyOf(post)).toMatchObject({
      input: { registrationNumber: 'ZZ01AA0001' },
      options: { reference: 'case-17', consent: { obtained: true, purpose: 'kyc' } },
    })
  })

  test('hands the transport the caller options object itself, and none when there are none', async () => {
    const transport = new FakeTransport()
    const input = { registrationNumber: 'MH12AB1234' }
    const options = { idempotencyKey: 'caller-key-0002' }

    await postOperation(transport, 'vehicle.rc', input, options)
    await postOperation(transport, 'vehicle.rc', input)

    expect(transport.posts[0]?.options).toBe(options)
    expect(transport.posts[1]).not.toHaveProperty('options')
  })

  test('the answer is the transport answer, untouched', async () => {
    const transport = new FakeTransport()
    transport.postData = { found: false }

    const response = await postOperation<{ found: boolean }>(transport, 'vehicle.rc', {
      registrationNumber: 'MH12AB1234',
    })

    expect(response.data).toEqual({ found: false })
    expect(response.idempotencyKey).toBe('test-key-0001')
  })
})
