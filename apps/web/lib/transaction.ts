import type { Hash, PublicClient } from 'viem'

/**
 * Waits for a transaction that MetaMask sent, and returns its final hash. The user can speed it up in MetaMask, which
 * gives it another hash, or cancel it, which puts another transaction in its place.
 */
export async function confirmTransaction(client: PublicClient, hash: Hash): Promise<Hash> {
  let isCancelled = false
  const receipt = await client.waitForTransactionReceipt({
    hash,
    timeout: 180_000,
    onReplaced: ({ reason }) => {
      isCancelled = reason !== 'repriced'
    },
  })
  if (isCancelled) throw new Error('the transaction was cancelled in MetaMask.')
  if (receipt.status !== 'success') throw new Error('the transaction failed.')
  return receipt.transactionHash
}
