// Reads a PAN card photo or PDF: upload, then wait for the job. This API needs consent.
// Run: npx tsx examples/document-pan-card.ts ./pan-card.jpg (set FINSOUR_API_KEY first)
import {
  DocumentError,
  Finsour,
  WaitTimeoutError,
  type ConsentInput,
  type DocumentsPanCardOutput,
} from '@finsour/sdk'

const path = process.argv[2]
if (path === undefined) {
  console.error('Usage: npx tsx examples/document-pan-card.ts <path to a PDF, JPEG or PNG>')
  process.exit(2)
}

const finsour = new Finsour()
const consent: ConsentInput = { obtained: true, purpose: 'kyc' }

try {
  // The SDK checks the size (10 MiB at most) and the type (PDF, JPEG or PNG, read from the
  // file's own bytes) before it sends anything.
  const job = await finsour.documents.panCard<DocumentsPanCardOutput>({ path }, { consent })
  console.log('Uploaded. Job id:', job.jobId)

  // Nothing is charged unless the job finishes (`completed`, or `needs_review`, which names fields to confirm).
  const result = await job.wait({
    timeoutMs: 60_000,
    onProgress: (status) => console.log('Job status:', status.status),
  })

  console.log('Status:', result.data.status, '| confidence:', result.data.confidence)
  console.log('Fields to review:', result.data.fieldsToReview)
  // result.data.fields holds the name, date of birth and so on. They are personal data: store
  // them where you store the rest, and keep them out of your logs.
  console.log('Request id:', result.requestId)
} catch (error) {
  if (error instanceof WaitTimeoutError) {
    // The job may still finish. Read it later with finsour.jobs.get(jobId).
    console.error(`Stopped waiting (${error.code}).`)
  } else if (error instanceof DocumentError) {
    console.error(`The document was not read: ${error.code}. Request id: ${error.requestId}`)
  } else {
    throw error
  }
  process.exitCode = 1
}
