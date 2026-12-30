import {
  bytesToHex,
  concatHex,
  formatEther,
  type Hash,
  type Hex,
  hexToBigInt,
  type PublicClient,
  type RpcRequestError,
  size,
  toHex,
} from 'viem'
import type { BundlerClient } from 'viem/account-abstraction'
import { ALGORITHMS, type AlgorithmName } from './algorithms.ts'
import { ENTRY_POINT } from './constants.ts'
import { findError, VaultError } from './errors.ts'
import { checkHashes } from './messages.ts'
import { type Call, encodeCalls, type Operation } from './operation.ts'
import { bundlerError } from './reasons.ts'
import { encodeSignature } from './signature.ts'
import { estimateCallGas } from './simulate.ts'
import { getFunds, getNonce, type Vault } from './vault.ts'

export interface Fees {
  readonly maxFeePerGas: bigint
  readonly maxPriorityFeePerGas: bigint
}

/** An operation that is ready to sign: every field is final. */
export interface PreparedOperation {
  readonly operation: Operation
  readonly hash: Hash
  /** The most that the vault can pay for gas, in wei. */
  readonly maxFee: bigint
}

/** Never sign with less, whatever the bundler says. See test/integration/gas.test.ts for the measurement. */
export const MIN_VERIFICATION_GAS = ALGORITHMS['ML-DSA-65'].minVerificationGas

const withMargin = (gas: bigint) => (gas * 12n) / 10n
const max = (a: bigint, b: bigint) => (a > b ? a : b)

/** A complete signature that is valid for nobody: the given key, and a real post-quantum signature by a throwaway one. */
export function sampleSignature(expandedKey: Hex, algorithm: AlgorithmName = 'ML-DSA-65'): Hex {
  const { signer, toVerifierSignature } = ALGORITHMS[algorithm]
  const { secretKey } = signer.keygen()
  return encodeSignature({
    ecdsa: concatHex([toHex(1n, { size: 32 }), toHex(1n, { size: 32 }), '0x1b']), // well-formed, by nobody
    mldsa: bytesToHex(toVerifierSignature(signer.sign(new Uint8Array(32), secretKey))),
    expandedKey,
  })
}

/**
 * The signature for gas estimates. It has the size of a real one, but another key, which a vault refuses before it calls
 * the verifier. A bundler looks for the lowest gas limit by validating an operation about ten times inside one call. With
 * the verifier's work in each of them, that needs more gas than Pimlico allows for a new vault with ML-DSA-65.
 */
export function refusedSignature({ expanded, algorithm }: Vault['key']): Hex {
  // No zero byte, because those are cheaper to send.
  const firstByte = expanded.startsWith('0xff') ? 'fe' : 'ff'
  return sampleSignature(`0x${firstByte}${expanded.slice(4)}`, algorithm)
}

/** What a version 3 vault needs at most to build and hash the message, for each byte of the call. Measured: 18. */
const MESSAGE_BYTE_GAS = 25n

/** Current fees from the bundler (`pimlico_getUserOperationGasPrice`, which Pimlico and Alto answer). */
export async function getFees(bundler: BundlerClient): Promise<Fees> {
  const request = bundler.request as (args: { method: string; params: [] }) => Promise<unknown>
  const { standard } = (await request({ method: 'pimlico_getUserOperationGasPrice', params: [] }).catch((error) => {
    throw bundlerError(error, false)
  })) as { standard: { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex } }
  return {
    maxFeePerGas: hexToBigInt(standard.maxFeePerGas),
    maxPriorityFeePerGas: hexToBigInt(standard.maxPriorityFeePerGas),
  }
}

/** Room for the base fee to rise while the user signs. This only raises the limit, not what the vault pays. */
const withHeadroom = (fees: Fees): Fees => ({ ...fees, maxFeePerGas: withMargin(fees.maxFeePerGas) })

export const maxFee = (o: Operation): bigint =>
  (o.callGasLimit + o.verificationGasLimit + o.preVerificationGas) * o.maxFeePerGas

/** What each byte of a transaction's data costs at least under the Amsterdam rules (EIP-7976). */
const DATA_BYTE_GAS = 64n

/**
 * A change of the key derives or carries a large key and checks two signatures. The bundler estimates by running an operation
 * many times inside one call, and for a change that needs more gas than a transaction may use. So the bundler estimates
 * an empty payment, and the size of the change's data is added here.
 */
const STAND_IN = encodeCalls([{ to: '0x000000000000000000000000000000000000dEaD', value: 0n }])

/** Builds an operation, fixes its gas and checks that it can work. Nothing may change after this, or it needs new signatures. */
export async function prepareOperation({
  client,
  bundler,
  vault,
  fees,
  ...what
}: {
  client: PublicClient
  bundler: BundlerClient
  vault: Vault
  fees?: Fees
} & (
  | { calls: readonly [Call, ...Call[]] }
  /** A call of the vault's own functions instead, such as from `encodeChange`. It moves no ETH. */
  | { callData: Hex }
)): Promise<PreparedOperation> {
  const callData = 'calls' in what ? encodeCalls(what.calls) : what.callData
  const value = 'calls' in what ? what.calls.reduce((sum, call) => sum + (call.value ?? 0n), 0n) : 0n
  const [nonce, funds, { maxFeePerGas, maxPriorityFeePerGas }] = await Promise.all([
    getNonce(client, vault.address),
    getFunds(client, vault.address),
    fees ?? getFees(bundler).then(withHeadroom),
  ])
  if (funds.balance < value) throw new VaultError('INSUFFICIENT_FUNDS', 'The vault does not have that much ETH.')

  const callGas = await estimateCallGas(client, vault.address, callData)
  const draft: Operation = {
    sender: vault.address,
    nonce,
    callData,
    callGasLimit: 0n,
    verificationGasLimit: 0n,
    preVerificationGas: 0n,
    maxFeePerGas,
    maxPriorityFeePerGas,
  }
  const isPayment = 'calls' in what
  const estimate = await estimateWithBundler(
    bundler,
    isPayment ? draft : { ...draft, callData: STAND_IN },
    refusedSignature(vault.key),
    funds.balance - value + funds.deposit,
  )
  const { minVerificationGas } = ALGORITHMS[vault.key.algorithm]
  const extraBytes = isPayment ? 0 : size(callData) - size(STAND_IN)
  const operation: Operation = {
    ...draft,
    // Alto 0.0.21 leaves out the cost of creating the recipient's account, which the node includes.
    // Deriving a key in version 3 takes millions, and always the same. The EntryPoint charges a tenth of what is unused.
    callGasLimit:
      vault.version === 3 && !isPayment
        ? callGas + callGas / 20n + 30_000n
        : withMargin(max(estimate.callGasLimit, callGas)),
    // The bundler estimated everything around the verifier, such as the storage that a first payment creates. It did not
    // run the verifier. That contract never changes, so its measured gas stays right.
    verificationGasLimit:
      minVerificationGas +
      withMargin(estimate.verificationGasLimit) +
      (vault.version === 3 ? MESSAGE_BYTE_GAS * BigInt(size(callData)) : 0n),
    // Charged in full whether it is needed or not, and the bundler checks it with the same formula: no margin.
    preVerificationGas: estimate.preVerificationGas + DATA_BYTE_GAS * BigInt(extraBytes),
  }

  const fee = maxFee(operation)
  const feeFromBalance = max(fee - funds.deposit, 0n)
  if (funds.balance < value + feeFromBalance) throw cannotPayFee(` The fee can be up to ${formatEther(fee)} ETH.`)
  return { operation, hash: await checkHashes(client, vault, operation), maxFee: fee }
}

/** Whether a prepared operation can still go through. If not, prepare it again and show the user the new one. */
export async function isCurrent({
  client,
  bundler,
  prepared: { operation },
}: {
  client: PublicClient
  bundler: BundlerClient
  prepared: PreparedOperation
}): Promise<boolean> {
  const [nonce, fees] = await Promise.all([getNonce(client, operation.sender), getFees(bundler)])
  return nonce === operation.nonce && fees.maxFeePerGas <= operation.maxFeePerGas
}

/** ERC-7769's code for an operation that passed validation, and then its call reverted. */
const CALL_REVERTED = -32521

/** More than any operation of a vault needs. A vault that can pay for this much gas is not short of ETH. */
const AMPLE_GAS = 30_000_000n

const cannotPayFee = (detail = '', cause?: unknown) =>
  new VaultError('INSUFFICIENT_FUNDS', `The vault cannot pay for this and the network fee.${detail}`, cause)

async function estimateWithBundler(
  bundler: BundlerClient,
  operation: Operation,
  signature: Hex,
  /** What is left for the fee after the payment, in wei. */
  leftForFee: bigint,
) {
  try {
    // The fields without a value yet are the ones to estimate.
    const { callGasLimit: _, verificationGasLimit: __, preVerificationGas: ___, ...known } = operation
    return await bundler.estimateUserOperationGas({
      ...known,
      signature,
      entryPointAddress: ENTRY_POINT,
    } as unknown as Parameters<typeof bundler.estimateUserOperationGas>[0])
  } catch (cause) {
    // The call has just worked on its own. The bundler takes the fee from the vault first, so with little ETH left the
    // fee is the reason. With plenty left, the bundler's own simulation failed, and the vault's ETH is not the problem.
    const isShort = leftForFee < AMPLE_GAS * operation.maxFeePerGas
    if (isShort && findError<RpcRequestError>(cause, 'RpcRequestError')?.code === CALL_REVERTED)
      throw cannotPayFee('', cause)
    throw bundlerError(cause, false)
  }
}
