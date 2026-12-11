// Catches errors by class, and shows what to do when the outcome is uncertain: keep the key.
// Run: npx tsx examples/errors-and-retries.ts (set FINSOUR_API_KEY to a sandbox key first)
import {
  Finsour,
  InsufficientBalanceError,
  OutcomeUncertainError,
  RateLimitError,
  isFinsourError,
} from '@finsour/sdk'

const finsour = new Finsour()
const input = { registrationNumber: 'MH12AB1234' }

// Build the key from your own record (an order id) and save it BEFORE you call. After a crash or a
// restart you can ask again with the same key and be answered, not charged twice. A key is
// remembered for 24 hours, and the same key with a different input is IDEMPOTENCY_KEY_REUSED.
const idempotencyKey = 'example-order-1042-vehicle-rc'

async function lookup(key: string): Promise<void> {
  try {
    const response = await finsour.vehicle.rc(input, { idempotencyKey: key })
    console.log('found:', response.data.found, '| replayed:', response.replayed)
  } catch (error) {
    if (error instanceof OutcomeUncertainError) {
      // The platform may have carried the call out, and the money is held. The SDK never retries
      // this by itself. Do NOT call again with a new key: that is how a customer is charged twice.
      // Keep the key, wait, and later call lookup() again with the SAME key.
      console.error(`Uncertain (${error.code}). Retry later with key ${error.idempotencyKey}.`)
      console.error('Request id for support:', error.requestId)
    } else if (error instanceof InsufficientBalanceError) {
      // The figures are decimal strings in paise.
      console.error(`Needs ${error.requiredMinor} paise, has ${error.availableMinor}.`)
    } else if (error instanceof RateLimitError) {
      console.error(`${error.code}: wait ${error.retryAfterSeconds ?? 'a little'} seconds.`)
    } else if (isFinsourError(error)) {
      // Anything finer than the class: branch on error.code, never on error.status.
      console.error(`${error.code} (request ${error.requestId ?? error.clientRequestId})`)
    } else {
      throw error
    }
    process.exitCode = 1
  }
}

await lookup(idempotencyKey)
