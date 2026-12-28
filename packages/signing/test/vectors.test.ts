// The other half of contracts/test/PQVault.vectors.t.sol: the same file, checked by the library.
import { bytesToHex, keccak256 } from 'viem'
import { describe, expect, test } from 'vitest'
import {
  assertSignature,
  checkSignature,
  decodeSignature,
  encodeCalls,
  encodeSignature,
  expandKey,
  hashOperation,
} from '../src/index.ts'
import { owner, ownerPq } from './test-keys.ts'
import { vectors } from './vectors.ts'

const signers = { owner: vectors.owner, publicKey: vectors.key.raw }

test('the vectors belong to the test keys', () => {
  expect(vectors.owner).toBe(owner.address)
  expect(vectors.key.raw).toBe(bytesToHex(ownerPq.publicKey))
})

test('expanding the raw key gives the expanded key and pqKeyId', () => {
  expect(expandKey(vectors.key.raw)).toEqual(vectors.key)
})

describe('valid', () => {
  test.each(vectors.valid)('$name', async ({ calls, operation, hash, ecdsa, mldsa, signatureHash }) => {
    expect(encodeCalls(calls)).toBe(operation.callData)
    expect(hashOperation(operation)).toBe(hash)

    const parts = { ecdsa, mldsa, expandedKey: vectors.key.expanded }
    const signature = encodeSignature(parts)
    expect(keccak256(signature)).toBe(signatureHash)
    expect(decodeSignature(signature)).toEqual(parts)
    expect(await checkSignature(hash, signature, signers)).toEqual({ key: true, ecdsa: true, mldsa: true })
  })
})

describe('invalid', () => {
  const { hash } = vectors.valid[1]
  test.each(vectors.invalid)('$name', async ({ code, ecdsa, mldsa, expandedKey = vectors.key.expanded }) => {
    const signature = encodeSignature({ ecdsa, mldsa, expandedKey })
    await expect(assertSignature(hash, signature, signers)).rejects.toMatchObject({ code })

    // Exactly one of the three checks may fail, or the vector would not test what its name says.
    const checks = Object.values(await checkSignature(hash, signature, signers))
    expect(checks.filter((passed) => !passed)).toHaveLength(code === 'KEY_MISMATCH' ? 2 : 1)
  })
})
