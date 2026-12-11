// `finsour.requests`: `GET /v1/requests/{requestId}`, which re-reads a call by the `requestId` its answer carried.
//
// It returns the stored answer exactly as the original call produced it, at the status that call had. So a call that
// failed re-reads as the same FAILURE, thrown by the transport like any other error, not as a success whose body
// holds one. This is how a caller learns what became of a request whose answer was lost (a timeout, a dropped
// connection), and how a failed document job's error is read.
import type { FinsourReadResponse, Transport } from '../contract'
import { getRead } from './base'
import type { ReadOptions } from './base'

export class RequestsResource {
  constructor(private readonly transport: Transport) {}

  /** `T` is the original API's response `data`; the SDK cannot know it, so the caller names it. */
  get<T = unknown>(requestId: string, options?: ReadOptions): Promise<FinsourReadResponse<T>> {
    return getRead<T>(this.transport, `/v1/requests/${encodeURIComponent(requestId)}`, options)
  }
}
