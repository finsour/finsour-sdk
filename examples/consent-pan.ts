// Checks a PAN. This API needs consent: obtained: true is YOUR statement that the person agreed.
// Run: npx tsx examples/consent-pan.ts (set FINSOUR_API_KEY to a sandbox key first)
import { Finsour, type ConsentInput } from '@finsour/sdk'

const finsour = new Finsour()

// The SDK never writes obtained: true for you, and the type admits only the literal true.
// Write it after the person has agreed, and keep your own record of when and why.
const consent: ConsentInput = {
  obtained: true,
  purpose: 'loan-kyc', // why you are checking: 1 to 64 characters
  at: new Date().toISOString(), // when they agreed. Leave it out and the time of the call is used
}

const options = { consent, reference: 'loan-2231' }

// A sandbox test value from the API reference, not a real PAN.
const response = await finsour.identity.pan({ pan: 'ABCZE1234F' }, options)

if (response.data.found) {
  // The holder's name is a person's data: do not print or log it.
  console.log('PAN status:', response.data.status)
} else {
  console.log('No record for that PAN.')
}

console.log('Request id:', response.requestId)
