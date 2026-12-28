import { type Address, BaseError, ContractFunctionRevertedError, type Hex, type PublicClient } from 'viem'
import { entryPoint09Abi } from 'viem/account-abstraction'
import { ENTRY_POINT } from './constants.ts'
import { VaultError } from './errors.ts'
import { packOperation, type SignedOperation } from './operation.ts'
import { reasonError } from './reasons.ts'

/**
 * EntryPoint v0.9 takes `handleOps` only from an account without code. A MetaMask account can have code (EIP-7702), so
 * the simulation never uses the user's account.
 */
const SIMULATION_SENDER = '0x000000000000000000000000000000000000dEaD'

/** Runs the signed operation against the live contracts without sending it. */
export async function simulateOperation(
  client: PublicClient,
  { operation, signature }: SignedOperation,
): Promise<void> {
  try {
    await client.simulateContract({
      address: ENTRY_POINT,
      abi: entryPoint09Abi,
      functionName: 'handleOps',
      args: [[packOperation(operation, signature)], SIMULATION_SENDER],
      account: SIMULATION_SENDER,
    })
  } catch (error) {
    const revert =
      error instanceof BaseError ? error.walk((e) => e instanceof ContractFunctionRevertedError) : undefined
    const data = revert instanceof ContractFunctionRevertedError ? revert.data : undefined
    if (!data) throw error // the node failed, not the operation
    const reason = `${data.errorName}: ${(data.args ?? []).map(String).join(', ')}`
    throw reasonError(reason, 'SIMULATION_FAILED', error)
  }
}

/**
 * Runs the vault's call on its own and returns the gas that it needs, by the node's live rules.
 *
 * `handleOps` does not revert when this call fails: the vault pays for the gas and nothing else happens. So this has
 * to be checked separately.
 */
export async function estimateCallGas(client: PublicClient, vault: Address, callData: Hex): Promise<bigint> {
  try {
    return await client.estimateGas({ account: ENTRY_POINT, to: vault, data: callData })
  } catch (error) {
    if (error instanceof BaseError && error.walk((e) => (e as Error).name === 'ExecutionRevertedError'))
      throw new VaultError('CALL_REVERTS', 'This call would fail, so nothing was signed.', error)
    throw error
  }
}
