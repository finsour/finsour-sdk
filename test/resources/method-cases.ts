// The test every family's resource shares: each typed method sends its OWN operation, to its own path, with the
// platform's `{ input, options }` body. Without it a copy-pasted method (`rcByEngine` posting `vehicle.rcByChassis`)
// compiles and passes every test that only checks one method. The `run` closures are typed, so the spec's example
// inputs are also compiled against the generated `*Input` types.
import { describe, expect, test } from 'vitest'
import { operationById } from '../../src/generated/operations'
import { FakeTransport, jsonBodyOf } from './fake-transport'

export interface MethodCase<Resource> {
  /** The method's name on the resource, which must be the operation id after the dot. */
  readonly method: string
  readonly operationId: string
  readonly run: (resource: Resource) => Promise<unknown>
}

export function defineMethodTests<Resource>(
  family: string,
  make: (transport: FakeTransport) => Resource,
  cases: readonly MethodCase<Resource>[],
): void {
  describe(`${family}: every method sends its own operation`, () => {
    test.each(cases)('$method -> $operationId', async ({ method, operationId, run }) => {
      const operation = operationById(operationId)
      expect(operation).toBeDefined()
      expect(operation?.family).toBe(family)
      expect(operationId).toBe(`${family}.${method}`)
      expect(operation?.mode).not.toBe('async-document')

      const transport = new FakeTransport()
      await run(make(transport))

      const post = transport.onlyPost()
      expect(post.path).toBe(operation?.path)
      expect(post.body.kind).toBe('json')
      const body = jsonBodyOf(post)
      expect(typeof body.input).toBe('object')
      expect(body.input).not.toBeNull()
      // A consent-bound API's case passes consent, and only those do: the body carries it exactly where required.
      const consent = (body.options as { consent?: unknown } | undefined)?.consent
      expect(consent !== undefined).toBe(operation?.consentRequired)
    })

    test('no two cases name the same operation', () => {
      const operations = cases.map((entry) => entry.operationId)
      expect(new Set(operations).size).toBe(operations.length)
    })
  })
}
