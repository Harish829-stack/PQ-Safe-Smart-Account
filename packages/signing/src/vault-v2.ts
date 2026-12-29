import {
  type Address,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  type Hash,
  type Hex,
  isAddressEqual,
  keccak256,
  type PublicClient,
  size,
  toBytes,
} from 'viem'
import { factoryV2Abi, vaultV2Abi } from './abi.ts'
import { ALGORITHMS, type AlgorithmName, algorithmById } from './algorithms.ts'
import { CHAIN_ID, ENTRY_POINT } from './constants.ts'
import { findError, VaultError } from './errors.ts'
import { expandKey, type PqKey } from './keys.ts'
import { verifyPq } from './signature.ts'
import type { Vault } from './vault.ts'

/** Version 2 on Sepolia, from deployments/sepolia-v2.json. */
export interface DeploymentV2 {
  readonly factory: Address
  readonly verifiers: Readonly<Record<AlgorithmName, Address>>
}

/** A public key as the Snap returns it. */
export interface PublicPqKey {
  readonly algorithm: AlgorithmName
  readonly publicKey: Hex
}

/** Both factory functions take the same arguments. `pqKeyId` is always derived here from the raw key. */
const factoryArgs = (owner: Address, { algorithm, publicKey }: PublicPqKey) => {
  const { id, raw } = expandKey(publicKey, algorithm)
  return [owner, ALGORITHMS[algorithm].id, id, raw] as const
}

/** The address of the vault that starts with this key. It stays the same when the vault changes its key later. */
export const predictVaultV2 = (
  client: PublicClient,
  { factory }: DeploymentV2,
  owner: Address,
  firstKey: PublicPqKey,
): Promise<Address> =>
  client.readContract({
    address: factory,
    abi: factoryV2Abi,
    functionName: 'predictVault',
    args: factoryArgs(owner, firstKey),
  })

/** The transaction that creates the vault. Take its gas limit from the node, not from a fixed number. */
export const createVaultV2Transaction = (
  { factory }: DeploymentV2,
  owner: Address,
  firstKey: PublicPqKey,
): { to: Address; data: Hex } => ({
  to: factory,
  data: encodeFunctionData({ abi: factoryV2Abi, functionName: 'createVault', args: factoryArgs(owner, firstKey) }),
})

/**
 * Opens the vault that started with `firstKey`, and checks everything that protects a deposit. Block deposits until this
 * passes. `keys` are the keys that the Snap has: one of them has to be the vault's current key.
 *
 * Code at the predicted address was made by the factory, and it only ever takes a key that both keys before it approved.
 */
export async function openVaultV2(
  client: PublicClient,
  deployment: DeploymentV2,
  owner: Address,
  firstKey: PublicPqKey,
  keys: readonly PublicPqKey[],
): Promise<Vault> {
  const address = await predictVaultV2(client, deployment, owner, firstKey)
  if (!(await client.getCode({ address })))
    throw new VaultError('VAULT_NOT_FOUND', `There is no vault for this key yet. It would be at ${address}.`)

  const contract = { address, abi: vaultV2Abi } as const
  const [actualOwner, pqKeyId, id, verifier, entryPoint] = await Promise.all([
    client.readContract({ ...contract, functionName: 'ecdsaOwner' }),
    client.readContract({ ...contract, functionName: 'pqKeyId' }),
    client.readContract({ ...contract, functionName: 'algorithm' }),
    client.readContract({ ...contract, functionName: 'pqVerifier' }),
    client.readContract({ ...contract, functionName: 'entryPoint' }),
  ])
  const algorithm = algorithmById(id)
  if (
    !algorithm ||
    !isAddressEqual(actualOwner, owner) ||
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
  return { address, owner, key, version: 2 }
}

export interface OwnedVault {
  /** The key that decided the vault's address. */
  readonly firstKey: PublicPqKey
  readonly address: Address
}

/** The vaults that started with one of these keys. It needs no events, so it also finds old ones. */
export async function findVaultsV2(
  client: PublicClient,
  deployment: DeploymentV2,
  owner: Address,
  keys: readonly PublicPqKey[],
): Promise<OwnedVault[]> {
  const candidates = await Promise.all(
    keys.map(async (firstKey) => {
      const address = await predictVaultV2(client, deployment, owner, firstKey)
      return { firstKey, address, exists: Boolean(await client.getCode({ address })) }
    }),
  )
  return candidates.filter(({ exists }) => exists).map(({ firstKey, address }) => ({ firstKey, address }))
}

const CHANGE_TYPEHASH = keccak256(
  toBytes(
    'ChangeAlgorithm(uint256 chainId,address vault,uint256 changeNumber,bytes32 currentKeyId,uint8 newAlgorithm,bytes32 newKeyId)',
  ),
)

/** What the new key has to sign. Computed here and by the vault, and refused if the results differ. */
export async function getChangeHash(client: PublicClient, vault: Vault, newKey: PqKey): Promise<Hash> {
  if (newKey.id === vault.key.id) throw new VaultError('SAME_KEY', 'The vault already uses this key.')
  const contract = { address: vault.address, abi: vaultV2Abi } as const
  const { id } = ALGORITHMS[newKey.algorithm]
  const [changeCount, onChain] = await Promise.all([
    client.readContract({ ...contract, functionName: 'changeCount' }),
    client.readContract({ ...contract, functionName: 'changeHash', args: [id, newKey.id] }),
  ])
  const types = ['bytes32', 'uint256', 'address', 'uint256', 'bytes32', 'uint8', 'bytes32'].map((type) => ({ type }))
  const local = keccak256(
    encodeAbiParameters(types, [
      CHANGE_TYPEHASH,
      BigInt(CHAIN_ID),
      vault.address,
      changeCount,
      vault.key.id,
      id,
      newKey.id,
    ]),
  )
  if (local !== onChain)
    throw new VaultError('HASH_MISMATCH', 'The vault changed after this page read it. Load it again.')
  return local
}

/** The call that changes the vault's key. `signature` is the new key's, over {@link getChangeHash}. */
export function encodeChange(newKey: PqKey, changeHash: Hash, signature: Hex): Hex {
  if (!verifyPq(newKey.algorithm, changeHash, signature, newKey.raw))
    throw new VaultError('MLDSA_INVALID', 'The new key did not sign this change correctly.')
  return encodeFunctionData({
    abi: vaultV2Abi,
    functionName: 'changeAlgorithm',
    args: [ALGORITHMS[newKey.algorithm].id, newKey.raw, newKey.expanded, signature],
  })
}

/** The new key's algorithm, if these are the data of a change. */
export function decodeChange(callData: Hex): AlgorithmName | undefined {
  try {
    const { functionName, args } = decodeFunctionData({ abi: vaultV2Abi, data: callData })
    return functionName === 'changeAlgorithm' ? algorithmById(args[0]) : undefined
  } catch {
    return undefined
  }
}

/** Whether a contract says that it is a version 2 vault. Its creation still has to be checked. */
export async function hasAlgorithm(client: PublicClient, vault: Address): Promise<boolean> {
  try {
    await client.readContract({ address: vault, abi: vaultV2Abi, functionName: 'algorithm' })
    return true
  } catch (error) {
    if (findError(error, 'ContractFunctionRevertedError') || findError(error, 'ContractFunctionZeroDataError'))
      return false
    throw error
  }
}

/** The size of `userOp.signature` for an algorithm. */
export const operationSignatureBytes = (algorithm: AlgorithmName): number => {
  const { keyBytes, signatureBytes } = ALGORITHMS[algorithm]
  const zeros = (bytes: number): Hex => `0x${'00'.repeat(bytes)}`
  return size(
    encodeAbiParameters(
      [{ type: 'bytes' }, { type: 'bytes' }, { type: 'bytes' }],
      [zeros(65), zeros(signatureBytes), zeros(keyBytes)],
    ),
  )
}
