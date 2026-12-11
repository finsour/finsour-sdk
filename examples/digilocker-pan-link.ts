// DigiLocker PAN by consent link (not on the hosted sandbox): get a link, send the person there, read the PAN.
// Run: npx tsx examples/digilocker-pan-link.ts (set FINSOUR_API_KEY first)
import {
  Finsour,
  isFinsourError,
  type ConsentInput,
  type IdentityPanBasicOutput,
} from '@finsour/sdk'

const finsour = new Finsour()
const consent: ConsentInput = { obtained: true, purpose: 'kyc' }

try {
  // 1. Ask for a link. The redirect must be https and not localhost.
  const link = await finsour.identity.panBasicLink({
    redirectUrl: 'https://example.com/digilocker/done',
  })

  // 2. Send the PERSON's browser to the link: a real server redirects them, it does not print it. The link is a
  // bearer link for one consent, so never log it. DigiLocker brings the person back to
  // redirectUrl?consent=granted|denied|failed. Store the session id (it is not secret).
  console.log('Send the person to:', link.data.consentUrl)

  // 3. The person returns to your page. Read the PAN with the stored session id. Until they have agreed, the
  // answer is DIGILOCKER_CONSENT_PENDING; that answer is stored under its idempotency key, so a second try needs a
  // NEW key (nothing is charged for a pending answer). Each call the SDK makes without an explicit key gets a fresh one.
  const response = await finsour.identity.panBasic(
    { sessionId: link.data.sessionId, panNumber: 'ABCZE1234F', nameOnPan: 'Test Person' },
    { consent },
  )

  // 4. The result is the person's data: print the outcome, not the data.
  const pan: IdentityPanBasicOutput = response.data
  console.log('found:', pan.found, '| request id:', response.requestId)
} catch (error) {
  if (isFinsourError(error)) {
    // DIGILOCKER_CONSENT_PENDING, DIGILOCKER_CONSENT_DENIED, DIGILOCKER_SESSION_EXPIRED, ...
    console.error(`${error.code} (request ${error.requestId ?? 'none'})`)
    process.exitCode = 1
  } else {
    throw error
  }
}
