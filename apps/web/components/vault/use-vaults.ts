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
  type Vault,
  VaultError,
  type WalletProvider,
} from '@pq-vault/signing'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { sepolia } from 'viem/chains'
import { useConnection } from 'wagmi'
import { useSession } from '@/lib/session.tsx'

export const FLASK_ID = 'io.metamask.flask'

export interface Vaults {
  stage: 'loading' | 'connect' | 'flask' | 'network' | 'snap' | 'ready'
  deployment: DeploymentV2
  keys: readonly PqSignerKey[]
  vaults: readonly OwnedVault[]
  selected: OwnedVault | undefined
  select: (vault: OwnedVault) => void
  vault: Vault | undefined
  error: unknown
  refresh: () => Promise<void>
}

/** What version 2 needs from the wallet and the chain. The connection itself is shared with version 1. */
export function useVaults(): Vaults {
  const { client, provider, owner, deployment: recorded, connect } = useSession()
  const { status, chainId, connector } = useConnection()
  const queryClient = useQueryClient()
  const [chosen, setChosen] = useState<string>()
  const { factory, verifiers } = recorded.v2
  const deployment: DeploymentV2 = {
    factory,
    verifiers: {
      'ML-DSA-44': verifiers['ML-DSA-44'].address,
      'ML-DSA-65': verifiers['ML-DSA-65'].address,
      'SLH-DSA-SHA2-128s': verifiers['SLH-DSA-SHA2-128s'].address,
      'Falcon-512': verifiers['Falcon-512'].address,
    },
  }
  const isFlask = connector?.id === FLASK_ID
  const isUsable = status === 'connected' && isFlask && chainId === sepolia.id && Boolean(provider && owner)

  const wallet = useQuery({
    queryKey: ['v2', 'wallet', factory, owner],
    queryFn: async () => {
      try {
        await assertPqSigner(provider as WalletProvider)
      } catch (error) {
        if (error instanceof VaultError && error.code === 'SNAP_MISSING') return null
        throw error
      }
      const keys = await listPqSignerKeys(provider as WalletProvider)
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

  let stage: Vaults['stage'] = 'ready'
  if (connect.isPending || status === 'disconnected') stage = 'connect'
  else if (status !== 'connected') stage = 'loading'
  else if (!isFlask) stage = 'flask'
  else if (chainId !== sepolia.id) stage = 'network'
  else if (wallet.data === undefined) stage = 'loading'
  else if (wallet.data === null) stage = 'snap'

  return {
    stage,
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
  vaults: readonly OwnedVault[],
  current?: Vault,
): Promise<PqSignerKey> {
  const keys = await listPqSignerKeys(provider)
  const label = (n: number) => `${algorithm} ${n}`
  const isFree = (key: PqSignerKey) =>
    key.algorithm === algorithm &&
    !vaults.some(({ firstKey }) => firstKey.publicKey === key.publicKey) &&
    expandKey(key.publicKey, algorithm).id !== current?.key.id
  const newest = keys.at(-1)
  // Only the newest one. An older one can be a former key of a vault.
  if (newest && isFree(newest)) return newest
  let n = keys.length + 1
  while (keys.some((key) => key.label === label(n))) n++
  return createPqSignerKey(provider, algorithm, label(n))
}
