// Helpers for asserting that the SDK refused a call itself (`INVALID_INPUT`, an `InvalidRequestError`) rather than the
// platform: the message comes back so a test can check it names the field and never the value. The assertions sit
// here, not in a `catch` block, so no test has an expectation that runs only when something was thrown.
import { expect } from 'vitest'
import { InvalidRequestError } from '../../src/core/errors'

function assertRefusal(error: unknown): string {
  expect(error).toBeInstanceOf(InvalidRequestError)
  expect(error).toMatchObject({ code: 'INVALID_INPUT' })
  return (error as Error).message
}

/** Runs `run`, which must throw the SDK's own refusal; returns the message. */
export function refusal(run: () => unknown): string {
  let thrown: unknown
  try {
    run()
  } catch (error) {
    thrown = error
  }
  return assertRefusal(thrown)
}

/** Awaits `promise`, which must reject with the SDK's own refusal; returns the message. */
export async function refusalOf(promise: Promise<unknown>): Promise<string> {
  const thrown = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  )
  return assertRefusal(thrown)
}
