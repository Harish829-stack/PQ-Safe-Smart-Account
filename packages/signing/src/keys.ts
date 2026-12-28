/// <reference path="./ethdilithium-js.d.ts" />
import { publicKeyToBlob65 } from 'ethdilithium-js/mldsa65.js'
import { type Hash, type Hex, hexToBytes, isHex, keccak256, size } from 'viem'
import { EXPANDED_KEY_BYTES, MLDSA65_PUBLIC_KEY_BYTES } from './constants.ts'
import { VaultError } from './errors.ts'

/** An ML-DSA-65 public key in the three forms that the vault needs. All of it is public data. */
export interface PqKey {
  /** The FIPS 204 encoding, as the Snap returns it. */
  readonly raw: Hex
  /** The form that the on-chain verifier reads. It travels in every operation. */
  readonly expanded: Hex
  /** keccak256 of `expanded`: the vault's commitment. */
  readonly id: Hash
}

const cache = new Map<Hash, PqKey>()

/**
 * Expands a raw public key with ZKNox's own tool.
 *
 * Always derive `id` like this, and never take it from someone else. The verifier can't tell an honest key from one
 * for which anybody can forge signatures.
 */
export function expandKey(raw: Hex): PqKey {
  if (!isHex(raw) || size(raw) !== MLDSA65_PUBLIC_KEY_BYTES)
    throw new VaultError('INVALID_PUBLIC_KEY', `An ML-DSA-65 public key has ${MLDSA65_PUBLIC_KEY_BYTES} bytes.`)
  const normalized = raw.toLowerCase() as Hex
  const rawHash = keccak256(normalized)
  let key = cache.get(rawHash)
  if (!key) {
    const expanded = publicKeyToBlob65(hexToBytes(normalized))
    if (size(expanded) !== EXPANDED_KEY_BYTES)
      throw new VaultError('INVALID_PUBLIC_KEY', 'The expanded ML-DSA-65 key has an unexpected size.')
    key = Object.freeze({ raw: normalized, expanded, id: keccak256(expanded) })
    cache.set(rawHash, key)
  }
  return key
}
