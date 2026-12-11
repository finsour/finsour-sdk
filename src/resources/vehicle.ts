// `finsour.vehicle`: one method per vehicle API, named by the part of the operation id after the dot
// (`vehicle.fastagDetails` -> `fastagDetails`). Each is a typed one-line call into `postOperation`; the path, the
// checks and the body all come from the generated operation table, so a method cannot drift from the spec.
//
// A record the source does not hold answers `found: false` with every field `null`: that is a 200, not an error.
import type { FinsourResponse, RequestOptions, Transport } from '../contract'
import type {
  VehicleChallansInput,
  VehicleChallansOutput,
  VehicleFastagDetailsInput,
  VehicleFastagDetailsOutput,
  VehicleFastagTransactionsInput,
  VehicleFastagTransactionsOutput,
  VehicleOwnerInput,
  VehicleOwnerMobileInput,
  VehicleOwnerMobileOutput,
  VehicleOwnerOutput,
  VehicleRcAdvanceInput,
  VehicleRcAdvanceOutput,
  VehicleRcByMobileInput,
  VehicleRcByMobileOutput,
  VehicleRcInput,
  VehicleRcOutput,
} from '../generated/types'
import { postOperation } from './base'
import type { ConsentRequestOptions } from './base'

export class VehicleResource {
  constructor(private readonly transport: Transport) {}

  /** Vehicle RC: the registration record for a registration number. `POST /v1/vehicle/rc`. */
  rc(input: VehicleRcInput, options?: RequestOptions): Promise<FinsourResponse<VehicleRcOutput>> {
    return postOperation<VehicleRcOutput>(this.transport, 'vehicle.rc', input, options)
  }

  /** Vehicle Ownership: the ownership details for a registration number. `POST /v1/vehicle/owner`. */
  owner(
    input: VehicleOwnerInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<VehicleOwnerOutput>> {
    return postOperation<VehicleOwnerOutput>(this.transport, 'vehicle.owner', input, options)
  }

  /**
   * RC to Mobile: the contact number held against a registration record. `POST /v1/vehicle/owner-mobile`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  ownerMobile(
    input: VehicleOwnerMobileInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<VehicleOwnerMobileOutput>> {
    return postOperation<VehicleOwnerMobileOutput>(
      this.transport,
      'vehicle.ownerMobile',
      input,
      options,
    )
  }

  /**
   * Mobile to RC: the registration records linked to a mobile number. `POST /v1/vehicle/rc-by-mobile`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  rcByMobile(
    input: VehicleRcByMobileInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<VehicleRcByMobileOutput>> {
    return postOperation<VehicleRcByMobileOutput>(
      this.transport,
      'vehicle.rcByMobile',
      input,
      options,
    )
  }

  /** Vehicle Challans: the traffic-violation records available for a vehicle. `POST /v1/vehicle/challans`. */
  challans(
    input: VehicleChallansInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<VehicleChallansOutput>> {
    return postOperation<VehicleChallansOutput>(this.transport, 'vehicle.challans', input, options)
  }

  /**
   * FASTag Details: the FASTag recorded against a vehicle. `POST /v1/vehicle/fastag-details`.
   * Send exactly one of `registrationNumber` or `tagId`; the SDK refuses anything else before sending.
   */
  fastagDetails(
    input: VehicleFastagDetailsInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<VehicleFastagDetailsOutput>> {
    return postOperation<VehicleFastagDetailsOutput>(
      this.transport,
      'vehicle.fastagDetails',
      input,
      options,
    )
  }

  /**
   * FASTag Transactions: toll crossings recorded against a vehicle's FASTag in the last 72 hours.
   * `POST /v1/vehicle/fastag-transactions`. Send exactly one of `registrationNumber` or `chassisNumber`; the SDK
   * refuses anything else before sending.
   */
  fastagTransactions(
    input: VehicleFastagTransactionsInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<VehicleFastagTransactionsOutput>> {
    return postOperation<VehicleFastagTransactionsOutput>(
      this.transport,
      'vehicle.fastagTransactions',
      input,
      options,
    )
  }

  /**
   * RC Verification Advance. `POST /v1/vehicle/rc-advance`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  rcAdvance(
    input: VehicleRcAdvanceInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<VehicleRcAdvanceOutput>> {
    return postOperation<VehicleRcAdvanceOutput>(
      this.transport,
      'vehicle.rcAdvance',
      input,
      options,
    )
  }
}
