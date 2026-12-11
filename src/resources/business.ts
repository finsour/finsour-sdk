// `finsour.business`: the business-registry lookups. None needs consent. A record the source does not hold
// answers `found: false` with every field `null`: that is a 200, not an error.
import type { FinsourResponse, RequestOptions, Transport } from '../contract'
import type {
  BusinessCompanyDirectorsInput,
  BusinessCompanyDirectorsOutput,
  BusinessCompanyProfileInput,
  BusinessCompanyProfileOutput,
  BusinessDirectorProfileInput,
  BusinessDirectorProfileOutput,
  BusinessFssaiInput,
  BusinessFssaiOutput,
  BusinessGstinAdvanceInput,
  BusinessGstinAdvanceOutput,
  BusinessGstinByPanInput,
  BusinessGstinByPanOutput,
  BusinessGstinInput,
  BusinessGstinLiteInput,
  BusinessGstinLiteOutput,
  BusinessGstinOutput,
  BusinessUdyamAdvanceInput,
  BusinessUdyamAdvanceOutput,
  BusinessUdyamInput,
  BusinessUdyamOutput,
} from '../generated/types'
import { postOperation } from './base'

export class BusinessResource {
  constructor(private readonly transport: Transport) {}

  /** GSTIN: a GSTIN checked, with the registration details recorded against it. `POST /v1/business/gstin`. */
  gstin(
    input: BusinessGstinInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BusinessGstinOutput>> {
    return postOperation<BusinessGstinOutput>(this.transport, 'business.gstin', input, options)
  }

  /** Company Profile: the registration record held against a company identifier. `POST /v1/business/company-profile`. */
  companyProfile(
    input: BusinessCompanyProfileInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BusinessCompanyProfileOutput>> {
    return postOperation<BusinessCompanyProfileOutput>(
      this.transport,
      'business.companyProfile',
      input,
      options,
    )
  }

  /** Company Directors: the directors recorded against a company record. `POST /v1/business/company-directors`. */
  companyDirectors(
    input: BusinessCompanyDirectorsInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BusinessCompanyDirectorsOutput>> {
    return postOperation<BusinessCompanyDirectorsOutput>(
      this.transport,
      'business.companyDirectors',
      input,
      options,
    )
  }

  /** Director Profile: what is held against a director identifier. `POST /v1/business/director-profile`. */
  directorProfile(
    input: BusinessDirectorProfileInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BusinessDirectorProfileOutput>> {
    return postOperation<BusinessDirectorProfileOutput>(
      this.transport,
      'business.directorProfile',
      input,
      options,
    )
  }

  /** Udyam: an Udyam registration number checked, with how the enterprise is classified. `POST /v1/business/udyam`. */
  udyam(
    input: BusinessUdyamInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BusinessUdyamOutput>> {
    return postOperation<BusinessUdyamOutput>(this.transport, 'business.udyam', input, options)
  }

  /**
   * GST Lite. `POST /v1/business/gstin-lite`.
   */
  gstinLite(
    input: BusinessGstinLiteInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BusinessGstinLiteOutput>> {
    return postOperation<BusinessGstinLiteOutput>(
      this.transport,
      'business.gstinLite',
      input,
      options,
    )
  }

  /**
   * Udyam Advance. `POST /v1/business/udyam-advance`.
   */
  udyamAdvance(
    input: BusinessUdyamAdvanceInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BusinessUdyamAdvanceOutput>> {
    return postOperation<BusinessUdyamAdvanceOutput>(
      this.transport,
      'business.udyamAdvance',
      input,
      options,
    )
  }

  /**
   * PAN-to-GST Lookup. `POST /v1/business/gstin-by-pan`.
   */
  gstinByPan(
    input: BusinessGstinByPanInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BusinessGstinByPanOutput>> {
    return postOperation<BusinessGstinByPanOutput>(
      this.transport,
      'business.gstinByPan',
      input,
      options,
    )
  }

  /**
   * GST Advance. `POST /v1/business/gstin-advance`.
   */
  gstinAdvance(
    input: BusinessGstinAdvanceInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BusinessGstinAdvanceOutput>> {
    return postOperation<BusinessGstinAdvanceOutput>(
      this.transport,
      'business.gstinAdvance',
      input,
      options,
    )
  }

  /**
   * FSSAI Licence. `POST /v1/business/fssai`.
   */
  fssai(
    input: BusinessFssaiInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BusinessFssaiOutput>> {
    return postOperation<BusinessFssaiOutput>(this.transport, 'business.fssai', input, options)
  }
}
