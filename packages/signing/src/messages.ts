import {
  type Address,
  decodeFunctionData,
  formatEther,
  type Hash,
  type Hex,
  hashTypedData,
  hexToBigInt,
  type PublicClient,
  sha256,
  size,
  slice,
  type TypedDataDefinition,
} from 'viem'
import type { PackedUserOperation } from 'viem/account-abstraction'
import { vaultAbi, vaultV3Abi } from './abi.ts'
import { type AlgorithmName, algorithmById } from './algorithms.ts'
import { CHAIN_ID } from './constants.ts'
import { VaultError } from './errors.ts'
import type { PqKey } from './keys.ts'
import { checkHash, hashOperation, type Operation, operationTypedData, packOperation } from './operation.ts'
import type { Vault } from './vault.ts'

// What the keys of a version 3 vault sign. The vault builds the same messages from the call that it is about to run, in
// contracts/src/v3/VaultMessages.sol. So a wallet can show them, and they can't say anything else than what happens.

const OPERATION = [
  { name: 'maxFee', type: 'string' },
  { name: 'keyVersion', type: 'uint256' },
  { name: 'userOpHash', type: 'bytes32' },
] as const
const CALL = [
  { name: 'to', type: 'address' },
  { name: 'amount', type: 'string' },
  { name: 'data', type: 'bytes' },
] as const

const TYPES = {
  Payment: { Payment: [{ name: 'amount', type: 'string' }, { name: 'to', type: 'address' }, ...OPERATION] },
  ContractCall: { ContractCall: [...CALL, ...OPERATION] },
  Batch: { Batch: [{ name: 'calls', type: 'Call[]' }, ...OPERATION], Call: CALL },
  ChangeAlgorithm: {
    ChangeAlgorithm: [{ name: 'newAlgorithm', type: 'string' }, { name: 'newKeyId', type: 'bytes16' }, ...OPERATION],
  },
  ChangeOwner: { ChangeOwner: [{ name: 'newOwner', type: 'address' }, ...OPERATION] },
  BecomeVaultKey: {
    BecomeVaultKey: [
      { name: 'algorithm', type: 'string' },
      { name: 'keyId', type: 'bytes16' },
      { name: 'keyVersion', type: 'uint256' },
    ],
  },
  BecomeVaultOwner: {
    BecomeVaultOwner: [
      { name: 'owner', type: 'address' },
      { name: 'keyVersion', type: 'uint256' },
    ],
  },
} as const

/** EIP-712 typed data without big integers, so that it can go to a wallet as JSON. */
export interface SignableMessage {
  readonly domain: {
    readonly name: string
    readonly version: string
    readonly chainId: number
    readonly verifyingContract: Address
  }
  readonly types: Readonly<Record<string, readonly { readonly name: string; readonly type: string }[]>>
  readonly primaryType: string
  readonly message: Readonly<Record<string, unknown>>
}

export const hashMessage712 = (message: SignableMessage): Hash =>
  hashTypedData(message as unknown as TypedDataDefinition)

/** Which vault signs, and after how many changes of its keys. */
export type SigningVault = Pick<Vault, 'address' | 'keyVersion'>

const vaultMessage = <T extends keyof typeof TYPES>(
  { address, keyVersion }: SigningVault,
  primaryType: T,
  { userOpHash, ...message }: Record<string, unknown>,
): SignableMessage => {
  if (keyVersion === undefined) throw new Error('only version 3 vaults have these messages')
  return {
    domain: { name: 'PQ Vault', version: '3', chainId: CHAIN_ID, verifyingContract: address },
    types: TYPES[primaryType],
    primaryType,
    message: { ...message, keyVersion: keyVersion.toString(), ...(userOpHash !== undefined && { userOpHash }) },
  }
}

const etherText = (wei: bigint) => `${formatEther(wei)} ETH`

/** The most that the vault can pay for an operation, rounded up to six decimals. */
function maxFeeText({ accountGasLimits, preVerificationGas, gasFees, paymasterAndData }: PackedUserOperation): string {
  if (size(paymasterAndData) > 0) return '0 ETH, a paymaster pays'
  const part = (packed: Hex, start: number) => hexToBigInt(slice(packed, start, start + 16))
  const unit = 10n ** 12n
  const fee = (part(accountGasLimits, 0) + part(accountGasLimits, 16) + preVerificationGas) * part(gasFees, 16)
  return etherText(((fee + unit - 1n) / unit) * unit)
}

/** The ID that PQ Signer shows for a key. */
export const pqKeyLabelId = (publicKey: Hex): Hex => slice(sha256(publicKey), 0, 16)

/** What both keys of a version 3 vault sign for an operation. */
export function operationMessage(
  vault: SigningVault,
  packed: Omit<PackedUserOperation, 'signature'> & { signature?: Hex },
  userOpHash: Hash,
): SignableMessage {
  const common = { maxFee: maxFeeText(packed as PackedUserOperation), userOpHash }
  const { functionName, args } = decodeCall(packed.callData)
  switch (functionName) {
    case 'execute': {
      const [to, value, data] = args
      const amount = etherText(value)
      return data === '0x'
        ? vaultMessage(vault, 'Payment', { amount, to, ...common })
        : vaultMessage(vault, 'ContractCall', { to, amount, data, ...common })
    }
    case 'executeBatch': {
      const calls = args[0].map(({ target, value, data }) => ({ to: target, amount: etherText(value), data }))
      return vaultMessage(vault, 'Batch', { calls, ...common })
    }
    case 'changeAlgorithm': {
      const [algorithm, publicKey] = args
      const newAlgorithm = algorithmById(algorithm)
      if (!newAlgorithm) throw noMessage()
      return vaultMessage(vault, 'ChangeAlgorithm', { newAlgorithm, newKeyId: pqKeyLabelId(publicKey), ...common })
    }
    case 'changeOwner':
      return vaultMessage(vault, 'ChangeOwner', { newOwner: args[0], ...common })
  }
}

const noMessage = (cause?: unknown) =>
  new VaultError('SIMULATION_FAILED', 'The vault has no message for this call, so nobody can approve it.', cause)

const callAbi = [
  ...vaultAbi.filter((item) => item.type === 'function' && (item.name === 'execute' || item.name === 'executeBatch')),
  ...vaultV3Abi.filter(
    (item) => item.type === 'function' && (item.name === 'changeAlgorithm' || item.name === 'changeOwner'),
  ),
] as const

function decodeCall(callData: Hex) {
  try {
    return decodeFunctionData({ abi: callAbi, data: callData })
  } catch (cause) {
    throw noMessage(cause)
  }
}

export type VaultChange = { readonly algorithm: AlgorithmName } | { readonly newOwner: Address }

/** The change that these data make to a version 3 vault, if it is one. */
export function decodeVaultChange(callData: Hex): VaultChange | undefined {
  try {
    const { functionName, args } = decodeCall(callData)
    if (functionName === 'changeOwner') return { newOwner: args[0] }
    const algorithm = functionName === 'changeAlgorithm' ? algorithmById(args[0]) : undefined
    return algorithm && { algorithm }
  } catch {
    return undefined
  }
}

/** What a new post-quantum key signs before the vault takes it. */
export const newKeyMessage = (vault: SigningVault, { algorithm, raw }: Pick<PqKey, 'algorithm' | 'raw'>) =>
  vaultMessage(vault, 'BecomeVaultKey', { algorithm, keyId: pqKeyLabelId(raw) })

/** What a new ECDSA owner signs before the vault takes it. */
export const newOwnerMessage = (vault: SigningVault, owner: Address) =>
  vaultMessage(vault, 'BecomeVaultOwner', { owner })

/**
 * What both keys sign for an operation. In versions 1 and 2 that is the operation itself, whose hash is the `userOpHash`.
 * MetaMask can show it, but only as raw fields.
 */
export const messageToSign = (vault: Vault, operation: Operation): SignableMessage =>
  vault.version === 3
    ? operationMessage(vault, packOperation(operation), hashOperation(operation))
    : (operationTypedData(operation) as unknown as SignableMessage)

export const hashToSign = (vault: Vault, operation: Operation): Hash => hashMessage712(messageToSign(vault, operation))

/** Returns the `userOpHash`, after comparing every hash that the keys will sign with the contracts' own. */
export async function checkHashes(client: PublicClient, vault: Vault, operation: Operation): Promise<Hash> {
  const userOpHash = await checkHash(client, operation)
  if (vault.version !== 3) return userOpHash
  const onChain = await client.readContract({
    address: vault.address,
    abi: vaultV3Abi,
    functionName: 'operationHash',
    args: [packOperation(operation), userOpHash],
  })
  if (hashToSign(vault, operation) !== onChain) throw changed()
  return userOpHash
}

const changed = () => new VaultError('HASH_MISMATCH', 'The vault changed after this page read it. Load it again.')

/** Refuses a message for a new key or owner that the vault would not accept. */
export async function checkChangeMessage(
  client: PublicClient,
  vault: Vault,
  message: SignableMessage,
  expected:
    | { readonly functionName: 'newKeyHash'; readonly args: readonly [number, Hex] }
    | { readonly functionName: 'newOwnerHash'; readonly args: readonly [Address] },
): Promise<void> {
  const contract = { address: vault.address, abi: vaultV3Abi } as const
  const onChain =
    expected.functionName === 'newKeyHash'
      ? await client.readContract({ ...contract, functionName: 'newKeyHash', args: expected.args })
      : await client.readContract({ ...contract, functionName: 'newOwnerHash', args: expected.args })
  if (hashMessage712(message) !== onChain) throw changed()
}
