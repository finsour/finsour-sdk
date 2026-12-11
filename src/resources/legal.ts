// `finsour.legal`: Aadhaar eSign. A record the source does not hold answers `found: false` with every field `null`: that
// is a 200, not an error. `aadhaarEsign` needs `options.consent`.
import type { FinsourResponse, RequestOptions, Transport } from '../contract'
import type {
  LegalAadhaarEsignInput,
  LegalAadhaarEsignOutput,
  LegalAadhaarEsignStatusInput,
  LegalAadhaarEsignStatusOutput,
} from '../generated/types'
import { postOperation } from './base'
import type { ConsentRequestOptions } from './base'

export class LegalResource {
  constructor(private readonly transport: Transport) {}

  /**
   * Aadhaar eSign. `POST /v1/legal/aadhaar-esign`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  aadhaarEsign(
    input: LegalAadhaarEsignInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<LegalAadhaarEsignOutput>> {
    return postOperation<LegalAadhaarEsignOutput>(
      this.transport,
      'legal.aadhaarEsign',
      input,
      options,
    )
  }

  /**
   * Aadhaar eSign Status. `POST /v1/legal/aadhaar-esign-status`.
   */
  aadhaarEsignStatus(
    input: LegalAadhaarEsignStatusInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<LegalAadhaarEsignStatusOutput>> {
    return postOperation<LegalAadhaarEsignStatusOutput>(
      this.transport,
      'legal.aadhaarEsignStatus',
      input,
      options,
    )
  }
}
