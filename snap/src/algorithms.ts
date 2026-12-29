import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js'
import type { Signer } from '@noble/post-quantum/utils.js'

interface Algorithm {
  /** From @noble/post-quantum. It signs the 32-byte hash as the message, with an empty context where one exists. */
  signer: Signer
  standard: string
  /** NIST's security category, from 1 (about AES-128) to 5 (about AES-256). */
  category: number
}

export const ALGORITHMS = {
  'ML-DSA-44': { signer: ml_dsa44, standard: 'NIST FIPS 204', category: 2 },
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
