'use client'
import {
  type DeploymentV3,
  findVaultsV3,
  openVaultV3,
  type Vault,
  VaultError,
  type VaultV3Reference,
  type WalletProvider,
} from '@pq-vault/signing'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { type Address, isAddress, isAddressEqual } from 'viem'
import { useConnection } from 'wagmi'
import type { DeploymentV2Info } from '@/lib/deployment.ts'
import { useSession } from '@/lib/session.tsx'
import { addressesOf, readPqKeys, type Stage, snapStage, useFlask } from '../vault/use-vaults.ts'

export interface V3 {
  stage: Stage
  deployment: DeploymentV3
  fromBlock: number
  /** Every account that MetaMask lets this page use. */
  accounts: readonly Address[]
  vaults: readonly VaultV3Reference[]
  selected: VaultV3Reference | undefined
  /** Remembers the vault in this browser, and shows it. */
  select: (vault: Address) => void
  vault: Vault | undefined
  error: unknown
  refresh: () => Promise<void>
}

// A vault's address comes from its first owner and key. After a change of the owner, nothing else leads back to it.
const STORAGE_KEY = 'pq-vault:v3-vaults'
function readRemembered(): Address[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter((item): item is Address => isAddress(item)) : []
  } catch {
    return [] // no storage, or something else in it
  }
}
function remember(vault: Address) {
  const others = readRemembered().filter((address) => !isAddressEqual(address, vault))
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...others, vault].slice(-50)))
  } catch {
    // The vault can still be opened by its address.
  }
}

/** What version 3 needs from the wallet and the chain. The connection itself is shared with the other versions. */
export function useV3(recorded: DeploymentV2Info): V3 {
  const { client, provider, owner } = useSession()
  const { addresses: accounts = [] } = useConnection()
  const queryClient = useQueryClient()
  const [chosen, setChosen] = useState<Address>()
  const { isUsable, stage } = useFlask()
  const deployment = addressesOf(recorded)

  const wallet = useQuery({
    queryKey: ['v3', 'wallet', deployment.factory, owner, accounts.join()],
    queryFn: async () => {
      const keys = await readPqKeys(provider as WalletProvider)
      if (!keys) return null
      if (!owner) throw new Error('no account')
      const found = await findVaultsV3(client, deployment, owner, keys, readRemembered())
      // This browser can remember the vaults of other wallets too.
      const isMine = (vault: VaultV3Reference) =>
        vault.firstKey !== undefined || accounts.some((account) => isAddressEqual(account, vault.owner))
      return { keys, vaults: found.filter(isMine) }
    },
    enabled: isUsable,
    // One more account must not close the form that asked for it. Another first account is another user.
    placeholderData: (previous, query) => (query?.queryKey[3] === owner ? previous : undefined),
  })
  const keys = wallet.data?.keys ?? []
  const vaults = wallet.data?.vaults ?? []
  const selected = vaults.find(({ address }) => address === chosen) ?? vaults.at(-1)
  const vault = useQuery({
    // The keys and the owner can change, so the vault is read again with them.
    queryKey: ['v3', 'vault', selected?.address, selected?.owner, keys.length],
    queryFn: () => {
      if (!selected) throw new VaultError('VAULT_NOT_FOUND', 'No vault is selected.')
      return openVaultV3(client, deployment, selected.address, keys)
    },
    enabled: isUsable && selected !== undefined,
    // After a change of its keys, the same vault stays on the page while it is read again. A form keeps what is in it.
    placeholderData: (previous, query) => (query?.queryKey[2] === selected?.address ? previous : undefined),
  })

  return {
    stage: stage ?? snapStage(wallet.data),
    deployment,
    fromBlock: recorded.fromBlock,
    accounts,
    vaults,
    selected,
    select: (address) => {
      remember(address)
      setChosen(address)
    },
    vault: vault.data,
    error: wallet.error ?? vault.error ?? undefined,
    refresh: () => queryClient.invalidateQueries({ queryKey: ['v3'] }),
  }
}
