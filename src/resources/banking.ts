// `finsour.banking`: bank account, UPI address and PAN-to-account checks. Five of the eight need `options.consent`
// (the SDK refuses the call without it, before anything is sent); `bankAccountPennyDrop`, `bankAccount` and `ifsc` do not.
import type { FinsourResponse, RequestOptions, Transport } from '../contract'
import type {
  BankingBankAccountByMobileInput,
  BankingBankAccountByMobileOutput,
  BankingBankAccountInput,
  BankingBankAccountOutput,
  BankingBankAccountPennyDropInput,
  BankingBankAccountPennyDropOutput,
  BankingChequeInput,
  BankingChequeOutput,
  BankingIfscInput,
  BankingIfscOutput,
  BankingPanBankLinkInput,
  BankingPanBankLinkOutput,
  BankingVpaByMobileInput,
  BankingVpaByMobileOutput,
  BankingVpaInput,
  BankingVpaOutput,
} from '../generated/types'
import { postOperation } from './base'
import type { ConsentRequestOptions } from './base'

export class BankingResource {
  constructor(private readonly transport: Transport) {}

  /** Bank Account Penny Drop: confirms account details and the beneficiary name. `POST /v1/banking/bank-account-penny-drop`. */
  bankAccountPennyDrop(
    input: BankingBankAccountPennyDropInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BankingBankAccountPennyDropOutput>> {
    return postOperation<BankingBankAccountPennyDropOutput>(
      this.transport,
      'banking.bankAccountPennyDrop',
      input,
      options,
    )
  }

  /** Bank Account: account details checked and the name held against the account. `POST /v1/banking/bank-account`. */
  bankAccount(
    input: BankingBankAccountInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BankingBankAccountOutput>> {
    return postOperation<BankingBankAccountOutput>(
      this.transport,
      'banking.bankAccount',
      input,
      options,
    )
  }

  /** Mobile to Account Lookup: the bank account linked to a mobile number. `POST /v1/banking/bank-account-by-mobile`. */
  bankAccountByMobile(
    input: BankingBankAccountByMobileInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<BankingBankAccountByMobileOutput>> {
    return postOperation<BankingBankAccountByMobileOutput>(
      this.transport,
      'banking.bankAccountByMobile',
      input,
      options,
    )
  }

  /** UPI VPA: a UPI VPA checked, with the name available against it. `POST /v1/banking/vpa`. */
  vpa(
    input: BankingVpaInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<BankingVpaOutput>> {
    return postOperation<BankingVpaOutput>(this.transport, 'banking.vpa', input, options)
  }

  /** Mobile to VPA: the UPI handle held against a mobile number. `POST /v1/banking/vpa-by-mobile`. */
  vpaByMobile(
    input: BankingVpaByMobileInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<BankingVpaByMobileOutput>> {
    return postOperation<BankingVpaByMobileOutput>(
      this.transport,
      'banking.vpaByMobile',
      input,
      options,
    )
  }

  /** PAN Account Linkage: whether a PAN and a bank account appear linked. `POST /v1/banking/pan-bank-link`. */
  panBankLink(
    input: BankingPanBankLinkInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<BankingPanBankLinkOutput>> {
    return postOperation<BankingPanBankLinkOutput>(
      this.transport,
      'banking.panBankLink',
      input,
      options,
    )
  }

  /**
   * IFSC Details. `POST /v1/banking/ifsc`.
   */
  ifsc(
    input: BankingIfscInput,
    options?: RequestOptions,
  ): Promise<FinsourResponse<BankingIfscOutput>> {
    return postOperation<BankingIfscOutput>(this.transport, 'banking.ifsc', input, options)
  }

  /**
   * Cheque Reader. `POST /v1/banking/cheque`.
   * Needs `options.consent`: the SDK refuses the call without it, before anything is sent.
   */
  cheque(
    input: BankingChequeInput,
    options: ConsentRequestOptions,
  ): Promise<FinsourResponse<BankingChequeOutput>> {
    return postOperation<BankingChequeOutput>(this.transport, 'banking.cheque', input, options)
  }
}
