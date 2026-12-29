import { type Hash, isAddressEqual, type PublicClient, parseEventLogs } from 'viem'
import { type BundlerClient, entryPoint09Abi } from 'viem/account-abstraction'
import { vaultAbi } from './abi.ts'
import { ENTRY_POINT } from './constants.ts'
import { findError, VaultError } from './errors.ts'
import { hashToSign } from './messages.ts'
import { hashOperation, type SignedOperation, toUserOperation } from './operation.ts'
import { bundlerError } from './reasons.ts'
import { assertSignature } from './signature.ts'
import { simulateOperation } from './simulate.ts'
import type { Vault } from './vault.ts'

/**
 * Checks the signed operation again, here and against the live contracts, and hands it to the bundler.
 *
 * After BUNDLER_UNREACHABLE the bundler may still have it. Submitting the same signed operation again is safe.
 */
export async function submitOperation({
  client,
  bundler,
  vault,
  signed,
}: {
  client: PublicClient
  bundler: BundlerClient
  vault: Vault
  signed: SignedOperation
}): Promise<Hash> {
  const { operation, hash, signature } = signed
  if (hashOperation(operation) !== hash)
    throw new VaultError('HASH_MISMATCH', 'The operation changed after it was signed. Sign it again.')
  await assertSignature(hashToSign(vault, operation), signature, {
    owner: vault.owner,
    publicKey: vault.key.raw,
    algorithm: vault.key.algorithm,
  })
  await simulateOperation(client, signed)

  let returned: Hash
  try {
    returned = await bundler.sendUserOperation({
      ...toUserOperation(operation, signature),
      entryPointAddress: ENTRY_POINT,
    } as unknown as Parameters<typeof bundler.sendUserOperation>[0])
  } catch (cause) {
    const error = bundlerError(cause)
    // Alto's answer to an operation that it already has, for example when its first answer got lost.
    if (error instanceof VaultError && /already known/i.test(error.message)) return hash
    throw error
  }
  if (returned !== hash) throw new VaultError('HASH_MISMATCH', 'The bundler returned another operation hash.')
  return hash
}

export interface OperationResult {
  readonly hash: Hash
  readonly transactionHash: Hash
  readonly blockNumber: bigint
  /** Gas that the whole transaction used. */
  readonly transactionGasUsed: bigint
  /** Gas that the vault was charged for. The bundler decides part of it, so it can be higher. */
  readonly chargedGas: bigint
  /** What the vault paid, in wei. */
  readonly chargedFee: bigint
}

/**
 * Waits until the operation is in a block, and checks the result in the transaction's own logs.
 *
 * After INCLUSION_TIMEOUT the operation can still be executed. Ask again for the same hash before signing a new one.
 */
export async function waitForOperation({
  client,
  bundler,
  vault,
  hash,
  timeout = 180_000,
}: {
  client: PublicClient
  bundler: BundlerClient
  vault: Vault
  hash: Hash
  timeout?: number
}): Promise<OperationResult> {
  let transactionHash: Hash
  try {
    const { receipt } = await bundler.waitForUserOperationReceipt({ hash, timeout })
    transactionHash = receipt.transactionHash
  } catch (error) {
    if (findError(error, 'WaitForUserOperationReceiptTimeoutError'))
      throw new VaultError('INCLUSION_TIMEOUT', 'The operation is not in a block yet. It can still be executed.', error)
    throw bundlerError(error)
  }

  // The bundler only says where to look.
  const receipt = await client.waitForTransactionReceipt({ hash: transactionHash })
  const [outcome] = parseEventLogs({
    abi: entryPoint09Abi,
    eventName: 'UserOperationEvent',
    logs: receipt.logs.filter((log) => isAddressEqual(log.address, ENTRY_POINT)),
    args: { userOpHash: hash },
  })
  const verified = parseEventLogs({
    abi: vaultAbi,
    eventName: 'HybridSignatureVerified',
    logs: receipt.logs.filter((log) => isAddressEqual(log.address, vault.address)),
    args: { userOpHash: hash },
  })
  if (!outcome?.args.success || verified.length !== 1)
    throw new VaultError('OPERATION_FAILED', `The operation did not succeed in transaction ${transactionHash}.`)
  return {
    hash,
    transactionHash,
    blockNumber: receipt.blockNumber,
    transactionGasUsed: receipt.gasUsed,
    chargedGas: outcome.args.actualGasUsed,
    chargedFee: outcome.args.actualGasCost,
  }
}
