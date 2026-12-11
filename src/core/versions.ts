// Telling the caller their API version is on its way out, once.
//
// The platform marks a deprecated version with `Deprecation` and gives its end date in `Sunset`, with `Link` pointing
// at the migration notes. Every response from that version carries them, so warning on each would bury the caller's
// logs under the same sentence. The SDK warns once per process per answering version (`X-FinSour-Api-Version`), which
// is also what a long-running server wants: one line at the first call, none after.
//
// The module-level set is process state on purpose. REJECTED: a set per transport, which would warn once per client
// and so once per request for a program that makes a client per request.

import { RESPONSE_HEADERS, type Logger } from '../contract'

const warnedVersions = new Set<string>()

export function warnOnDeprecation(headers: Headers, logger: Logger): void {
  const deprecation = headers.get(RESPONSE_HEADERS.deprecation)
  const sunset = headers.get(RESPONSE_HEADERS.sunset)
  if (deprecation === null && sunset === null) return

  const version = headers.get(RESPONSE_HEADERS.apiVersion) ?? 'unknown'
  if (warnedVersions.has(version)) return
  warnedVersions.add(version)

  const link = headers.get(RESPONSE_HEADERS.link)
  const fields: Record<string, string> = { apiVersion: version }
  if (sunset !== null) fields.sunset = sunset
  if (link !== null) fields.link = link

  const ending = sunset === null ? '' : ` and stops working on ${sunset}`
  const more = link === null ? '' : ` See ${link}.`
  logger.warn(
    `FinSour API version ${version} is deprecated${ending}. Upgrade before it is retired.${more}`,
    fields,
  )
}

/** For tests only: forget which versions were already warned about. */
export function resetDeprecationWarnings(): void {
  warnedVersions.clear()
}
