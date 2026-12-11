// The logger used when the caller passes none. Only `warn` is wired: a library that prints debug lines by default
// fills a customer's logs, and `debug` is for a caller who passes their own logger to see retries.
//
// What reaches any logger is decided at the call sites, not here: field values are ids, counts and codes, never an
// `input`, a response `data`, the API key or a webhook secret.

import type { Logger } from '../contract'

export const defaultLogger: Logger = {
  warn(message, fields) {
    console.warn('[finsour] ' + message, fields ?? '')
  },
}
