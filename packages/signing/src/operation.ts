import {
  type Address,
  concat,
  decodeFunctionData,
  encodeFunctionData,
  type Hash,
  type Hex,
  hashTypedData,
  hexToNumber,
  type PublicClient,
  size,
  slice,
} from 'viem'
import {
  entryPoint09Abi,
  getUserOperationTypedData,
  type PackedUserOperation,
  toPackedUserOperation,
  type UserOperation,
} from 'viem/account-abstraction'
import { vaultAbi } from './abi.ts'
import { CHAIN_ID, ENTRY_POINT } from './constants.ts'
import { VaultError } from './errors.ts'

export interface Call {
  readonly to: Address
  readonly value?: bigint
  readonly data?: Hex
}

/**
 * Everything that both signatures cover. Vaults are created with their own transaction and pay for themselves, so
 * `initCode` and `paymasterAndData` are always empty.
 */
export interface Operation {
  readonly sender: Address
  readonly nonce: bigint
  readonly callData: Hex
  readonly callGasLimit: bigint
  readonly verificationGasLimit: bigint
  readonly preVerificationGas: bigint
  readonly maxFeePerGas: bigint
  readonly maxPriorityFeePerGas: bigint
}

/** An operation with both signatures. Changing any field of `operation` makes them worthless. */
export interface SignedOperation {
  readonly operation: Operation
  readonly hash: Hash
  /** abi.encode(ecdsaSignature, mldsaSignature, expandedPqKey) */
  readonly signature: Hex
}

/** One call becomes `execute`. Several become `executeBatch`, which succeeds or fails as a whole. */
export function encodeCalls(calls: readonly [Call, ...Call[]]): Hex {
  const [first] = calls
  if (calls.length === 1)
    return encodeFunctionData({
      abi: vaultAbi,
      functionName: 'execute',
      args: [first.to, first.value ?? 0n, first.data ?? '0x'],
    })
  return encodeFunctionData({
    abi: vaultAbi,
    functionName: 'executeBatch',
    args: [calls.map(({ to, value = 0n, data = '0x' }) => ({ target: to, value, data }))],
  })
}

/** The reverse of {@link encodeCalls}. Returns undefined for anything else. */
export function decodeCalls(callData: Hex): Required<Call>[] | undefined {
  try {
    const { functionName, args } = decodeFunctionData({ abi: vaultAbi, data: callData })
    if (functionName === 'execute') return [{ to: args[0], value: args[1], data: args[2] }]
    if (functionName === 'executeBatch') return args[0].map(({ target, value, data }) => ({ to: target, value, data }))
  } catch {
    // Not a call to a vault.
  }
}

export const toUserOperation = (operation: Operation, signature: Hex = '0x'): UserOperation<'0.9'> => ({
  ...operation,
  signature,
})

export const packOperation = (operation: Operation, signature: Hex = '0x'): PackedUserOperation =>
  toPackedUserOperation(toUserOperation(operation, signature))

/** What MetaMask shows and signs. Since EntryPoint v0.8, its EIP-712 digest is the `userOpHash`. */
export const operationTypedData = (operation: Operation) =>
  getUserOperationTypedData({
    chainId: CHAIN_ID,
    entryPointAddress: ENTRY_POINT,
    userOperation: toUserOperation(operation),
  })

export const hashOperation = (operation: Operation): Hash => hashTypedData(operationTypedData(operation))

/**
 * The same hash for an operation as it stands in a transaction, which another app can have made. The EntryPoint leaves a
 * paymaster's own signature out of the hash. This signature stands before its 2-byte length and this mark.
 */
const PAYMASTER_SIGNATURE_MARK = '0x22e325a297439656'
export function hashPackedOperation({ signature: _, ...packed }: PackedUserOperation): Hash {
  let { paymasterAndData } = packed
  if (size(paymasterAndData) > 10 && slice(paymasterAndData, -8) === PAYMASTER_SIGNATURE_MARK) {
    const signatureSize = hexToNumber(slice(paymasterAndData, -10, -8))
    if (signatureSize > 0)
      paymasterAndData = concat([slice(paymasterAndData, 0, -10 - signatureSize), PAYMASTER_SIGNATURE_MARK])
  }
  return hashTypedData({
    domain: { name: 'ERC4337', version: '1', chainId: CHAIN_ID, verifyingContract: ENTRY_POINT },
    primaryType: 'PackedUserOperation',
    types: {
      PackedUserOperation: [
        { name: 'sender', type: 'address' },
        { name: 'nonce', type: 'uint256' },
        { name: 'initCode', type: 'bytes' },
        { name: 'callData', type: 'bytes' },
        { name: 'accountGasLimits', type: 'bytes32' },
        { name: 'preVerificationGas', type: 'uint256' },
        { name: 'gasFees', type: 'bytes32' },
        { name: 'paymasterAndData', type: 'bytes' },
      ],
    },
    message: { ...packed, paymasterAndData },
  })
}

/** Hashes the operation here and in the EntryPoint, and refuses to go on if the results differ. */
export async function checkHash(client: PublicClient, operation: Operation): Promise<Hash> {
  const local = hashOperation(operation)
  const onChain = await client.readContract({
    address: ENTRY_POINT,
    abi: entryPoint09Abi,
    functionName: 'getUserOpHash',
    args: [packOperation(operation)],
  })
  if (local !== onChain)
    throw new VaultError('HASH_MISMATCH', `The operation hash is ${local} here but ${onChain} in the EntryPoint.`)
  return local
}
