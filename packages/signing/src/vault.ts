import { type Address, encodeFunctionData, type Hex, isAddressEqual, type PublicClient } from 'viem'
import { entryPoint09Abi } from 'viem/account-abstraction'
import { factoryAbi, vaultAbi } from './abi.ts'
import { ENTRY_POINT } from './constants.ts'
import { VaultError } from './errors.ts'
import { expandKey, type PqKey } from './keys.ts'

/** Our contracts on Sepolia, from deployments/sepolia.json. */
export interface Deployment {
  readonly factory: Address
  readonly verifier: Address
}

export interface VaultKeys {
  readonly owner: Address
  /** The raw ML-DSA-65 key. */
  readonly publicKey: Hex
}

/** A vault that {@link openVault}, `openVaultV2` or `openVaultV3` has checked. */
export interface Vault {
  readonly address: Address
  readonly owner: Address
  /** The post-quantum key that it uses now. */
  readonly key: PqKey
  /** Version 1 has one fixed ML-DSA-65 key. Version 2 can change its algorithm and key, and version 3 its owner too. */
  readonly version: 1 | 2 | 3
  /** Only in version 3: how often a key or the owner changed. It is part of what the keys sign. */
  readonly keyVersion?: bigint
}

/** The arguments that both factory functions take. `pqKeyId` is always derived here from the raw key. */
const factoryArgs = ({ owner, publicKey }: VaultKeys) => {
  const { id, raw } = expandKey(publicKey)
  return [owner, id, raw] as const
}

/** The vault's address, whether or not it exists yet. Nobody should send funds to it before {@link openVault} passes. */
export const predictVault = (client: PublicClient, { factory }: Deployment, keys: VaultKeys): Promise<Address> =>
  client.readContract({
    address: factory,
    abi: factoryAbi,
    functionName: 'predictVault',
    args: factoryArgs(keys),
  })

/** The transaction that creates the vault. Take its gas limit from the node, not from a fixed number. */
export const createVaultTransaction = ({ factory }: Deployment, keys: VaultKeys): { to: Address; data: Hex } => ({
  to: factory,
  data: encodeFunctionData({ abi: factoryAbi, functionName: 'createVault', args: factoryArgs(keys) }),
})

/**
 * Finds the vault for these keys and checks everything that protects a deposit. Block deposits until this passes.
 *
 * The factory's address binds the owner, the raw key, `pqKeyId`, the verifier and the EntryPoint, and `pqKeyId` is
 * derived from the raw key here. So code at the predicted address is a vault that only these two keys can use.
 */
export async function openVault(client: PublicClient, deployment: Deployment, keys: VaultKeys): Promise<Vault> {
  const key = expandKey(keys.publicKey)
  const address = await predictVault(client, deployment, keys)
  if (!(await client.getCode({ address })))
    throw new VaultError('VAULT_NOT_FOUND', `There is no vault for these keys yet. It would be at ${address}.`)

  const contract = { address, abi: vaultAbi } as const
  const [owner, pqKeyId, verifier, entryPoint] = await Promise.all([
    client.readContract({ ...contract, functionName: 'ecdsaOwner' }),
    client.readContract({ ...contract, functionName: 'pqKeyId' }),
    client.readContract({ ...contract, functionName: 'pqVerifier' }),
    client.readContract({ ...contract, functionName: 'entryPoint' }),
  ])
  const matches =
    isAddressEqual(owner, keys.owner) &&
    pqKeyId === key.id &&
    isAddressEqual(verifier, deployment.verifier) &&
    isAddressEqual(entryPoint, ENTRY_POINT)
  if (!matches) throw new VaultError('VAULT_MISMATCH', `The vault at ${address} does not match. Do not deposit.`)
  return { address, owner, key, version: 1 }
}

export interface VaultFunds {
  /** ETH that the vault holds. */
  readonly balance: bigint
  /** ETH that the vault has in the EntryPoint, which pays for gas first. */
  readonly deposit: bigint
}

export async function getFunds(client: PublicClient, vault: Address): Promise<VaultFunds> {
  const [balance, deposit] = await Promise.all([
    client.getBalance({ address: vault }),
    client.readContract({ address: ENTRY_POINT, abi: entryPoint09Abi, functionName: 'balanceOf', args: [vault] }),
  ])
  return { balance, deposit }
}

export const getNonce = (client: PublicClient, vault: Address): Promise<bigint> =>
  client.readContract({ address: ENTRY_POINT, abi: entryPoint09Abi, functionName: 'getNonce', args: [vault, 0n] })
