import type { Address, Hash, PublicClient } from 'viem'
import { entryPoint09Abi } from 'viem/account-abstraction'
import { vaultAbi } from './abi.ts'
import { ENTRY_POINT } from './constants.ts'
import { searchBack } from './events.ts'

/** An operation that the EntryPoint executed for a vault. */
export interface PastOperation {
  readonly hash: Hash
  readonly transactionHash: Hash
  readonly blockNumber: bigint
  /** Whether the vault's call succeeded. If not, the vault still paid the fee. */
  readonly success: boolean
  /** Whether the vault reported that it had checked both signatures. */
  readonly bothVerified: boolean
  /** What the vault paid, in wei. */
  readonly chargedFee: bigint
}

export interface History {
  /** Newest first. */
  readonly operations: readonly PastOperation[]
  /** The first block of the search. Later than asked for when the node has dropped older events. */
  readonly searchedFrom: bigint
}

/** The vault's operations, from the events of the EntryPoint and the vault. */
export async function getHistory(
  client: PublicClient,
  vault: Address,
  { fromBlock }: { fromBlock: bigint },
): Promise<History> {
  const latest = await client.getBlockNumber({ cacheTime: 0 })
  const { found, from } = await searchBack(
    async (start, end) => {
      const range = { fromBlock: start, toBlock: end, strict: true } as const
      const [executed, verified] = await Promise.all([
        client.getContractEvents({
          address: ENTRY_POINT,
          abi: entryPoint09Abi,
          eventName: 'UserOperationEvent',
          args: { sender: vault },
          ...range,
        }),
        client.getContractEvents({ address: vault, abi: vaultAbi, eventName: 'HybridSignatureVerified', ...range }),
      ])
      const checked = new Set(verified.map(({ args }) => args.userOpHash))
      return executed.map(({ args, transactionHash, blockNumber }) => ({
        hash: args.userOpHash,
        transactionHash,
        blockNumber,
        success: args.success,
        bothVerified: checked.has(args.userOpHash),
        chargedFee: args.actualGasCost,
      }))
    },
    fromBlock,
    latest,
  )
  return { operations: found.reverse(), searchedFrom: from }
}
