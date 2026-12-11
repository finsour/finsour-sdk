// Looks up a vehicle registration and handles a record the source does not hold (found: false).
// Run: npx tsx examples/vehicle-rc.ts (set FINSOUR_API_KEY to a sandbox key first)
import { Finsour } from '@finsour/sdk'

// Reads the key from FINSOUR_API_KEY. Never write a key in code.
const finsour = new Finsour()

// A sandbox test value from the API reference, not a real vehicle.
const response = await finsour.vehicle.rc({ registrationNumber: 'MH12AB1234' })

if (response.data.found) {
  console.log('Registration status:', response.data.registration?.status ?? 'not stated')
} else {
  // Not an error: the call worked and the source holds no record. Every other field is null.
  console.log('No record for that registration number.')
}

// Quote the request id when you contact support. It is also on every error.
console.log('Request id:', response.requestId)
console.log('Billing:', response.meta.billing)
console.log('Rate limit:', response.rateLimit)
