// The one path every typed method and `Finsour.call` takes to the transport: look the operation up in the generated
// table, run the checks the spec cannot carry, then POST the platform's `{ input, options }` body.
//
// Each resource method is a one-line call into this, so there is exactly one place where a lookup can be sent
// without validation, and `test/resources/**` can prove every method reaches its own path.
import type {
  ConsentInput,
  FinsourReadResponse,
  FinsourResponse,
  PostRequest,
  RequestOptions,
  Transport,
} from '../contract'
import { buildRequestBody } from '../core/body'
import { clientError } from '../core/errors'
import { operationById } from '../generated/operations'
import { validateInput } from '../validate'

/**
 * The options of an API that needs the person's consent. `consent` is required by the type as well as at run time, so
 * a TypeScript caller cannot forget it; `obtained: true` is the caller's own statement, never written by the SDK.
 */
export type ConsentRequestOptions = RequestOptions & { readonly consent: ConsentInput }

/** What a GET can use: no idempotency key, no body, so no reference or consent either. */
export type ReadOptions = Pick<RequestOptions, 'timeoutMs' | 'signal' | 'maxRetries'>

/** A GET through the transport. The second argument is passed only when there is one, so a spy sees `(path)`. */
export function getRead<T>(
  transport: Transport,
  path: string,
  options?: ReadOptions,
): Promise<FinsourReadResponse<T>> {
  return options === undefined ? transport.get<T>(path) : transport.get<T>(path, options)
}

export async function postOperation<T>(
  transport: Transport,
  operationId: string,
  input: unknown,
  options?: RequestOptions,
): Promise<FinsourResponse<T>> {
  const operation = operationById(operationId)
  if (operation === undefined) {
    throw clientError('INVALID_INPUT', `unknown operation: ${operationId}`)
  }
  // A document API takes a file, which a JSON body cannot carry; the platform would answer 415. Refusing here, at the
  // one place every JSON POST passes through, means no route (the typed methods, `Finsour.call`) can reach it by id.
  if (operation.mode === 'async-document') {
    throw clientError('INVALID_INPUT', 'use documents.upload for document APIs')
  }
  // A composite starts a run, answered with a handle to poll: `composite.start` is where its run, file and code go.
  if (operation.mode === 'async-composite') {
    throw clientError('INVALID_INPUT', 'use composite.start for composite APIs')
  }
  validateInput(operation, input, options)

  // `options` is added only when given: under exactOptionalPropertyTypes an explicit `undefined` is not an absent key.
  const request: PostRequest = {
    path: operation.path,
    body: { kind: 'json', value: buildRequestBody(input, options) },
    ...(options === undefined ? {} : { options }),
  }
  return transport.post<T>(request)
}
