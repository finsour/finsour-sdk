// Lists the APIs this key may call, with their prices, and reads the wallet balance.
// Run: npx tsx examples/list-products-and-balance.ts (set FINSOUR_API_KEY to a sandbox key first)
import { Finsour } from '@finsour/sdk'

// Prices and balances are decimal strings in paise. Use BigInt to format them, never a float.
function toRupees(minor: string): string {
  const paise = BigInt(minor)
  return `${paise / 100n}.${String(paise % 100n).padStart(2, '0')}`
}

const finsour = new Finsour()

const { data: catalogue } = await finsour.products.list()
console.log(`${catalogue.products.length} APIs in the ${catalogue.environment} environment`)

for (const product of catalogue.products) {
  const price = product.billable
    ? `${toRupees(product.unitPriceMinor)} ${product.currency}`
    : 'free'
  const note = product.status === 'DEPRECATED' ? ' (deprecated)' : ''
  console.log(`${product.slug}: ${price}${note}`)
}

// Needs the account:read scope on the key; without it the call fails with SCOPE_INSUFFICIENT.
// In the sandbox these amounts are test credit, never rupees. Reserved is held for calls that
// have not finished.
const { data: balance } = await finsour.account.balance()
console.log(`Available: ${toRupees(balance.availableMinor)} ${balance.currency}`)
console.log(`Reserved: ${toRupees(balance.reservedMinor)} ${balance.currency}`)
