/// <reference path="./ethdilithium-js.d.ts" />
import { falcon512padded } from '@noble/post-quantum/falcon.js'
import { ml_dsa44, ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js'
import type { Signer } from '@noble/post-quantum/utils.js'
import { publicKeyToBlob44 } from 'ethdilithium-js/mldsa44.js'
import { publicKeyToBlob65 } from 'ethdilithium-js/mldsa65.js'
import { hexToBytes } from 'viem'
import { compressFalconSignature, expandFalconSignature, falconVerifierKey } from './falcon.ts'

/** The post-quantum algorithms of version 2, by the names that the PQ Signer Snap uses. Version 1 has ML-DSA-65 only. */
export type AlgorithmName = 'ML-DSA-44' | 'ML-DSA-65' | 'SLH-DSA-SHA2-128s' | 'Falcon-512'

export interface Algorithm {
  /** Its number in the contract's `Algorithm` enum. */
  readonly id: number
  readonly standard: string
  /** NIST's security category, from 1 (about AES-128) to 5 (about AES-256). */
  readonly category: number
  /** The public key as its standard encodes it. */
  readonly publicKeyBytes: number
  /** The key as the on-chain verifier reads it. */
  readonly keyBytes: number
  /** The signature as the on-chain verifier reads it. */
  readonly signatureBytes: number
  /** Covers the verifier's work with a margin. What the bundler estimates for the rest of the validation comes on top. */
  readonly minVerificationGas: bigint
  /** From `@noble/post-quantum`, which shares no code with the contracts. */
  readonly signer: Signer
  readonly toVerifierKey: (publicKey: Uint8Array) => Uint8Array
  readonly toVerifierSignature: (signature: Uint8Array) => Uint8Array
  /** The reverse of `toVerifierSignature`. Undefined if there is no such signature. */
  readonly fromVerifierSignature: (signature: Uint8Array) => Uint8Array | undefined
}

const same = (bytes: Uint8Array) => bytes

export const ALGORITHMS: Readonly<Record<AlgorithmName, Algorithm>> = {
  'ML-DSA-44': {
    id: 0,
    standard: 'NIST FIPS 204',
    category: 2,
    publicKeyBytes: 1312,
    keyBytes: 21_216,
    signatureBytes: 2420,
    minVerificationGas: 1_400_000n,
    signer: ml_dsa44,
    toVerifierKey: (key) => hexToBytes(publicKeyToBlob44(key)),
    toVerifierSignature: same,
    fromVerifierSignature: same,
  },
  'ML-DSA-65': {
    id: 1,
    standard: 'NIST FIPS 204',
    category: 3,
    publicKeyBytes: 1952,
    keyBytes: 38_112,
    signatureBytes: 3309,
    minVerificationGas: 1_700_000n,
    signer: ml_dsa65,
    toVerifierKey: (key) => hexToBytes(publicKeyToBlob65(key)),
    toVerifierSignature: same,
    fromVerifierSignature: same,
  },
  'SLH-DSA-SHA2-128s': {
    id: 2,
    standard: 'NIST FIPS 205',
    category: 1,
    publicKeyBytes: 32,
    keyBytes: 32,
    signatureBytes: 7856,
    // The cost depends on the signature. The verifier's own upper bound is 950,000.
    minVerificationGas: 1_200_000n,
    signer: slh_dsa_sha2_128s,
    toVerifierKey: same,
    toVerifierSignature: same,
    fromVerifierSignature: same,
  },
  'Falcon-512': {
    id: 3,
    standard: 'Falcon Round 3, not a final NIST standard',
    category: 1,
    publicKeyBytes: 897,
    keyBytes: 1024,
    signatureBytes: 1064,
    minVerificationGas: 700_000n,
    signer: falcon512padded,
    toVerifierKey: falconVerifierKey,
    toVerifierSignature: expandFalconSignature,
    fromVerifierSignature: compressFalconSignature,
  },
}

export const ALGORITHM_NAMES = Object.keys(ALGORITHMS) as AlgorithmName[]
export const isAlgorithmName = (value: unknown): value is AlgorithmName =>
  typeof value === 'string' && Object.hasOwn(ALGORITHMS, value)
/** The algorithm with this number in the contract's enum. */
export const algorithmById = (id: number): AlgorithmName | undefined =>
  ALGORITHM_NAMES.find((name) => ALGORITHMS[name].id === id)
