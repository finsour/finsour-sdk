// `warnOnDeprecation` (once per process per answering version) and `defaultLogger`. The transport test covers the
// warning end to end; this file pins the rules on their own: which headers trigger it, what the line carries, and that
// a second answer from the same version is silent.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Logger } from '../../src/contract'
import { defaultLogger } from '../../src/core/logger'
import { resetDeprecationWarnings, warnOnDeprecation } from '../../src/core/versions'

interface Warning {
  readonly message: string
  readonly fields: unknown
}

function recorder(): { logger: Logger; warnings: Warning[] } {
  const warnings: Warning[] = []
  return {
    warnings,
    logger: {
      warn(message, fields) {
        warnings.push({ message, fields })
      },
    },
  }
}

beforeEach(() => {
  resetDeprecationWarnings()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('warnOnDeprecation', () => {
  it('stays silent when neither Deprecation nor Sunset is present', () => {
    const { logger, warnings } = recorder()
    warnOnDeprecation(new Headers({ 'x-finsour-api-version': '2026-09-01' }), logger)
    expect(warnings).toHaveLength(0)
  })

  it('warns on Deprecation alone', () => {
    const { logger, warnings } = recorder()
    warnOnDeprecation(
      new Headers({ deprecation: 'true', 'x-finsour-api-version': '2024-01-01' }),
      logger,
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toContain('2024-01-01')
    expect(warnings[0]?.message).toContain('deprecated')
  })

  it('warns on Sunset alone and includes the date and the link', () => {
    const { logger, warnings } = recorder()
    warnOnDeprecation(
      new Headers({
        sunset: 'Thu, 31 Dec 2026 23:59:59 GMT',
        link: '<https://docs.finsour.test/migrate>; rel="sunset"',
        'x-finsour-api-version': '2024-02-01',
      }),
      logger,
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toContain('Thu, 31 Dec 2026 23:59:59 GMT')
    expect(warnings[0]?.message).toContain('https://docs.finsour.test/migrate')
    expect(warnings[0]?.fields).toEqual({
      apiVersion: '2024-02-01',
      sunset: 'Thu, 31 Dec 2026 23:59:59 GMT',
      link: '<https://docs.finsour.test/migrate>; rel="sunset"',
    })
  })

  it('warns once per version, however many answers carry the header', () => {
    const { logger, warnings } = recorder()
    const first = new Headers({ deprecation: 'true', 'x-finsour-api-version': '2024-03-01' })
    warnOnDeprecation(first, logger)
    warnOnDeprecation(first, logger)
    warnOnDeprecation(
      new Headers({
        sunset: 'Thu, 31 Dec 2026 23:59:59 GMT',
        'x-finsour-api-version': '2024-03-01',
      }),
      logger,
    )
    expect(warnings).toHaveLength(1)
  })

  it('warns again for a different version, and once for an answer that names none', () => {
    const { logger, warnings } = recorder()
    warnOnDeprecation(
      new Headers({ deprecation: 'true', 'x-finsour-api-version': '2024-04-01' }),
      logger,
    )
    warnOnDeprecation(
      new Headers({ deprecation: 'true', 'x-finsour-api-version': '2024-05-01' }),
      logger,
    )
    warnOnDeprecation(new Headers({ deprecation: 'true' }), logger)
    warnOnDeprecation(new Headers({ deprecation: 'true' }), logger)
    expect(warnings).toHaveLength(3)
  })

  it('is shared across loggers, because the state is per process', () => {
    const one = recorder()
    const two = recorder()
    const deprecated = new Headers({ deprecation: 'true', 'x-finsour-api-version': '2024-06-01' })
    warnOnDeprecation(deprecated, one.logger)
    warnOnDeprecation(deprecated, two.logger)
    expect(one.warnings).toHaveLength(1)
    expect(two.warnings).toHaveLength(0)
  })
})

describe('defaultLogger', () => {
  it('writes warn to console.warn with a [finsour] prefix and the fields', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    defaultLogger.warn('something odd', { code: 'X', attempt: 2 })
    expect(spy).toHaveBeenCalledWith('[finsour] something odd', { code: 'X', attempt: 2 })
  })

  it('passes an empty string when there are no fields', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    defaultLogger.warn('plain')
    expect(spy).toHaveBeenCalledWith('[finsour] plain', '')
  })

  it('has no debug, so a library default never prints retries', () => {
    expect(defaultLogger.debug).toBeUndefined()
  })
})
