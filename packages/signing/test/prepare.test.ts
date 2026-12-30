import { type Hex, HttpRequestError, hexToBigInt, parseEther, slice, toHex } from 'viem'
import type { PackedUserOperation } from 'viem/account-abstraction'
import { describe, expect, test } from 'vitest'
import {
  type Call,
  decodeSignature,
  type Fees,
  hashOperation,
  isCurrent,
  MIN_VERIFICATION_GAS,
  prepareOperation,
  type Vault,
} from '../src/index.ts'
import { mockBundler, mockNode, rpcError } from './mock-network.ts'
import { stranger } from './test-keys.ts'
import { vectors } from './vectors.ts'

const vault: Vault = { address: vectors.vault, owner: vectors.owner, key: vectors.key, version: 1 }
const ONE_ETH: [Call] = [{ to: stranger.address, value: parseEther('1') }]
const FEES: Fees = { maxFeePerGas: 10n, maxPriorityFeePerGas: 1n }

interface Setup {
  /** The bundler's estimates. */
  verificationGas?: bigint
  callGas?: bigint
  /** The node's estimate for the call alone. */
  nodeCallGas?: bigint
  balance?: bigint
  deposit?: bigint
}

/** What the EntryPoint does, but with the library's own hash. test/integration uses the real EntryPoint. */
const hashPacked = ({ accountGasLimits, gasFees, sender, nonce, callData, preVerificationGas }: PackedUserOperation) =>
  hashOperation({
    sender,
    nonce,
    callData,
    preVerificationGas,
    verificationGasLimit: hexToBigInt(slice(accountGasLimits, 0, 16)),
    callGasLimit: hexToBigInt(slice(accountGasLimits, 16)),
    maxPriorityFeePerGas: hexToBigInt(slice(gasFees, 0, 16)),
    maxFeePerGas: hexToBigInt(slice(gasFees, 16)),
  })

async function prepare(
  { verificationGas = 1_200_000n, callGas = 16_000n, nodeCallGas = 200_000n, ...funds }: Setup,
  fees?: Fees,
) {
  const estimated: { signature: Hex }[] = []
  const { bundler } = mockBundler({
    eth_estimateUserOperationGas: ([operation]) => {
      estimated.push(operation as { signature: Hex })
      return {
        callGasLimit: toHex(callGas),
        verificationGasLimit: toHex(verificationGas),
        preVerificationGas: toHex(800_000n),
      }
    },
    pimlico_getUserOperationGasPrice: () => ({
      standard: { maxFeePerGas: toHex(20n), maxPriorityFeePerGas: toHex(2n) },
    }),
  })
  const { client } = mockNode(
    { getNonce: 5n, balanceOf: funds.deposit ?? 0n, getUserOpHash: hashPacked },
    {
      eth_getBalance: () => toHex(funds.balance ?? parseEther('2')),
      eth_estimateGas: () => toHex(nodeCallGas),
    },
  )
  const prepared = await prepareOperation({ client, bundler, vault, calls: ONE_ETH, ...(fees && { fees }) })
  return { ...prepared, estimated }
}

describe('preparing', () => {
  test('fixes every field before anything is signed', async () => {
    const { operation, hash, maxFee } = await prepare({}, FEES)
    expect(operation).toMatchObject({ sender: vault.address, nonce: 5n, ...FEES })
    expect(hash).toBe(hashOperation(operation))
    const { callGasLimit, verificationGasLimit, preVerificationGas } = operation
    expect(maxFee).toBe((callGasLimit + verificationGasLimit + preVerificationGas) * FEES.maxFeePerGas)
  })

  test('estimates with a signature of the real size that the vault refuses before the expensive part', async () => {
    const { estimated } = await prepare({})
    const { mldsa, expandedKey } = decodeSignature(estimated[0]?.signature ?? '0x')
    expect(mldsa).toHaveLength(2 + 2 * 3309)
    expect(expandedKey).toHaveLength(vault.key.expanded.length)
    expect(expandedKey).not.toBe(vault.key.expanded)
  })

  test('takes the fees from the bundler, with 20% room for the base fee to rise, unless they are given', async () => {
    expect((await prepare({})).operation).toMatchObject({ maxFeePerGas: 24n, maxPriorityFeePerGas: 2n })
  })

  test.each([
    ['is still good with the same nonce and fees inside its limit', 5n, 24n, true],
    ['has to be prepared again when the fees rise above its limit', 5n, 25n, false],
    ['has to be prepared again when the vault has used the nonce', 6n, 20n, false],
  ])('%s', async (_, getNonce, fee, expected) => {
    const prepared = await prepare({})
    const { client } = mockNode({ getNonce })
    const { bundler } = mockBundler({
      pimlico_getUserOperationGasPrice: () => ({
        standard: { maxFeePerGas: toHex(fee), maxPriorityFeePerGas: '0x2' },
      }),
    })
    expect(await isCurrent({ client, bundler, prepared })).toBe(expected)
  })

  test("adds the verifier's measured gas to the bundler's estimate plus 20%", async () => {
    // Pimlico's answers on Sepolia, for a vault's first payment and for a later one.
    for (const [estimate, withMargin] of [
      [239_564n, 287_476n],
      [91_249n, 109_498n],
    ] as const)
      expect((await prepare({ verificationGas: estimate })).operation.verificationGasLimit).toBe(
        MIN_VERIFICATION_GAS + withMargin,
      )
  })

  test.each([
    ["the node's", 16_000n, 200_000n, 240_000n],
    ["the bundler's", 300_000n, 200_000n, 360_000n],
  ])('sets the call gas to %s estimate plus 20% when that is higher', async (_, callGas, nodeCallGas, expected) => {
    expect((await prepare({ callGas, nodeCallGas })).operation.callGasLimit).toBe(expected)
  })

  test('adds nothing to the preVerificationGas, because the vault pays all of it', async () => {
    expect((await prepare({})).operation.preVerificationGas).toBe(800_000n)
  })

  test('refuses more ETH than the vault has, also when only the fee is missing', async () => {
    const { maxFee } = await prepare({}, FEES)
    const needed = parseEther('1') + maxFee
    await expect(prepare({ balance: parseEther('0.9') }, FEES)).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' })
    await expect(prepare({ balance: needed - 1n }, FEES)).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' })
    await prepare({ balance: needed }, FEES)
  })

  test("pays the fee from the vault's deposit first", async () => {
    const { maxFee } = await prepare({}, FEES)
    await prepare({ balance: parseEther('1'), deposit: maxFee }, FEES)
    await expect(prepare({ balance: parseEther('1'), deposit: maxFee - 1n }, FEES)).rejects.toMatchObject({
      code: 'INSUFFICIENT_FUNDS',
    })
  })

  const SIMULATION = 'UserOperation reverted during simulation with reason:'
  test.each([
    ['the bundler is out of balance', -32500, 'BUNDLER_REJECTED', 'the bundler is out of balance'],
    // Alto's words when its own simulation ran out of gas. The vault's ETH has nothing to do with it.
    [`${SIMULATION} Sender does not implement validateUserOp`, -32500, 'BUNDLER_REJECTED', 'Sender does not implement'],
    // The same answer means two things. With 1 ETH left for the fee, the vault's ETH is not the reason either.
    [`${SIMULATION} 0x`, -32521, 'BUNDLER_REJECTED', 'The bundler refused'],
    [`${SIMULATION} 0x`, -32521, 'INSUFFICIENT_FUNDS', 'cannot pay for this and the network fee', '1.0000000001'],
  ])('tells why the bundler could not estimate: %s, %i, %s', async (message, rpcCode, code, text, balance = '2') => {
    const { client } = mockNode(
      { getNonce: 5n, balanceOf: 0n },
      { eth_getBalance: () => toHex(parseEther(balance)), eth_estimateGas: () => '0x1' },
    )
    const { bundler } = mockBundler({
      eth_estimateUserOperationGas: () => {
        throw rpcError('eth_estimateUserOperationGas', message, rpcCode)
      },
    })
    const refusal = prepareOperation({ client, bundler, vault, calls: ONE_ETH, fees: FEES })
    await expect(refusal).rejects.toMatchObject({ code })
    await expect(refusal).rejects.toThrow(text)
  })

  test('a bundler that does not answer has nothing yet, so nothing can be paid', async () => {
    const { client } = mockNode({ getNonce: 5n, balanceOf: 0n }, { eth_getBalance: () => toHex(parseEther('2')) })
    const { bundler } = mockBundler({
      pimlico_getUserOperationGasPrice: () => {
        throw new HttpRequestError({ url: 'http://localhost', details: 'no answer' })
      },
    })
    await expect(prepareOperation({ client, bundler, vault, calls: ONE_ETH })).rejects.toMatchObject({
      code: 'BUNDLER_OFFLINE',
    })
  })
})
