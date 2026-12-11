// A node:http server that verifies FinSour webhooks on the RAW body and handles each event once.
// Run: FINSOUR_WEBHOOK_SECRET=<endpoint secret> npx tsx examples/webhook-receiver.ts (port 8080)
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { isFinsourError, verifyWebhook, type WebhookEvent } from '@finsour/sdk'

const MAX_BODY_BYTES = 1_000_000

// Endpoints are registered in the FinSour console, which shows each endpoint's secret. The SDK
// does not register them. During a secret rotation, set FINSOUR_WEBHOOK_SECRET_PREVIOUS as well.

function configuredSecrets(): string[] {
  const values = [process.env.FINSOUR_WEBHOOK_SECRET, process.env.FINSOUR_WEBHOOK_SECRET_PREVIOUS]
  return values.filter((value): value is string => value !== undefined && value !== '')
}

const secrets = configuredSecrets()
if (secrets.length === 0) {
  console.error('Set FINSOUR_WEBHOOK_SECRET to the secret shown for your endpoint.')
  process.exit(2)
}

// In production keep processed event ids in your database under a unique constraint, in the same
// transaction as the work. A Set only lives as long as this process.
const processed = new Set<string>()

// The signature covers the exact bytes FinSour sent. Read them as they are: a body that is parsed
// and written out again no longer matches, so use no JSON body parser on this route.
async function readRawBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const piece = chunk as Buffer
    size += piece.length
    if (size > MAX_BODY_BYTES) throw new Error('webhook body too large')
    chunks.push(piece)
  }
  return Buffer.concat(chunks)
}

function handleEvent(event: WebhookEvent): void {
  switch (event.type) {
    case 'finsour.charge.settled':
      console.log('charged', event.data.capturedMinor, 'paise for', event.data.productSlug)
      break
    case 'finsour.verification.failed':
      console.log('failed', event.data.productSlug, event.data.errorCode)
      break
    case 'finsour.wallet.credited':
      console.log('wallet credited', event.data.amountMinor, 'paise')
      break
    case 'finsour.wallet.reversed':
      console.log('wallet reversal of', event.data.reversesId)
      break
    case 'ocr.job.completed':
    case 'ocr.job.failed':
    case 'ocr.job.low_confidence':
      // The completed event carries masked field values. They are personal data: log only the id.
      console.log(event.type, event.data.jobId)
      break
    case 'ops.webhook.endpoint_disabled':
      console.log('another endpoint was switched off:', event.data.endpointId)
      break
    default:
      // A type added later still arrives signed. Acknowledge it and move on.
      break
  }
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== 'POST' || request.url !== '/webhooks/finsour') {
    response.writeHead(404).end()
    return
  }

  const rawBody = await readRawBody(request)
  const signatureHeader = request.headers['x-finsour-signature']

  try {
    const event = await verifyWebhook({
      rawBody,
      signatureHeader: typeof signatureHeader === 'string' ? signatureHeader : '',
      secrets, // one secret is enough; pass two during a rotation
    })

    // The event id is the dedupe key: the same event can be delivered more than once.
    if (!processed.has(event.id)) {
      handleEvent(event)
      processed.add(event.id)
    }
    response.writeHead(200).end()
  } catch (error) {
    if (isFinsourError(error) && error.code === 'WEBHOOK_SIGNATURE_INVALID') {
      // details.reason is MALFORMED, STALE (more than 300 seconds off) or MISMATCH.
      response.writeHead(400).end()
      return
    }
    throw error
  }
}

const server = createServer((request, response) => {
  handle(request, response).catch((error: unknown) => {
    // Any other failure is answered 500, so FinSour delivers the event again later.
    console.error('webhook handler failed:', error instanceof Error ? error.name : 'unknown')
    response.writeHead(500).end()
  })
})

const port = Number(process.env.PORT ?? 8080)
server.listen(port, () => console.log(`Listening on http://localhost:${port}/webhooks/finsour`))
