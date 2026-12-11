// Live smoke test for @finsour/sdk. The owner runs it as `npm run smoke`, in their own shell, with
// their own key in FINSOUR_API_KEY. It imports the BUILT SDK (../dist/index.js): run `npm run build`
// first.
//
// WHAT IT PROVES. That the built SDK can reach the platform with this key and understands the
// answers: the catalogue and the wallet, one call from each family that needs no consent, and that
// sending the same idempotency key twice is answered as a replay and not as a second call.
//
// WHAT IT SPENDS. A little sandbox TEST credit: the five lookups are billable APIs. It never
// touches production unless the key is an fs_live_ key AND --allow-production is passed; then the
// calls are real and are charged at your price.
//
// WHAT IT PRINTS. For each step PASS or FAIL, the step name, the request id, the error code if
// there is one, whether the record was found, and the amount charged when the call was billable.
// It prints no personal data: never a response's data, an input value or the key.
//
// EXIT CODES. 0: every step passed. 1: a step failed. 2: it refused to start (no key, a production
// key without --allow-production, or a key the SDK cannot use).

import { DEFAULT_BASE_URL, Finsour, isFinsourError } from '../dist/index.js'

const ALLOW_PRODUCTION = process.argv.includes('--allow-production')
const OPTIONS = { reference: 'sdk-smoke' }

// The request examples from the API reference: sandbox test values, not real people or businesses.
const VEHICLE = { registrationNumber: 'MH12AB1234' }
const BUSINESS = { gstin: '27ABCZE1234F1Z0' }
const EWAY_BILL = { ewayBillNumber: '100000000001' }
const ACCOUNT = { accountNumber: '10000000001', ifsc: 'ZZSB0SANDBX' }
const LICENCE = { licenceNumber: 'ZZ0120250000001', dateOfBirth: '1990-01-01' }

const results = []

/** Paise as a string -> "test ₹2.50" in the sandbox, "₹2.50" in production. */
function money(minor, environment) {
  if (typeof minor !== 'string' || !/^\d+$/.test(minor)) return 'unreadable'
  const paise = BigInt(minor)
  const rupees = `${paise / 100n}.${String(paise % 100n).padStart(2, '0')}`
  return environment === 'sandbox' ? `test ₹${rupees}` : `₹${rupees}`
}

/** One line per step. `fields` holds only ids, codes, counts and amounts. */
function show(passed, name, fields) {
  const { requestId, note, ...rest } = fields
  const parts = [passed ? 'PASS' : 'FAIL', name, `requestId=${requestId ?? 'none'}`]
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined && value !== null) parts.push(`${key}=${value}`)
  }
  if (note !== undefined) parts.push(`- ${note}`)
  console.log(parts.join('  '))
  results.push(passed)
}

/**
 * Runs one step. `run` returns the fields to print (and `pass: false` to fail); a FinsourError
 * becomes a FAIL carrying its code. A lookup may also accept SANDBOX_FIXTURE_MISSING: the platform
 * answered, and only the input is not a sandbox test value.
 */
async function step(name, run, { acceptMissingFixture = false } = {}) {
  try {
    const { pass = true, ...fields } = await run()
    show(pass, name, fields)
  } catch (error) {
    if (!isFinsourError(error)) {
      show(false, name, { error: error instanceof Error ? error.name : 'unknown' })
      return
    }
    const fields = { requestId: error.requestId, code: error.code }
    if (acceptMissingFixture && error.code === 'SANDBOX_FIXTURE_MISSING') {
      show(true, name, {
        ...fields,
        note: 'reached the platform; input is not a sandbox test value',
      })
    } else {
      show(false, name, fields)
    }
  }
}

/** What a billable call cost: nothing for a free call, `pending` while the charge is not captured. */
function charged(billing, environment) {
  if (billing === undefined) return undefined
  if (billing.pending === true) return 'pending'
  return billing.billable === true ? money(billing.chargedMinor, environment) : undefined
}

/** The printable part of a lookup's answer. `data` is read for `found` and never printed. */
async function answer(pending, environment) {
  const response = await pending
  return {
    requestId: response.requestId,
    found: response.data.found,
    charged: charged(response.meta.billing, environment),
  }
}

/** A call that returns its answer or its FinsourError, so a caller can compare two calls. */
async function settle(call) {
  try {
    return { response: await call() }
  } catch (error) {
    if (isFinsourError(error)) return { error }
    throw error
  }
}

async function main() {
  const apiKey = process.env.FINSOUR_API_KEY?.trim()
  if (apiKey === undefined || apiKey === '') {
    console.error('FINSOUR_API_KEY is not set.')
    console.error('Set it in your shell to a sandbox key (fs_test_...), then run again.')
    process.exitCode = 2
    return
  }
  if (apiKey.startsWith('fs_live_') && !ALLOW_PRODUCTION) {
    console.error('Refusing a production key (fs_live_): these calls would be charged.')
    console.error('Use a sandbox key (fs_test_), or pass --allow-production if you mean it.')
    process.exitCode = 2
    return
  }

  let finsour
  try {
    finsour = new Finsour()
  } catch (error) {
    // The SDK's messages never contain the key.
    console.error(isFinsourError(error) ? `${error.code}: ${error.message}` : 'Could not start.')
    process.exitCode = 2
    return
  }
  const environment = finsour.environment

  const configured = process.env.FINSOUR_BASE_URL?.trim()
  const baseUrl = configured === undefined || configured === '' ? DEFAULT_BASE_URL : configured
  console.log(`FinSour SDK smoke test  environment=${environment}  baseUrl=${baseUrl}`)
  if (environment === 'production') {
    console.log('PRODUCTION key: these calls are real and are charged at your price.')
  }

  await step('products.list', async () => {
    const response = await finsour.products.list()
    return {
      requestId: response.requestId,
      count: response.data.products.length,
      environment: response.data.environment,
    }
  })

  await step('account.balance', async () => {
    const response = await finsour.account.balance()
    return {
      requestId: response.requestId,
      available: money(response.data.availableMinor, environment),
      reserved: money(response.data.reservedMinor, environment),
    }
  })

  // One synchronous call from each family that needs no consent.
  const lookups = [
    ['vehicle.rc', () => finsour.vehicle.rc(VEHICLE, OPTIONS)],
    ['business.gstin', () => finsour.business.gstin(BUSINESS, OPTIONS)],
    ['logistics.ewayBill', () => finsour.logistics.ewayBill(EWAY_BILL, OPTIONS)],
    ['banking.bankAccount', () => finsour.banking.bankAccount(ACCOUNT, OPTIONS)],
    ['identity.drivingLicence', () => finsour.identity.drivingLicence(LICENCE, OPTIONS)],
  ]
  for (const [name, call] of lookups) {
    // One step at a time on purpose: each result is printed before the next call is sent.
    // oxlint-disable-next-line no-await-in-loop
    await step(name, () => answer(call(), environment), { acceptMissingFixture: true })
  }

  // The same explicit key, sent twice, must be answered as a replay: `replayed`, or the same id.
  await step('replay (same idempotencyKey twice)', async () => {
    const idempotencyKey = `sdk-smoke-${crypto.randomUUID()}`
    const options = { ...OPTIONS, idempotencyKey }
    const first = await settle(() => finsour.vehicle.rc(VEHICLE, options))
    const second = await settle(() => finsour.vehicle.rc(VEHICLE, options))

    if (first.response !== undefined && second.response !== undefined) {
      const replayed = second.response.replayed === true
      const sameRequest = second.response.requestId === first.response.requestId
      return {
        pass: replayed || sameRequest,
        requestId: second.response.requestId,
        replayed,
        sameRequest,
      }
    }
    if (first.error !== undefined && second.error !== undefined) {
      // A stored failure is replayed under its key too, with the original request id.
      const sameRequest =
        second.error.requestId !== null && second.error.requestId === first.error.requestId
      return {
        pass: sameRequest,
        requestId: second.error.requestId,
        code: second.error.code,
        sameRequest,
      }
    }
    const failed = first.error ?? second.error
    return {
      pass: false,
      requestId: failed?.requestId,
      code: failed?.code,
      note: 'the two calls were answered differently',
    }
  })

  const passed = results.filter(Boolean).length
  console.log(`SUMMARY  ${passed} of ${results.length} steps passed  environment=${environment}`)
  process.exitCode = passed === results.length ? 0 : 1
}

await main().catch((error) => {
  console.error(`Smoke script failed: ${error instanceof Error ? error.name : 'unknown error'}`)
  process.exitCode = 1
})
