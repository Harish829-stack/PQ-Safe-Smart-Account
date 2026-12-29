import { type Address, encodeFunctionData, type Hex, isAddressEqual, type PublicClient } from 'viem'
import { factoryV3Abi, vaultV3Abi } from './abi.ts'
import { ALGORITHMS, algorithmById } from './algorithms.ts'
import { ENTRY_POINT } from './constants.ts'
import { findError, VaultError } from './errors.ts'
import { expandKey, type PqKey } from './keys.ts'
import { checkChangeMessage, hashMessage712, newKeyMessage, newOwnerMessage, type SignableMessage } from './messages.ts'
import { verifyEcdsa, verifyPq } from './signature.ts'
import type { Vault } from './vault.ts'
import type { DeploymentV2, PublicPqKey } from './vault-v2.ts'

/** Version 3 on Sepolia, from deployments/sepolia-v3.json. It uses the verifiers of version 2. */
export type DeploymentV3 = DeploymentV2

/** The contracts derive everything else from the raw key. Deriving it here as well refuses a bad key before it costs gas. */
const factoryArgs = (owner: Address, { algorithm, publicKey }: PublicPqKey) =>
  [owner, ALGORITHMS[algorithm].id, expandKey(publicKey, algorithm).raw] as const

/** The address of the vault that starts with this owner and key. It stays the same when either of them changes later. */
export const predictVaultV3 = (
  client: PublicClient,
  { factory }: DeploymentV3,
  owner: Address,
  firstKey: PublicPqKey,
): Promise<Address> =>
  client.readContract({
    address: factory,
    abi: factoryV3Abi,
    functionName: 'predictVault',
    args: factoryArgs(owner, firstKey),
  })

/** The transaction that creates the vault. Take its gas limit from the node, not from a fixed number. */
export const createVaultV3Transaction = (
  { factory }: DeploymentV3,
  owner: Address,
  firstKey: PublicPqKey,
): { to: Address; data: Hex } => ({
  to: factory,
  data: encodeFunctionData({ abi: factoryV3Abi, functionName: 'createVault', args: factoryArgs(owner, firstKey) }),
})

export interface VaultV3Reference {
  readonly address: Address
  /** Its ECDSA owner now. */
  readonly owner: Address
  /** The key that it started with, if it was found by that key. */
  readonly firstKey?: PublicPqKey
}

/**
 * The vaults that started with this owner and one of these keys, and those of `known` that the factory made.
 *
 * After a change of the owner, a vault can't be found by its keys any more. So remember its address, and pass it here.
 */
export async function findVaultsV3(
  client: PublicClient,
  deployment: DeploymentV3,
  owner: Address,
  keys: readonly PublicPqKey[],
  known: readonly Address[] = [],
): Promise<VaultV3Reference[]> {
  const predicted = await Promise.all(keys.map((key) => predictVaultV3(client, deployment, owner, key)))
  const candidates = [
    ...predicted.map((address, index) => ({ address, firstKey: keys[index] })),
    ...known.map((address) => ({ address })),
  ]
  const unique = candidates.filter(
    ({ address }, index) => candidates.findIndex((other) => isAddressEqual(other.address, address)) === index,
  )
  const found = await Promise.all(
    unique.map(async (candidate) => {
      const { address } = candidate
      if (!(await isVaultV3(client, deployment, address))) return undefined
      return {
        ...candidate,
        owner: await client.readContract({ address, abi: vaultV3Abi, functionName: 'ecdsaOwner' }),
      }
    }),
  )
  return found.filter((vault) => vault !== undefined) as VaultV3Reference[]
}

/** Whether our factory made this account. */
export const isVaultV3 = (client: PublicClient, { factory }: DeploymentV3, address: Address): Promise<boolean> =>
  client.readContract({ address: factory, abi: factoryV3Abi, functionName: 'isVault', args: [address] })

/**
 * Opens a vault by its address, and checks everything that protects a deposit. Block deposits until this passes. `keys`
 * are the keys that the Snap has: one of them has to be the vault's current key.
 *
 * The factory made the vault, so it runs the known code and has only ever taken keys that the keys before it approved.
 */
export async function openVaultV3(
  client: PublicClient,
  deployment: DeploymentV3,
  address: Address,
  keys: readonly PublicPqKey[],
): Promise<Vault> {
  if (!(await isVaultV3(client, deployment, address)))
    throw new VaultError('VAULT_NOT_FOUND', `${address} is not a version 3 vault.`)
  const contract = { address, abi: vaultV3Abi } as const
  const [owner, pqKeyId, id, verifier, keyVersion, entryPoint] = await Promise.all([
    client.readContract({ ...contract, functionName: 'ecdsaOwner' }),
    client.readContract({ ...contract, functionName: 'pqKeyId' }),
    client.readContract({ ...contract, functionName: 'algorithm' }),
    client.readContract({ ...contract, functionName: 'pqVerifier' }),
    client.readContract({ ...contract, functionName: 'keyVersion' }),
    client.readContract({ ...contract, functionName: 'entryPoint' }),
  ])
  const algorithm = algorithmById(id)
  if (
    !algorithm ||
    !isAddressEqual(verifier, deployment.verifiers[algorithm]) ||
    !isAddressEqual(entryPoint, ENTRY_POINT)
  )
    throw new VaultError('VAULT_MISMATCH', `The vault at ${address} does not match. Do not deposit.`)
  const key = keys
    .filter((candidate) => candidate.algorithm === algorithm)
    .map(({ publicKey }) => expandKey(publicKey, algorithm))
    .find((candidate) => candidate.id === pqKeyId)
  if (!key)
    throw new VaultError(
      'SNAP_KEY_MISSING',
      `PQ Signer does not have the ${algorithm} key that the vault at ${address} uses now. Create your keys again in the same order, in the same Flask wallet.`,
    )
  return { address, owner, key, version: 3, keyVersion }
}

/** What the new key has to sign, after comparing it with the vault's own hash. */
export async function getNewKeyMessage(client: PublicClient, vault: Vault, newKey: PqKey): Promise<SignableMessage> {
  if (newKey.id === vault.key.id) throw new VaultError('SAME_KEY', 'The vault already uses this key.')
  const message = newKeyMessage(vault, newKey)
  const args = [ALGORITHMS[newKey.algorithm].id, newKey.raw] as const
  await checkChangeMessage(client, vault, message, { functionName: 'newKeyHash', args })
  return message
}

/** The call that changes the vault's post-quantum key. `signature` is the new key's, over {@link getNewKeyMessage}. */
export function encodeKeyChange(vault: Vault, newKey: PqKey, signature: Hex): Hex {
  if (!verifyPq(newKey.algorithm, hashMessage712(newKeyMessage(vault, newKey)), signature, newKey.raw))
    throw new VaultError('MLDSA_INVALID', 'The new key did not sign this change correctly.')
  return encodeFunctionData({
    abi: vaultV3Abi,
    functionName: 'changeAlgorithm',
    args: [ALGORITHMS[newKey.algorithm].id, newKey.raw, signature],
  })
}

/** What the new owner has to sign, after comparing it with the vault's own hash. */
export async function getNewOwnerMessage(client: PublicClient, vault: Vault, owner: Address): Promise<SignableMessage> {
  if (isAddressEqual(owner, vault.owner)) throw new VaultError('SAME_KEY', 'This account is already the owner.')
  const message = newOwnerMessage(vault, owner)
  await checkChangeMessage(client, vault, message, { functionName: 'newOwnerHash', args: [owner] })
  return message
}

/** The call that changes the vault's ECDSA owner. `signature` is the new owner's, over {@link getNewOwnerMessage}. */
export async function encodeOwnerChange(vault: Vault, owner: Address, signature: Hex): Promise<Hex> {
  if (!(await verifyEcdsa(hashMessage712(newOwnerMessage(vault, owner)), signature, owner)))
    throw new VaultError('ECDSA_INVALID', 'The new owner did not sign this change correctly.')
  return encodeFunctionData({ abi: vaultV3Abi, functionName: 'changeOwner', args: [owner, signature] })
}

/** Which version an account says it is. Any contract can say that, so its creation still has to be checked. */
export async function readVaultVersion(client: PublicClient, address: Address): Promise<1 | 2 | 3> {
  const has = async (functionName: 'keyVersion' | 'algorithm') => {
    try {
      await client.readContract({ address, abi: vaultV3Abi, functionName })
      return true
    } catch (error) {
      if (findError(error, 'ContractFunctionRevertedError') || findError(error, 'ContractFunctionZeroDataError'))
        return false
      throw error
    }
  }
  const [isV3, isV2] = await Promise.all([has('keyVersion'), has('algorithm')])
  return isV3 ? 3 : isV2 ? 2 : 1
}
