'use client'
import {
  approveWithMetaMask,
  approveWithSnap,
  isCurrent,
  type OperationResult,
  type PreparedOperation,
  type SignedOperation,
  submitOperation,
  type Vault,
  type WalletProvider,
  waitForOperation,
} from '@pq-vault/signing'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { Hash, Hex } from 'viem'
import { canResubmit, codeOf, readAgain } from '@/lib/errors.ts'
import { useSession } from '@/lib/session.tsx'
import { vaultQueryKey } from '../vault-parts.tsx'

/** What the vault should do, before anybody has signed it. */
export interface Job {
  kind: 'payment' | 'change'
  /** While it runs, such as "Sending 0.01 ETH". */
  title: string
  /** After it, such as "0.01 ETH sent". */
  done: string
  /** More about the result. */
  note?: string
  /** What the new key or owner has to sign first, if the job needs that. */
  prelude?: string
  vault: Vault
  /** Builds the operation. After fees or the nonce changed it runs again, so it keeps what was signed before. */
  prepare: () => Promise<PreparedOperation>
}

export type Phase = 'prepare' | 'first' | 'second' | 'submit' | 'wait' | 'done'

export interface Progress {
  job: Job
  phase: Phase
  prepared?: PreparedOperation
  ecdsa?: Hex
  signed?: SignedOperation
  hash?: Hash
  result?: OperationResult
}

/**
 * One click runs a whole operation: it prepares it, asks MetaMask and then PQ Signer, hands it to the bundler and waits
 * for the block. When something fails, everything before it is kept, and `resume` goes on from there.
 */
export function useOperation(provider: WalletProvider | undefined) {
  const { client, bundler } = useSession()
  const queryClient = useQueryClient()
  const [progress, setProgress] = useState<Progress>()

  const { mutate, isPending, error, reset } = useMutation({
    mutationFn: async (start: Progress) => {
      if (!provider) return
      let at = start
      const go = (next: Partial<Progress>) => {
        at = { ...at, ...next }
        setProgress(at)
      }
      const { vault } = at.job
      setProgress(at)

      // An approval that was refused some time ago can be for a fee that is too low by now.
      const { prepared } = at
      if (at.phase === 'first' && prepared && !(await readAgain(() => isCurrent({ client, bundler, prepared }))))
        go({ phase: 'prepare' })
      if (at.phase === 'prepare') go({ phase: 'first', prepared: await readAgain(at.job.prepare) })
      if (at.phase === 'first')
        go({
          phase: 'second',
          ecdsa: await approveWithMetaMask({ client, provider, vault, prepared: at.prepared as PreparedOperation }),
        })
      if (at.phase === 'second')
        go({
          phase: 'submit',
          signed: await approveWithSnap({
            provider,
            vault,
            prepared: at.prepared as PreparedOperation,
            ecdsa: at.ecdsa as Hex,
          }),
        })
      if (at.phase === 'submit')
        go({
          phase: 'wait',
          hash: await submitOperation({ client, bundler, vault, signed: at.signed as SignedOperation }),
        })
      if (at.phase === 'wait')
        try {
          go({
            phase: 'done',
            result: await waitForOperation({ client, bundler, vault, hash: at.hash as Hash }),
          })
        } finally {
          for (const part of ['funds', 'history'] as const)
            queryClient.invalidateQueries({ queryKey: vaultQueryKey(vault, part) })
        }
    },
    // A change of a key is on the page before the visitor goes back to the vault.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['v3'] }),
    // The network's state on top of the page has to agree with what just happened.
    onError: () => queryClient.invalidateQueries({ queryKey: ['health'] }),
  })

  const code = codeOf(error)
  /** Signatures for an operation that can't go through any more are worthless, so both keys approve a new one. */
  const mustStartAgain =
    code === 'HASH_MISMATCH' || (progress?.phase === 'submit' && error !== null && !canResubmit(error))
  return {
    progress,
    isPending,
    error,
    mustStartAgain,
    start: (job: Job) => mutate({ job, phase: 'prepare' }),
    /** Goes on after an error, without repeating what has worked. */
    resume: () => {
      if (progress) mutate(mustStartAgain ? { job: progress.job, phase: 'prepare' } : progress)
    },
    close: () => {
      reset()
      setProgress(undefined)
    },
  }
}

export type Running = ReturnType<typeof useOperation>
