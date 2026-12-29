import { falcon512padded, falcon1024padded } from '@noble/post-quantum/falcon.js'
import { ml_dsa44, ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js'
import type { Signer } from '@noble/post-quantum/utils.js'

interface Algorithm {
  /** From @noble/post-quantum. It signs the 32-byte hash as the message, with an empty context where one exists. */
  signer: Signer
  standard: string
  /** NIST's security category, from 1 (about AES-128) to 5 (about AES-256). */
  category: number
}

const FALCON = 'Falcon Round 3, not a final NIST standard'

export const ALGORITHMS = {
  'ML-DSA-44': { signer: ml_dsa44, standard: 'NIST FIPS 204', category: 2 },
  'ML-DSA-65': { signer: ml_dsa65, standard: 'NIST FIPS 204', category: 3 },
  'SLH-DSA-SHA2-128s': { signer: slh_dsa_sha2_128s, standard: 'NIST FIPS 205', category: 1 },
  // The padded form, so that every signature has the same length. NIST has not published the final standard, FN-DSA.
  'Falcon-512': { signer: falcon512padded, standard: FALCON, category: 1 },
  'Falcon-1024': { signer: falcon1024padded, standard: FALCON, category: 5 },
} satisfies Record<string, Algorithm>

export type AlgorithmName = keyof typeof ALGORITHMS

export function isAlgorithmName(value: unknown): value is AlgorithmName {
  return typeof value === 'string' && Object.hasOwn(ALGORITHMS, value)
}

export function getAlgorithm(name: AlgorithmName): Algorithm {
  return ALGORITHMS[name]
}

/** The byte lengths that the algorithm fixes. */
export function lengthsOf(name: AlgorithmName) {
  const { seed, publicKey, signature } = getAlgorithm(name).signer.lengths
  if (!seed || !publicKey || !signature) throw new Error(`${name} has no fixed lengths`)
  return { seed, publicKey, signature }
}
