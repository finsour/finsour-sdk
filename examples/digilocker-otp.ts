// DigiLocker one-time-code flow: start, verify the code the person receives, read their Aadhaar.
// Run: npx tsx examples/digilocker-otp.ts (set FINSOUR_API_KEY first; not on the hosted sandbox)
import { createInterface } from 'node:readline/promises'
import {
  Finsour,
  isFinsourError,
  type ConsentInput,
  type IdentityDigilockerAadhaarOutput,
} from '@finsour/sdk'

const finsour = new Finsour()
const consent: ConsentInput = { obtained: true, purpose: 'kyc' }

try {
  // 1. Start. The platform sends a one-time code to the mobile registered with the person's
  // Aadhaar. These are placeholders: use the details the person gave you.
  const session = await finsour.identity.digilocker.start(
    {
      aadhaarNumber: '000000000000',
      name: 'Test Person',
      dateOfBirth: '1990-01-01',
      gender: 'MALE',
      mobile: '9000000001',
    },
    { consent },
  )
  console.log('Session expires at', session.expiresAt)

  // 2. Verify the code, when one was sent. aadhaar() refuses to run before this, with
  // DIGILOCKER_STEP_NOT_ALLOWED, and sends nothing.
  if (session.otpRequired) {
    const reader = createInterface({ input: process.stdin, output: process.stdout })
    const otp = await reader.question(`Code sent to ${session.maskedMobile ?? 'the mobile'}: `)
    reader.close()
    await session.verifyOtp(otp.trim())
  }

  // 3. Read the document. The result is the person's data: print the outcome, not the data.
  const response = await session.aadhaar()
  const aadhaar = response.data as IdentityDigilockerAadhaarOutput
  console.log('found:', aadhaar.found, '| request id:', response.requestId)
} catch (error) {
  if (isFinsourError(error)) {
    // PRODUCT_NOT_AVAILABLE on the hosted sandbox, DIGILOCKER_OTP_INVALID for a wrong code, ...
    console.error(`${error.code} (request ${error.requestId ?? 'none'})`)
    process.exitCode = 1
  } else {
    throw error
  }
}
