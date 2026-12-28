'use client'
import {
  assertSnap,
  listSnapKeys,
  openVault,
  type SnapKey,
  type Vault,
  VaultError,
  type WalletProvider,
} from '@pq-vault/signing'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, useCallback, useContext, useMemo, useSyncExternalStore } from 'react'
import { type Address, http, type PublicClient } from 'viem'
import { type BundlerClient, createBundlerClient } from 'viem/account-abstraction'
import { sepolia } from 'viem/chains'
import { type UseConnectReturnType, useConnect, useConnection, usePublicClient } from 'wagmi'
import type { DeploymentInfo } from './deployment.ts'

/** The first thing that is still missing. */
export type Stage = 'loading' | 'connect' | 'network' | 'snap' | 'key' | 'create' | 'ready'

export interface Session {
  stage: Stage
  connect: UseConnectReturnType
  deployment: DeploymentInfo
  client: PublicClient
  bundler: BundlerClient
  provider: WalletProvider | undefined
  owner: Address | undefined
  keys: readonly SnapKey[]
  /** The ML-DSA key in use. */
  selected: SnapKey | undefined
  selectKey: (publicKey: string) => void
  vault: Vault | undefined
  /** Why the Snap or the vault could not be read. */
  error: unknown
  /** Reads the Snap and the vault again. */
  refresh: () => Promise<void>
}

const SessionContext = createContext<Session | null>(null)

/** For everything inside SessionProvider. */
export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession needs a SessionProvider')
  return session
}

// The chosen key is remembered by its public half only.
const STORAGE_KEY = 'pq-vault:public-key'
const CHANGED = 'pq-vault:key-changed'
const subscribe = (onChange: () => void) => {
  for (const event of ['storage', CHANGED]) window.addEventListener(event, onChange)
  return () => {
    for (const event of ['storage', CHANGED]) window.removeEventListener(event, onChange)
  }
}
const readChosenKey = () => window.localStorage.getItem(STORAGE_KEY)

export function SessionProvider({ deployment, children }: { deployment: DeploymentInfo; children: ReactNode }) {
  const queryClient = useQueryClient()
  const client = usePublicClient({ chainId: sepolia.id }) as PublicClient
  const bundler = useMemo(
    () => createBundlerClient({ chain: sepolia, transport: http('/api/bundler'), pollingInterval: 3_000 }),
    [],
  )
  const { status, address: owner, chainId, connector } = useConnection()
  const connect = useConnect()
  const isConnected = status === 'connected'
  const isOnSepolia = isConnected && chainId === sepolia.id

  const provider = useQuery({
    queryKey: ['provider', connector?.uid],
    queryFn: async () => (await connector?.getProvider()) as WalletProvider,
    enabled: isConnected,
    staleTime: Number.POSITIVE_INFINITY,
  })

  const snap = useQuery({
    queryKey: ['snap', owner],
    queryFn: async () => {
      const wallet = provider.data as WalletProvider
      try {
        await assertSnap(wallet)
      } catch (error) {
        if (error instanceof VaultError && error.code === 'SNAP_MISSING') return { isInstalled: false, keys: [] }
        throw error
      }
      return { isInstalled: true, keys: await listSnapKeys(wallet) }
    },
    enabled: isOnSepolia && provider.isSuccess,
  })

  const chosen = useSyncExternalStore(subscribe, readChosenKey, () => null)
  const keys = snap.data?.keys ?? []
  const selected = keys.find(({ publicKey }) => publicKey === chosen) ?? keys.at(-1)
  const selectKey = useCallback((publicKey: string) => {
    window.localStorage.setItem(STORAGE_KEY, publicKey)
    window.dispatchEvent(new Event(CHANGED))
  }, [])

  const vault = useQuery({
    queryKey: ['vault', deployment.factory, owner, selected?.publicKey],
    queryFn: async () => {
      if (!owner || !selected) return null
      try {
        return await openVault(client, deployment, { owner, publicKey: selected.publicKey })
      } catch (error) {
        if (error instanceof VaultError && error.code === 'VAULT_NOT_FOUND') return null
        throw error
      }
    },
    enabled: isOnSepolia && selected !== undefined,
  })

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['snap'] })
    await queryClient.invalidateQueries({ queryKey: ['vault'] })
  }, [queryClient])

  let stage: Stage
  if (connect.isPending) stage = 'connect'
  else if (status === 'connecting' || status === 'reconnecting') stage = 'loading'
  else if (!isConnected) stage = 'connect'
  else if (!isOnSepolia) stage = 'network'
  else if (!snap.data) stage = 'loading'
  else if (!snap.data.isInstalled) stage = 'snap'
  else if (!selected) stage = 'key'
  else if (vault.data === undefined) stage = 'loading'
  else stage = vault.data ? 'ready' : 'create'

  const session: Session = {
    stage,
    connect,
    deployment,
    client,
    bundler,
    provider: provider.data,
    owner,
    keys,
    selected,
    selectKey,
    vault: vault.data ?? undefined,
    error: snap.error ?? vault.error ?? undefined,
    refresh,
  }
  return <SessionContext value={session}>{children}</SessionContext>
}
