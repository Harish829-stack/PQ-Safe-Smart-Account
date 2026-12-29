import { bytesToHex, size } from 'viem'
import { describe, expect, test } from 'vitest'
import snap from '../../../snap/snap.manifest.json' with { type: 'json' }
import { PQ_SIGNER_ID, PQ_SIGNER_VERSION } from '../src/constants.ts'
import {
  ALGORITHM_NAMES,
  ALGORITHMS,
  algorithmById,
  compressFalconSignature,
  expandFalconSignature,
  expandKey,
  isAlgorithmName,
  operationSignatureBytes,
  sampleSignature,
  verifyPq,
} from '../src/index.ts'
import { flipBit } from './test-keys.ts'

const HASH = `0x${'ab'.repeat(32)}` as const

describe.each(ALGORITHM_NAMES)('%s', (name) => {
  const algorithm = ALGORITHMS[name]
  const { publicKey, secretKey } = algorithm.signer.keygen()
  const raw = bytesToHex(publicKey)
  const signature = bytesToHex(
    algorithm.toVerifierSignature(algorithm.signer.sign(new Uint8Array(32).fill(0xab), secretKey)),
  )

  test('has the sizes that the contracts expect', () => {
    expect([publicKey.length, size(expandKey(raw, name).expanded), size(signature)]).toEqual([
      algorithm.publicKeyBytes,
      algorithm.keyBytes,
      algorithm.signatureBytes,
    ])
    expect(size(sampleSignature(expandKey(raw, name).expanded, name))).toBe(operationSignatureBytes(name))
  })

  test('accepts the real signature in its on-chain form, and nothing else', () => {
    expect(verifyPq(name, HASH, signature, raw)).toBe(true)
    expect(verifyPq(name, `0x${'ac'.repeat(32)}`, signature, raw)).toBe(false)
    expect(verifyPq(name, HASH, flipBit(signature, 300), raw)).toBe(false)
    expect(verifyPq(name, HASH, `${signature}00`, raw)).toBe(false)
  })

  test('refuses a public key of another algorithm', () => {
    const other = name === 'Falcon-512' ? 'ML-DSA-44' : 'Falcon-512'
    expect(() => expandKey(raw, other)).toThrow('public key has')
  })

  test('is found by its number', () => expect(algorithmById(algorithm.id)).toBe(name))
})

test('Falcon signatures survive the way to the on-chain form and back', () => {
  const { signer } = ALGORITHMS['Falcon-512']
  const { secretKey } = signer.keygen()
  for (let i = 0; i < 50; i++) {
    const signature = signer.sign(crypto.getRandomValues(new Uint8Array(32)), secretKey)
    expect(compressFalconSignature(expandFalconSignature(signature))).toEqual(signature)
  }
})

test('refuses malformed Falcon values', () => {
  expect(() => expandFalconSignature(new Uint8Array(666))).toThrow('not a Falcon-512 signature')
  expect(() => expandFalconSignature(new Uint8Array(666).fill(0xff, 1).fill(0x39, 0, 1))).toThrow('invalid')
  expect(compressFalconSignature(new Uint8Array(1064).fill(0xff))).toBeUndefined()
  expect(compressFalconSignature(new Uint8Array(1000))).toBeUndefined()
})

test('knows no other algorithm', () => {
  expect(algorithmById(4)).toBeUndefined()
  expect(['Falcon-1024', 'toString', undefined].map(isAlgorithmName)).toEqual([false, false, false])
})

test('asks for the Snap in this repository', () => {
  expect(PQ_SIGNER_ID).toBe(`npm:${snap.source.location.npm.packageName}`)
  expect(PQ_SIGNER_VERSION).toBe(snap.version)
})
