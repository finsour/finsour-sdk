// The generated table and the hand-written resources must stay the same set. A new spec operation with no method, or a
// method with no operation, fails here by name instead of being found by a customer.
import { describe, expect, test } from 'vitest'
import type { OperationMeta } from '../../src/contract'
import type { DigilockerResource } from '../../src/digilocker'
import { operations } from '../../src/generated/operations'
import { BankingResource } from '../../src/resources/banking'
import { BusinessResource } from '../../src/resources/business'
import { IdentityResource } from '../../src/resources/identity'
import { LegalResource } from '../../src/resources/legal'
import { LogisticsResource } from '../../src/resources/logistics'
import { VehicleResource } from '../../src/resources/vehicle'
import { FakeTransport } from './fake-transport'

const table: readonly OperationMeta[] = operations
const transport = new FakeTransport()

const resources: Readonly<Record<string, object>> = {
  vehicle: new VehicleResource(transport),
  identity: new IdentityResource(transport, {} as unknown as DigilockerResource),
  business: new BusinessResource(transport),
  logistics: new LogisticsResource(transport),
  banking: new BankingResource(transport),
  legal: new LegalResource(transport),
}

function synchronousIds(): string[] {
  return table.filter((operation) => operation.mode === 'sync').map((operation) => operation.id)
}

/** The public methods a class defines, by name. */
function methodsOf(resource: object): string[] {
  const prototype = Object.getPrototypeOf(resource) as object
  return Object.getOwnPropertyNames(prototype)
    .filter((name) => name !== 'constructor')
    .filter((name) => typeof Reflect.get(prototype, name) === 'function')
    .sort()
}

describe('a method for every JSON operation', () => {
  test('there are 46 of them', () => {
    expect(synchronousIds()).toHaveLength(46)
  })

  test.each(synchronousIds())('%s has its method', (id) => {
    const [family = '', name = ''] = id.split('.')
    const resource = resources[family]
    expect(resource, `no resource for family ${family}`).toBeDefined()
    expect(methodsOf(resource ?? {})).toContain(name)
  })
})

describe('an operation for every method', () => {
  const known = new Set(synchronousIds())

  test.each(Object.keys(resources))('finsour.%s defines no method the table lacks', (family) => {
    for (const name of methodsOf(resources[family] ?? {})) {
      expect(known.has(`${family}.${name}`), `${family}.${name} is not a sync operation`).toBe(true)
    }
  })
})

describe('what is not a method', () => {
  test('the DigiLocker session steps are reachable by id and through `.digilocker`, not as identity methods', () => {
    const identity = methodsOf(resources.identity ?? {})
    for (const step of [
      'digilockerStart',
      'digilockerVerifyOtp',
      'digilockerAadhaar',
      'digilockerPan',
    ]) {
      expect(identity).not.toContain(step)
    }
    const steps = table.filter((operation) => operation.mode === 'digilocker')
    expect(steps.map((operation) => operation.id)).toEqual([
      'identity.digilockerStart',
      'identity.digilockerVerifyOtp',
      'identity.digilockerAadhaar',
      'identity.digilockerPan',
    ])
  })

  test('the retired APIs are gone from the table', () => {
    const ids = new Set(table.map((operation) => operation.id))
    for (const retired of [
      'identity.digilockerConsent',
      'identity.digilockerDrivingLicence',
      'vehicle.rcByChassis',
      'vehicle.rcByEngine',
    ]) {
      expect(ids.has(retired), retired).toBe(false)
    }
  })

  test('the document and composite APIs are not JSON methods', () => {
    expect(table.filter((operation) => operation.mode === 'async-document')).toHaveLength(22)
    expect(table.filter((operation) => operation.mode === 'async-composite')).toHaveLength(9)
  })
})
