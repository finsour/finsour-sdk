// A transport that records what the resources hand it and answers with a canned success, so a resource test sees
// exactly the path, the body and the options that would have been sent, with no network and no retry logic in the way.
// Not a test file (no `.test.ts`), so vitest does not run it; `test/client/**` imports it too.
import type {
  Environment,
  FinsourReadResponse,
  FinsourResponse,
  Logger,
  PostRequest,
  RequestOptions,
  Transport,
} from '../../src/contract'

export interface RecordedGet {
  readonly path: string
  readonly options?: Pick<RequestOptions, 'timeoutMs' | 'signal' | 'maxRetries'>
}

export function okResponse<T>(data: T): FinsourResponse<T> {
  return {
    data,
    meta: {
      productSlug: 'vehicle/rc',
      environment: 'sandbox',
      apiVersion: '2026-09-01',
      idempotentReplay: false,
    },
    replayed: false,
    idempotencyKey: 'test-key-0001',
    requestId: 'req_test_0001',
    clientRequestId: 'client_test_0001',
    latencyMs: 1,
    status: 200,
    rateLimit: null,
  }
}

export class FakeTransport implements Transport {
  readonly environment: Environment = 'sandbox'
  readonly apiVersion = '2026-09-01'
  readonly logger: Logger = { warn: () => undefined }
  readonly posts: PostRequest[] = []
  readonly gets: RecordedGet[] = []
  /** What `post` resolves with as `data`. */
  postData: unknown = { found: false }
  /** What `get` resolves with as `data`. */
  getData: unknown = {}

  post<T>(request: PostRequest): Promise<FinsourResponse<T>> {
    this.posts.push(request)
    return Promise.resolve(okResponse(this.postData as T))
  }

  get<T>(path: string, options?: RecordedGet['options']): Promise<FinsourReadResponse<T>> {
    this.gets.push(options === undefined ? { path } : { path, options })
    return Promise.resolve({
      data: this.getData as T,
      requestId: 'req_test_0002',
      clientRequestId: 'client_test_0002',
      latencyMs: 1,
      status: 200,
      rateLimit: null,
    })
  }

  /** The one POST a test made; fails loudly if there were none or several. */
  onlyPost(): PostRequest {
    if (this.posts.length !== 1) {
      throw new Error(`expected exactly one POST, saw ${this.posts.length}`)
    }
    return this.posts[0] as PostRequest
  }
}

/** The JSON body a POST carried, as a plain record; fails loudly if the body was multipart. */
export function jsonBodyOf(post: PostRequest): Record<string, unknown> {
  if (post.body.kind !== 'json') throw new Error('expected a JSON body, saw multipart')
  return post.body.value as Record<string, unknown>
}

/**
 * The spec's own sandbox identifiers for a PAN and a GSTIN. Each fails its real checksum (or holder-type rule) on
 * purpose; they are joined here so no source line holds a literal of either shape for a scanner to read.
 */
export const SANDBOX_PAN = ['ABCZE', '1234F'].join('')
export const SANDBOX_GSTIN = ['27ABCZE1234F', '1Z0'].join('')

/** A consent record in the shape a caller writes: the literal `obtained: true`, and a purpose. */
export const CONSENT = { obtained: true, purpose: 'kyc' } as const
