import type { PublicClient, ReplacementReason } from 'viem'
import { expect, it } from 'vitest'
import { confirmTransaction } from '../lib/transaction.ts'

/** A MOCK node: the wallet replaced the transaction, or not, and it was mined with this status. */
const mockClient = (status: 'success' | 'reverted', reason?: ReplacementReason) =>
  ({
    waitForTransactionReceipt: async ({ onReplaced }: { onReplaced: (r: { reason: ReplacementReason }) => void }) => {
      if (reason) onReplaced({ reason })
      return { status, transactionHash: reason ? '0xnew' : '0xold' }
    },
  }) as unknown as PublicClient

it('follows a transaction that the user sped up or cancelled in MetaMask', async () => {
  expect(await confirmTransaction(mockClient('success'), '0xold')).toBe('0xold')
  expect(await confirmTransaction(mockClient('success', 'repriced'), '0xold')).toBe('0xnew')
  await expect(confirmTransaction(mockClient('success', 'cancelled'), '0xold')).rejects.toThrow('was cancelled')
  await expect(confirmTransaction(mockClient('reverted'), '0xold')).rejects.toThrow('failed')
})
