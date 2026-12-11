import { describe, expect, it } from 'vitest'

import { DOCUMENT_MEDIA_TYPES } from '../../src/contract'
import { detectDocumentMediaType } from '../../src/resources/documents'

describe('detectDocumentMediaType', () => {
  it.each([
    ['a PDF', [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37], 'application/pdf'],
    ['a JPEG', [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], 'image/jpeg'],
    ['a JPEG written by a camera (EXIF)', [0xff, 0xd8, 0xff, 0xe1], 'image/jpeg'],
    ['a PNG', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'image/png'],
  ] as const)('reads %s from its first bytes', (_label, bytes, expected) => {
    expect(detectDocumentMediaType(Uint8Array.from(bytes))).toBe(expected)
  })

  it.each([
    ['a GIF', [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]],
    ['a ZIP', [0x50, 0x4b, 0x03, 0x04]],
    ['a PDF signature after a leading space', [0x20, 0x25, 0x50, 0x44, 0x46]],
    ['a PDF signature one byte short', [0x25, 0x50, 0x44]],
    ['a JPEG signature one byte short', [0xff, 0xd8]],
    ['a PNG signature three bytes long', [0x89, 0x50, 0x4e]],
    ['text', [0x68, 0x65, 0x6c, 0x6c, 0x6f]],
    ['nothing', []],
  ] as const)('does not read %s as a document', (_label, bytes) => {
    expect(detectDocumentMediaType(Uint8Array.from(bytes))).toBeNull()
  })

  it('only ever answers one of the three types the contract lists', () => {
    const answers = new Set(
      [
        [0x25, 0x50, 0x44, 0x46],
        [0xff, 0xd8, 0xff],
        [0x89, 0x50, 0x4e, 0x47],
      ].map((bytes) => detectDocumentMediaType(Uint8Array.from(bytes))),
    )
    expect([...answers].sort()).toEqual([...DOCUMENT_MEDIA_TYPES].sort())
  })
})
