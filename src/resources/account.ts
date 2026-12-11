// `finsour.account`: `GET /v1/account/balance`, the wallet in this key's environment. The key needs the
// `account:read` scope, or the call fails with `SCOPE_INSUFFICIENT`.
import type { Balance, FinsourReadResponse, Transport } from '../contract'
import { getRead } from './base'
import type { ReadOptions } from './base'

export class AccountResource {
  constructor(private readonly transport: Transport) {}

  /** `availableMinor` and `reservedMinor` are decimal strings in minor units (paise): never convert them to floats. */
  balance(options?: ReadOptions): Promise<FinsourReadResponse<Balance>> {
    return getRead<Balance>(this.transport, '/v1/account/balance', options)
  }
}
