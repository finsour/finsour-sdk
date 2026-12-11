// Every document API in the table has its method, sends its own path as a multipart upload, and is consent-bound
// exactly where the spec says so.
import { describe, expect, it } from 'vitest'

import type { ConsentInput } from '../../src/contract'
import { operations } from '../../src/generated/operations'
import { DocumentsResource } from '../../src/resources/documents'
import { JobsResource } from '../../src/resources/jobs'
import { FakeTransport, acceptedJob, fakeClock } from '../jobs/fake-transport'

const documentOperations = operations.filter((operation) => operation.mode === 'async-document')
const consent: ConsentInput = { obtained: true, purpose: 'kyc', at: '2026-12-10T10:00:00.000Z' }
const PDF = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0, 0, 0, 0])

function setup() {
  const transport = new FakeTransport()
  transport.postHandler = () => acceptedJob()
  const documents = new DocumentsResource(transport, new JobsResource(transport), fakeClock())
  return { transport, documents }
}

function methodOf(documents: DocumentsResource, id: string) {
  const name = id.split('.')[1] ?? ''
  const method = (documents as unknown as Record<string, unknown>)[name]
  if (typeof method !== 'function') throw new Error(`no documents.${name}`)
  return method.bind(documents) as (file: Uint8Array, options?: object) => Promise<unknown>
}

describe('the documents resource', () => {
  it('has 22 document APIs, each with a method of the same name', () => {
    expect(documentOperations).toHaveLength(22)
    const { documents } = setup()
    for (const operation of documentOperations) {
      expect(typeof methodOf(documents, operation.id), operation.id).toBe('function')
    }
  })

  it('defines no method the table lacks', () => {
    const names = new Set(documentOperations.map((operation) => operation.id.split('.')[1]))
    const defined = Object.getOwnPropertyNames(DocumentsResource.prototype).filter(
      (name) => name !== 'constructor' && name !== 'upload',
    )
    expect(defined.filter((name) => !names.has(name))).toEqual([])
  })

  it.each(documentOperations.map((operation) => [operation.id, operation] as const))(
    '%s uploads to its own path',
    async (id, operation) => {
      const { transport, documents } = setup()
      const job = await methodOf(documents, id)(PDF, operation.consentRequired ? { consent } : {})

      expect(transport.sentPost(1).path).toBe(operation.path)
      expect(transport.sentPost(1).body.kind).toBe('multipart')
      expect(job).toMatchObject({ operationId: id })
    },
  )

  it.each(
    documentOperations
      .filter((operation) => operation.consentRequired)
      .map((operation) => [operation.id] as const),
  )('%s refuses a call without consent before reading or sending anything', async (id) => {
    const { transport, documents } = setup()
    await expect(methodOf(documents, id)(PDF)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(transport.posts).toHaveLength(0)
  })

  it('treats the same set as consent-bound as the spec does', () => {
    expect(
      documentOperations.filter((operation) => operation.consentRequired).map((entry) => entry.id),
    ).toEqual([
      'documents.panCard',
      'documents.aadhaarCard',
      'documents.drivingLicence',
      'documents.voterId',
      'documents.passport',
      'documents.photoId',
      'documents.utilityBill',
      'documents.form16',
      'documents.apaarCard',
      'documents.bloodTestReport',
      'documents.bankStatement',
      'documents.cheque',
      'documents.payslip',
    ])
  })
})
