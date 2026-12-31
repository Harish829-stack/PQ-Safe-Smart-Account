import {
  type Address,
  type Block,
  bytesToHex,
  encodeFunctionData,
  type Hash,
  type Hex,
  hexToBytes,
  type PublicClient,
  slice,
} from 'viem'
import { verifierAbi } from './abi.ts'
import { ALGORITHMS, type AlgorithmName } from './algorithms.ts'
import { findError } from './errors.ts'
import { expandKey } from './keys.ts'
import { VERIFIER_ACCEPTS } from './signature.ts'

// Questions to the live contracts, with everything that somebody needs to ask them again: who was asked, with which data,
// at which block, and the answer as the node gave it.

export interface LiveCall {
  readonly to: Address
  readonly from?: Address
  readonly data: Hex
}

export interface LiveAnswer {
  readonly call: LiveCall
  /** What the contract returned, not decoded. Undefined if it reverted. */
  readonly raw: Hex | undefined
  /** The block whose state the contract saw. */
  readonly blockNumber: NonNullable<Block['number']>
  /** From the question to the answer, so it includes the way to the node. */
  readonly milliseconds: number
}

/** The block to ask about. Naming it, instead of "latest", lets a page say truthfully which state the answer is about. */
export const liveBlock = (client: PublicClient): Promise<bigint> => client.getBlockNumber({ cacheTime: 0 })

/**
 * Reads at a block that is only seconds old. Behind one address there are often several nodes, and one can be a block late
 * and refuse. So a failure is tried twice more.
 */
export async function readAtNewBlock<T>(read: () => Promise<T>, waitMs = 1_000): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read()
    } catch (error) {
      if (attempt === 3 || findError(error, 'ExecutionRevertedError')) throw error
      await new Promise((resolve) => setTimeout(resolve, waitMs))
    }
  }
}

/** An `eth_call`. A contract that reverts has answered. A node that fails has not, so that throws. */
export async function askLive(client: PublicClient, call: LiveCall, blockNumber: bigint): Promise<LiveAnswer> {
  const { to, from, data } = call
  let start = 0
  const raw = await readAtNewBlock(() => {
    start = performance.now()
    return client.call({ to, data, blockNumber, ...(from && { account: from }) })
  }).then(
    (result) => result.data ?? '0x',
    (error) => {
      if (findError(error, 'ExecutionRevertedError')) return undefined
      throw error
    },
  )
  return { call, raw, blockNumber, milliseconds: Math.max(1, Math.round(performance.now() - start)) }
}

export const verifierCall = (
  verifier: Address,
  { hash, mldsa, expandedKey }: { hash: Hash; mldsa: Hex; expandedKey: Hex },
): LiveCall => ({
  to: verifier,
  data: encodeFunctionData({ abi: verifierAbi, functionName: 'verify', args: [expandedKey, hash, mldsa] }),
})

/** The answer of a verifier is a `bytes4`, which the ABI fills up to 32 bytes. */
export const verifierAccepts = ({ raw }: Pick<LiveAnswer, 'raw'>): boolean =>
  raw !== undefined && raw.length === 66 && slice(raw, 0, 4) === VERIFIER_ACCEPTS

/**
 * A signature in the form that the on-chain verifier reads. Undefined if there is none: Falcon-512 is packed on its way to
 * the chain, and some changes break the packing itself, so that no contract can be asked.
 */
export function toVerifierForm(algorithm: AlgorithmName, signature: Uint8Array): Hex | undefined {
  try {
    return bytesToHex(ALGORITHMS[algorithm].toVerifierSignature(signature))
  } catch {
    return undefined
  }
}

/** Asks the live verifier about any signature by a PQ Signer key. It needs no vault and sends no transaction. */
export async function askVerifierLive(
  client: PublicClient,
  verifier: Address,
  algorithm: AlgorithmName,
  { hash, signature, publicKey }: { hash: Hash; signature: Hex; publicKey: Hex },
): Promise<LiveAnswer & { readonly isAccepted: boolean }> {
  const mldsa = toVerifierForm(algorithm, hexToBytes(signature))
  if (!mldsa) throw new Error('the verifier has no form for this signature.')
  const { expanded: expandedKey } = expandKey(publicKey, algorithm)
  const answer = await askLive(client, verifierCall(verifier, { hash, mldsa, expandedKey }), await liveBlock(client))
  return { ...answer, isAccepted: verifierAccepts(answer) }
}
