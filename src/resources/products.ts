// `finsour.products`: `GET /v1/products`, the catalogue this key may call in its own environment. The MCP server reads
// it at start to decide which tools to offer. A read carries no idempotency key and no `meta`.
import type { FinsourReadResponse, ProductList, Transport } from '../contract'
import { getRead } from './base'
import type { ReadOptions } from './base'

export class ProductsResource {
  constructor(private readonly transport: Transport) {}

  /**
   * The APIs this key may call, each with the price resolved for the calling organisation. `unitPriceMinor` is a
   * decimal string in minor units (paise): never convert it to a float.
   */
  list(options?: ReadOptions): Promise<FinsourReadResponse<ProductList>> {
    return getRead<ProductList>(this.transport, '/v1/products', options)
  }
}
