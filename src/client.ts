// The FinSour client: one transport, and every resource built on it.
//
//   const finsour = new Finsour()                                  // key from FINSOUR_API_KEY
//   const rc = await finsour.vehicle.rc({ registrationNumber: 'MH12AB1234' })
//
// The typed resources are the API for people. `call(operationId, input, options)` is the API for programs that
// dispatch by id (the MCP server): it reaches the same operation table, runs the same checks and sends the same body,
// so a tool cannot do anything a method cannot. A document API is not reachable through `call`: it takes a file, and
// `documents.upload` is where the file, its size and its type are checked. A composite API is not either: it
// answers with a run to poll, and `composite.start` is where its file, its consent and its run are handled.
//
// One `Finsour` is one key. A server that serves several organisations builds one client per key.
import type {
  Environment,
  FinsourClientCore,
  FinsourOptions,
  FinsourResponse,
  RequestOptions,
  Transport,
} from './contract'
import { createTransport } from './core/transport'
import { DigilockerResource } from './digilocker'
import { AccountResource } from './resources/account'
import { BankingResource } from './resources/banking'
import { postOperation } from './resources/base'
import { BusinessResource } from './resources/business'
import { CompositeResource } from './resources/composite'
import { DocumentsResource } from './resources/documents'
import { IdentityResource } from './resources/identity'
import { JobsResource } from './resources/jobs'
import { LegalResource } from './resources/legal'
import { LogisticsResource } from './resources/logistics'
import { ProductsResource } from './resources/products'
import { RequestsResource } from './resources/requests'
import { VehicleResource } from './resources/vehicle'
import { verifyWebhook } from './webhooks'

export class Finsour implements FinsourClientCore {
  /** Static: checking a delivery needs the endpoint's secret and no API key, so it needs no client. */
  static readonly webhooks = { verify: verifyWebhook }

  readonly environment: Environment
  readonly apiVersion: string
  readonly vehicle: VehicleResource
  readonly identity: IdentityResource
  readonly business: BusinessResource
  readonly logistics: LogisticsResource
  readonly banking: BankingResource
  readonly legal: LegalResource
  readonly products: ProductsResource
  readonly account: AccountResource
  readonly requests: RequestsResource
  readonly jobs: JobsResource
  readonly documents: DocumentsResource
  readonly composite: CompositeResource

  private readonly transport: Transport

  constructor(options?: FinsourOptions) {
    const transport = createTransport(options ?? {})
    this.transport = transport
    this.environment = transport.environment
    this.apiVersion = transport.apiVersion

    this.vehicle = new VehicleResource(transport)
    this.identity = new IdentityResource(transport, new DigilockerResource(transport))
    this.business = new BusinessResource(transport)
    this.logistics = new LogisticsResource(transport)
    this.banking = new BankingResource(transport)
    this.legal = new LegalResource(transport)
    this.products = new ProductsResource(transport)
    this.account = new AccountResource(transport)
    this.requests = new RequestsResource(transport)
    this.jobs = new JobsResource(transport)
    this.documents = new DocumentsResource(transport, this.jobs)
    this.composite = new CompositeResource(transport)
  }

  /**
   * Any `sync` or `digilocker` operation by id (`vehicle.rc`, `identity.digilockerVerifyOtp`). The input is checked
   * first, exactly as the typed method would check it, and a consent-bound API still needs `options.consent`.
   * An unknown id, and any document API (`INVALID_INPUT`: use `documents.upload`), is refused before anything is sent.
   */
  call<T = unknown>(
    operationId: string,
    input: unknown,
    options?: RequestOptions,
  ): Promise<FinsourResponse<T>> {
    return postOperation<T>(this.transport, operationId, input, options)
  }
}
