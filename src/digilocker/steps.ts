// B3. The one place a DigiLocker session step becomes an HTTP call.
//
// Every step is an ordinary JSON POST to the path the generated operation table names, with `sessionId` inside
// `input` (the spec's `IdentityDigilocker*Input` schemas carry it there, not in the path or a header). Each is
// validated first (`validateInput`: a missing consent, a malformed id) and wrapped by the platform's request shape
// (`buildRequestBody`: the consent's `at` is filled, `webhookUrl` is never sent). Nothing here logs: a step's input
// is a person's details, and `consentUrl` is a bearer link for one consent.

import type { FinsourResponse, OperationMeta, RequestOptions, Transport } from '../contract'
import { buildRequestBody } from '../core/body'
import { clientError } from '../core/errors'
import { operationById } from '../generated/operations'
import { validateInput } from '../validate'

/** The four DigiLocker session operations, by the spec's operation id. */
export type StepOperationId =
  | 'identity.digilockerStart'
  | 'identity.digilockerVerifyOtp'
  | 'identity.digilockerAadhaar'
  | 'identity.digilockerPan'

function requireOperation(id: Parameters<typeof operationById>[0]): OperationMeta {
  const operation = operationById(id)
  if (operation === undefined) {
    throw clientError('INVALID_INPUT', `Unknown operation ${id}.`)
  }
  return operation
}

export async function postStep<T>(
  transport: Transport,
  operationId: StepOperationId,
  input: object,
  options?: RequestOptions,
): Promise<FinsourResponse<T>> {
  const operation = requireOperation(operationId)
  validateInput(operation, input, options)
  return transport.post<T>({
    path: operation.path,
    body: { kind: 'json', value: buildRequestBody(input, options) },
    ...(options === undefined ? {} : { options }),
  })
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
