'use client'
import {
  type AlgorithmName,
  assertPqSigner,
  createPqSignerKey,
  type DeploymentV2,
  expandKey,
  findVaultsV2,
  listPqSignerKeys,
  type OwnedVault,
  openVaultV2,
  type PqSignerKey,
  type PublicPqKey,
  type Vault,
  VaultError,
  type WalletProvider,
} from '@pq-vault/signing'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { sepolia } from 'viem/chains'
import { useConnection, useConnectors } from 'wagmi'
import type { DeploymentV2Info } from '@/lib/deployment.ts'
import { useIsHydrated, useSession } from '@/lib/session.tsx'

export const FLASK_ID = 'io.metamask.flask'

/** MetaMask Flask, if it is in this browser. */
export function useFlaskConnector() {
  const flask = useConnectors().find(({ id }) => id === FLASK_ID)
  return useIsHydrated() ? flask : undefined
}

/** The first thing that is still missing. */
export type Stage = 'loading' | 'connect' | 'flask' | 'network' | 'snap' | 'ready'

/** Whether MetaMask Flask is connected on Sepolia. If not, `stage` says what is missing. */
export function useFlask(): { isUsable: boolean; stage?: Stage } {
  const { provider, owner, connect, isSettled } = useSession()
  const { status, chainId, connector } = useConnection()
  if (!isSettled && !connect.isPending) return { isUsable: false, stage: 'loading' }
  if (connect.isPending || status === 'disconnected') return { isUsable: false, stage: 'connect' }
  if (status !== 'connected') return { isUsable: false, stage: 'loading' }
  if (connector?.id !== FLASK_ID) return { isUsable: false, stage: 'flask' }
  if (chainId !== sepolia.id) return { isUsable: false, stage: 'network' }
  return { isUsable: Boolean(provider && owner) }
}

/** `null` means that PQ Signer is missing, and `undefined` that it was not read yet. */
export const snapStage = (wallet: unknown): Stage =>
  wallet === undefined ? 'loading' : wallet === null ? 'snap' : 'ready'

/** The keys in PQ Signer, or null if it is not installed in the right version. */
export async function readPqKeys(provider: WalletProvider): Promise<PqSignerKey[] | null> {
  try {
    await assertPqSigner(provider)
  } catch (error) {
    if (error instanceof VaultError && error.code === 'SNAP_MISSING') return null
    throw error
  }
  return listPqSignerKeys(provider)
}

export interface Vaults {
  stage: Stage
  deployment: DeploymentV2
  keys: readonly PqSignerKey[]
  vaults: readonly OwnedVault[]
  selected: OwnedVault | undefined
  select: (vault: OwnedVault) => void
  vault: Vault | undefined
  error: unknown
  refresh: () => Promise<void>
}

export const addressesOf = ({ factory, verifiers }: DeploymentV2Info): DeploymentV2 => ({
  factory,
  verifiers: {
    'ML-DSA-44': verifiers['ML-DSA-44'].address,
    'ML-DSA-65': verifiers['ML-DSA-65'].address,
    'SLH-DSA-SHA2-128s': verifiers['SLH-DSA-SHA2-128s'].address,
    'Falcon-512': verifiers['Falcon-512'].address,
  },
})

/** What version 2 needs from the wallet and the chain. The connection itself is shared with version 1. */
export function useVaults(): Vaults {
  const { client, provider, owner, deployment: recorded } = useSession()
  const queryClient = useQueryClient()
  const [chosen, setChosen] = useState<string>()
  const deployment = addressesOf(recorded.v2)
  const { factory } = deployment
  const { isUsable, stage: walletStage } = useFlask()

  const wallet = useQuery({
    queryKey: ['v2', 'wallet', factory, owner],
    queryFn: async () => {
      const keys = await readPqKeys(provider as WalletProvider)
      if (!keys) return null
      if (!owner) throw new Error('no account')
      return { keys, vaults: await findVaultsV2(client, deployment, owner, keys) }
    },
    enabled: isUsable,
  })
  const keys = wallet.data?.keys ?? []
  const vaults = wallet.data?.vaults ?? []
  const selected = vaults.find(({ address }) => address === chosen) ?? vaults.at(-1)
  const vault = useQuery({
    // A new key can be the vault's new one, so the vault is read again when the Snap has another.
    queryKey: ['v2', 'vault', owner, selected?.address, keys.length],
    queryFn: () => {
      if (!owner || !selected) throw new Error('no vault')
      return openVaultV2(client, deployment, owner, selected.firstKey, keys)
    },
    enabled: isUsable && selected !== undefined,
  })

  return {
    stage: walletStage ?? snapStage(wallet.data),
    deployment,
    keys,
    vaults,
    selected,
    select: ({ address }) => setChosen(address),
    vault: vault.data,
    error: wallet.error ?? vault.error ?? undefined,
    refresh: () => queryClient.invalidateQueries({ queryKey: ['v2'] }),
  }
}

/**
 * A key of this algorithm that no vault uses yet, or a new one. So a second try after a refusal doesn't leave another
 * key behind.
 */
export async function unusedKey(
  provider: WalletProvider,
  algorithm: AlgorithmName,
  vaults: readonly { readonly firstKey?: PublicPqKey }[],
  current?: Vault,
): Promise<PqSignerKey> {
  const keys = await listPqSignerKeys(provider)
  const label = (n: number) => `${algorithm} ${n}`
  const isFree = (key: PqSignerKey) =>
    key.algorithm === algorithm &&
    !vaults.some(({ firstKey }) => firstKey?.publicKey === key.publicKey) &&
    expandKey(key.publicKey, algorithm).id !== current?.key.id
  const newest = keys.at(-1)
  // Only the newest one. An older one can be a former key of a vault.
  if (newest && isFree(newest)) return newest
  let n = keys.length + 1
  while (keys.some((key) => key.label === label(n))) n++
  return createPqSignerKey(provider, algorithm, label(n))
}
