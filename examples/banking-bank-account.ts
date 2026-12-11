// Checks a bank account and reads its status. No money moves (that is the penny drop API).
// Run: npx tsx examples/banking-bank-account.ts (set FINSOUR_API_KEY to a sandbox key first)
import { Finsour } from '@finsour/sdk'

const finsour = new Finsour()

// Sandbox test values from the API reference, not a real account.
const input = { accountNumber: '10000000001', ifsc: 'ZZSB0SANDBX' }

// reference is your own label (up to 128 characters). It comes back as meta.reference.
const response = await finsour.banking.bankAccount(input, { reference: 'payout-5531' })

if (response.data.found) {
  // The full account number is never returned. nameAtBank is a person's name: compare it with
  // what your customer told you, and keep it out of your logs.
  console.log('Account:', response.data.maskedAccountNumber, '| status:', response.data.status)
} else {
  console.log('No account found for those details.')
}

console.log('Request id:', response.requestId)
console.log('Reference:', response.meta.reference)
