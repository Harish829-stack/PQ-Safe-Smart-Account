// TEST ONLY. Key pairs for tests, the same as in contracts/test/utils/PQVaultTest.sol. Anyone can sign with them.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { bytesToHex, type Hex, hexToBytes, keccak256, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

const testKey = (name: string) => keccak256(toHex(`pq-vault test: ${name}`))

export const owner = privateKeyToAccount(testKey('ECDSA owner'))
export const stranger = privateKeyToAccount(testKey('ECDSA stranger'))
export const ownerPq = ml_dsa65.keygen(hexToBytes(testKey('ML-DSA owner')))
export const strangerPq = ml_dsa65.keygen(hexToBytes(testKey('ML-DSA stranger')))

/** Deterministic, so that the test vectors stay the same. */
export const signMldsa = (hash: Hex, { secretKey }: { secretKey: Uint8Array }): Hex =>
  bytesToHex(ml_dsa65.sign(hexToBytes(hash), secretKey, { extraEntropy: false }))

export function flipBit(hex: Hex, byte: number): Hex {
  const bytes = hexToBytes(hex)
  bytes[byte] = (bytes[byte] ?? 0) ^ 1
  return bytesToHex(bytes)
}
