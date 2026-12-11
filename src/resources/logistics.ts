// `finsour.logistics`: toll plaza rates and e-way bills. Neither needs consent.
import type { FinsourResponse, RequestOptions, Transport } from '../contract'
import type {
  LogisticsEwayBillInput,
  LogisticsEwayBillOutput,
  LogisticsTollPlazaRatesInput,
  LogisticsTollPlazaRatesOutput,
} from '../generated/types'
import { postOperation } from './base'

export class LogisticsResource {
  constructor(private readonly transport: Transport) {}

  /**
   * Toll Plaza Rates: published toll rates for a plaza, found by its code, its name or its state.
   * `POST /v1/logistics/toll-plaza-rates`. Send exactly one of `tollPlazaCode`, `tollPlazaName` or `state`; the SDK
   * refuses anything else before sending.
   */
  tollPlazaRates(
    input: LogisticsTollPlazaRatesInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<LogisticsTollPlazaRatesOutput>> {
    return postOperation<LogisticsTollPlazaRatesOutput>(
      this.transport,
      'logistics.tollPlazaRates',
      input,
      options,
    )
  }

  /** e-Way Bill: the details available for a bill number. `POST /v1/logistics/eway-bill`. */
  ewayBill(
    input: LogisticsEwayBillInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<LogisticsEwayBillOutput>> {
    return postOperation<LogisticsEwayBillOutput>(
      this.transport,
      'logistics.ewayBill',
      input,
      options,
    )
  }
}
