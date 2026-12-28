import { concatHex, type Hex, size, slice } from 'viem'
import { describe, expect, test } from 'vitest'
import { decodeSignature, expandKey, parseSnapSignature, sampleSignature, verifyMldsa } from '../src/index.ts'
import { flipBit } from './test-keys.ts'
import { vectors } from './vectors.ts'

const { ecdsa, mldsa } = vectors.valid[0]
const hybrid = concatHex(['0x01', ecdsa, mldsa])

describe("the Snap's answer", () => {
  test('gives the ML-DSA signature', () => {
    expect(parseSnapSignature({ signature: hybrid, version: 1 }, ecdsa)).toBe(mldsa)
  })

  test.each<[string, unknown]>([
    ['nothing', undefined],
    ['null', null],
    ['no signature', { version: 1 }],
    ['a signature that is not hex', { signature: 'signed', version: 1 }],
    ['an empty signature', { signature: '0x', version: 1 }],
    ['another version', { signature: hybrid, version: 2 }],
    ['another version byte', { signature: concatHex(['0x02', ecdsa, mldsa]), version: 1 }],
    ['one byte too few', { signature: slice(hybrid, 0, size(hybrid) - 1), version: 1 }],
    ['one byte too many', { signature: concatHex([hybrid, '0x00']), version: 1 }],
    ['a changed ECDSA signature', { signature: flipBit(hybrid, 5), version: 1 }],
  ])('is refused with %s', (_, answer) => {
    expect(() => parseSnapSignature(answer, ecdsa)).toThrow(expect.objectContaining({ code: 'SNAP_BAD_RESPONSE' }))
  })
})

test.each<Hex>(['0x', '0x1234', hybrid])('a signature that is not three byte strings is malformed', (signature) => {
  expect(() => decodeSignature(signature)).toThrow(expect.objectContaining({ code: 'SIGNATURE_MALFORMED' }))
})

test('the signature for gas estimates has the real sizes and the real key, and is worthless', () => {
  const { expanded, raw } = vectors.key
  const sample = decodeSignature(sampleSignature(expanded))
  expect([size(sample.ecdsa), size(sample.mldsa)]).toEqual([size(ecdsa), size(mldsa)])
  expect(sample.expandedKey).toBe(expanded)
  expect(verifyMldsa(`0x${'00'.repeat(32)}`, sample.mldsa, raw)).toBe(false)
})

describe('a public key', () => {
  const { raw } = vectors.key

  test('is expanded once, however it is written', () => {
    expect(expandKey(`0x${raw.slice(2).toUpperCase()}`)).toBe(expandKey(raw))
  })

  test('gives another commitment when one bit changes', () => {
    expect(expandKey(flipBit(raw, 1951)).id).not.toBe(vectors.key.id)
  })

  test.each<Hex>(['0x', slice(raw, 1), concatHex([raw, '0x00']), `0x${'zz'.repeat(1952)}`])(
    'of the wrong form is refused',
    (key) => {
      expect(() => expandKey(key)).toThrow(expect.objectContaining({ code: 'INVALID_PUBLIC_KEY' }))
    },
  )
})
