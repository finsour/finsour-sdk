// `finsour.identity`: the identity lookups that are one call (including the two DigiLocker consent-link flows, `panBasicLink`/`panBasic` and
// `dlDigilockerLink`/`dlDigilocker`), and `.digilocker`, the one-time-code session flow, which are another lane's class and are only held here so `finsour.identity.digilocker.start(...)`
// reads naturally. The DigiLocker steps are also reachable by id through `Finsour.call` (the MCP server's route).
import type { FinsourResponse, RequestOptions, Transport } from '../contract'
import type { DigilockerResource } from '../digilocker'
import type {
  IdentityDigitalAgeInput,
  IdentityDigitalAgeOutput,
  IdentityDlDigilockerInput,
  IdentityDlDigilockerLinkInput,
  IdentityDlDigilockerLinkOutput,
  IdentityDlDigilockerOutput,
  IdentityDrivingLicenceAdvanceInput,
  IdentityDrivingLicenceAdvanceOutput,
  IdentityDrivingLicenceInput,
  IdentityDrivingLicenceOutput,
  IdentityEmailStartInput,
  IdentityEmailStartOutput,
  IdentityEmailVerifyOtpInput,
  IdentityEmailVerifyOtpOutput,
  IdentityFaceCropInput,
  IdentityFaceCropOutput,
  IdentityFaceMatchInput,
  IdentityFaceMatchOutput,
  IdentityIdCardFieldsInput,
  IdentityIdCardFieldsOutput,
  IdentityPanAdvanceInput,
  IdentityPanAdvanceOutput,
  IdentityPanBasicInput,
  IdentityPanBasicLinkInput,
  IdentityPanBasicLinkOutput,
  IdentityPanBasicOutput,
  IdentityPanInput,
  IdentityPanOutput,
  IdentityPanProfileInput,
  IdentityPanProfileOutput,
  IdentityVoterIdInput,
  IdentityVoterIdOutput,
} from '../generated/types'
import { postOperation } from './base'
import type { ConsentRequestOptions } from './base'

export class IdentityResource {
  constructor(
    private readonly transport: Transport,
    readonly digilocker: DigilockerResource,
  ) {}

  /** Driving Licence: a licence number checked against available records. `POST /v1/identity/driving-licence`. */
  drivingLicence(
    input: IdentityDrivingLicenceInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<IdentityDrivingLicenceOutput>> {
    return postOperation<IdentityDrivingLicenceOutput>(
      this.transport,
      'identity.drivingLicence',
      input,
      options,
    )
  }

  /**
   * PAN: confirms a PAN is real and active. `POST /v1/identity/pan`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  pan(
    input: IdentityPanInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<IdentityPanOutput>> {
    return postOperation<IdentityPanOutput>(this.transport, 'identity.pan', input, options)
  }

  /**
   * Driving Licence Advance. `POST /v1/identity/driving-licence-advance`.
   */
  drivingLicenceAdvance(
    input: IdentityDrivingLicenceAdvanceInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<IdentityDrivingLicenceAdvanceOutput>> {
    return postOperation<IdentityDrivingLicenceAdvanceOutput>(
      this.transport,
      'identity.drivingLicenceAdvance',
      input,
      options,
    )
  }

  /**
   * Voter ID. `POST /v1/identity/voter-id`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  voterId(
    input: IdentityVoterIdInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<IdentityVoterIdOutput>> {
    return postOperation<IdentityVoterIdOutput>(this.transport, 'identity.voterId', input, options)
  }

  /**
   * Face Match. `POST /v1/identity/face-match`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  faceMatch(
    input: IdentityFaceMatchInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<IdentityFaceMatchOutput>> {
    return postOperation<IdentityFaceMatchOutput>(
      this.transport,
      'identity.faceMatch',
      input,
      options,
    )
  }

  /**
   * PAN Advance. `POST /v1/identity/pan-advance`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  panAdvance(
    input: IdentityPanAdvanceInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<IdentityPanAdvanceOutput>> {
    return postOperation<IdentityPanAdvanceOutput>(
      this.transport,
      'identity.panAdvance',
      input,
      options,
    )
  }

  /**
   * PAN Profile. `POST /v1/identity/pan-profile`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  panProfile(
    input: IdentityPanProfileInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<IdentityPanProfileOutput>> {
    return postOperation<IdentityPanProfileOutput>(
      this.transport,
      'identity.panProfile',
      input,
      options,
    )
  }

  /**
   * Email: Send Code. `POST /v1/identity/email-start`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  emailStart(
    input: IdentityEmailStartInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<IdentityEmailStartOutput>> {
    return postOperation<IdentityEmailStartOutput>(
      this.transport,
      'identity.emailStart',
      input,
      options,
    )
  }

  /**
   * Email: Verify Code. `POST /v1/identity/email-verify-otp`.
   */
  emailVerifyOtp(
    input: IdentityEmailVerifyOtpInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<IdentityEmailVerifyOtpOutput>> {
    return postOperation<IdentityEmailVerifyOtpOutput>(
      this.transport,
      'identity.emailVerifyOtp',
      input,
      options,
    )
  }

  /**
   * ID Card Reader. `POST /v1/identity/id-card-fields`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  idCardFields(
    input: IdentityIdCardFieldsInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<IdentityIdCardFieldsOutput>> {
    return postOperation<IdentityIdCardFieldsOutput>(
      this.transport,
      'identity.idCardFields',
      input,
      options,
    )
  }

  /**
   * Digital Age. `POST /v1/identity/digital-age`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  digitalAge(
    input: IdentityDigitalAgeInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<IdentityDigitalAgeOutput>> {
    return postOperation<IdentityDigitalAgeOutput>(
      this.transport,
      'identity.digitalAge',
      input,
      options,
    )
  }

  /**
   * Face Crop. `POST /v1/identity/face-crop`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  faceCrop(
    input: IdentityFaceCropInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<IdentityFaceCropOutput>> {
    return postOperation<IdentityFaceCropOutput>(
      this.transport,
      'identity.faceCrop',
      input,
      options,
    )
  }

  /**
   * DigiLocker PAN 2: Consent Link. `POST /v1/identity/pan-basic-link`.
   */
  panBasicLink(
    input: IdentityPanBasicLinkInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<IdentityPanBasicLinkOutput>> {
    return postOperation<IdentityPanBasicLinkOutput>(
      this.transport,
      'identity.panBasicLink',
      input,
      options,
    )
  }

  /**
   * DigiLocker PAN 2. `POST /v1/identity/pan-basic`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  panBasic(
    input: IdentityPanBasicInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<IdentityPanBasicOutput>> {
    return postOperation<IdentityPanBasicOutput>(
      this.transport,
      'identity.panBasic',
      input,
      options,
    )
  }

  /**
   * Driving Licence 2: Consent Link. `POST /v1/identity/dl-digilocker-link`.
   */
  dlDigilockerLink(
    input: IdentityDlDigilockerLinkInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<IdentityDlDigilockerLinkOutput>> {
    return postOperation<IdentityDlDigilockerLinkOutput>(
      this.transport,
      'identity.dlDigilockerLink',
      input,
      options,
    )
  }

  /**
   * Driving Licence 2. `POST /v1/identity/dl-digilocker`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  dlDigilocker(
    input: IdentityDlDigilockerInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<IdentityDlDigilockerOutput>> {
    return postOperation<IdentityDlDigilockerOutput>(
      this.transport,
      'identity.dlDigilocker',
      input,
      options,
    )
  }
}
