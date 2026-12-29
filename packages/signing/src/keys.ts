import { bytesToHex, type Hash, type Hex, hexToBytes, isHex, keccak256, size } from 'viem'
import { ALGORITHMS, type AlgorithmName } from './algorithms.ts'
import { VaultError } from './errors.ts'

/** A post-quantum public key in the three forms that the vault needs. All of it is public data. */
export interface PqKey {
  readonly algorithm: AlgorithmName
  /** The encoding of its standard, as the Snap returns it. */
  readonly raw: Hex
  /** The form that the on-chain verifier reads. It travels in every operation. */
  readonly expanded: Hex
  /** keccak256 of `expanded`: the vault's commitment. */
  readonly id: Hash
}

const cache = new Map<string, PqKey>()

/**
 * Brings a raw public key into the form that the on-chain verifier reads. For ML-DSA it uses ZKNox's own tool.
 *
 * Always derive `id` like this, and never take it from someone else. The verifier can't tell an honest key from one
 * for which anybody can forge signatures.
 */
export function expandKey(raw: Hex, algorithm: AlgorithmName = 'ML-DSA-65'): PqKey {
  const { publicKeyBytes, keyBytes, toVerifierKey } = ALGORITHMS[algorithm]
  if (!isHex(raw) || size(raw) !== publicKeyBytes)
    throw new VaultError('INVALID_PUBLIC_KEY', `An ${algorithm} public key has ${publicKeyBytes} bytes.`)
  const normalized = raw.toLowerCase() as Hex
  const cacheKey = `${algorithm} ${keccak256(normalized)}`
  let key = cache.get(cacheKey)
  if (!key) {
    const expanded = bytesToHex(toVerifierKey(hexToBytes(normalized)))
    if (size(expanded) !== keyBytes)
      throw new VaultError('INVALID_PUBLIC_KEY', `The expanded ${algorithm} key has an unexpected size.`)
    key = Object.freeze({ algorithm, raw: normalized, expanded, id: keccak256(expanded) })
    cache.set(cacheKey, key)
  }
  return key
}
