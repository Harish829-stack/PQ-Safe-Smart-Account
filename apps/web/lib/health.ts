'use client'
import { getFees } from '@pq-vault/signing'
import { useQuery } from '@tanstack/react-query'
import { useSession } from './session.tsx'

/**
 * Whether the two services that this site needs are answering now: a Sepolia node, and the bundler that carries payments.
 * Shown before a visitor signs, so that nobody mistakes their trouble for a problem of the vault.
 */
export function useHealth() {
  const { client, bundler } = useSession()
  const node = useQuery({
    queryKey: ['health', 'node'],
    queryFn: () => client.getBlockNumber({ cacheTime: 0 }),
    refetchInterval: 20_000,
    retry: 2,
  })
  const carrier = useQuery({
    queryKey: ['health', 'bundler'],
    queryFn: () => getFees(bundler),
    refetchInterval: 60_000,
    retry: 2,
  })
  const state = node.isError || carrier.isError ? 'down' : node.data && carrier.data ? 'up' : 'unknown'
  return {
    state,
    block: node.data,
    isNodeDown: node.isError,
    isBundlerDown: carrier.isError,
    fees: carrier.data,
    isChecking: node.isFetching || carrier.isFetching,
    checkAgain: () => Promise.all([node.refetch(), carrier.refetch()]),
  } as const
}
