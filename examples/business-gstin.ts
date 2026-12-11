// Checks a GSTIN with the business API and prints the outcome fields, never the names.
// Run: npx tsx examples/business-gstin.ts (set FINSOUR_API_KEY to a sandbox key first)
import { Finsour } from '@finsour/sdk'

const finsour = new Finsour()

// A sandbox test value from the API reference, not a real registration.
const response = await finsour.business.gstin({ gstin: '27ABCZE1234F1Z0' })

if (response.data.found) {
  // legalName is a person's name when the business is a proprietorship: keep it out of your logs.
  console.log('Status:', response.data.status)
  console.log('Constitution:', response.data.constitution)
} else {
  console.log('No registration found for that GSTIN.')
}

console.log('Request id:', response.requestId)
