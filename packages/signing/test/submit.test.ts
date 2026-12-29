import { encodeAbiParameters, encodeEventTopics, type Hash, type Hex, TimeoutError, toHex } from 'viem'
import { entryPoint09Abi } from 'viem/account-abstraction'
import { describe, expect, test } from 'vitest'
import {
  ENTRY_POINT,
  encodeSignature,
  hashOperation,
  type Operation,
  type SignedOperation,
  submitOperation,
  type Vault,
  vaultAbi,
  waitForOperation,
} from '../src/index.ts'
import { mockBundler, mockNode, rpcError } from './mock-network.ts'
import { flipBit } from './test-keys.ts'
import { vectors } from './vectors.ts'

const vault: Vault = { address: vectors.vault, owner: vectors.owner, key: vectors.key, version: 1 }
const { operation, hash, ecdsa, mldsa } = vectors.valid[1]
const signed: SignedOperation = {
  operation,
  hash,
  signature: encodeSignature({ ecdsa, mldsa, expandedKey: vectors.key.expanded }),
}

describe('submitting', () => {
  const accepting = () => mockNode({ handleOps: undefined })
  const submit = (
    operationToSend: SignedOperation,
    node = accepting(),
    { bundler } = mockBundler({ eth_sendUserOperation: () => hash }),
  ) => submitOperation({ client: node.client, bundler, vault, signed: operationToSend })

  test('returns the hash of the operation', async () => {
    expect(await submit(signed)).toBe(hash)
  })

  const changed = (value: bigint | Hex) => (typeof value === 'bigint' ? value + 1n : flipBit(value, 19))
  const changes = Object.entries(operation).map(([field, value]): [string, Operation] => [
    field,
    { ...operation, [field]: changed(value) },
  ])
  test.each(changes)('needs new signatures after a change to %s', async (_, other) => {
    const node = accepting()
    await expect(submit({ ...signed, operation: other }, node)).rejects.toMatchObject({ code: 'HASH_MISMATCH' })
    const rehashed = { ...signed, operation: other, hash: hashOperation(other) }
    await expect(submit(rehashed, node)).rejects.toMatchObject({ code: 'ECDSA_INVALID' })
    expect(node.requests).toEqual([])
  })

  test.each(vectors.invalid)('stops before the network with $name', async (vector) => {
    const node = accepting()
    const signature = encodeSignature({ expandedKey: vectors.key.expanded, ...vector })
    await expect(submit({ ...signed, signature }, node)).rejects.toMatchObject({ code: vector.code })
    expect(node.requests).toEqual([])
  })

  test.each([
    ['maxFeePerGas must be at least 5 (current maxFeePerGas: 4)', 'FEES_TOO_LOW'],
    ['sender is not deployed', 'BUNDLER_REJECTED'],
    ['UserOperation reverted during simulation with reason: AA25 invalid account nonce', 'STALE_NONCE'],
    ["AA21 didn't pay prefund", 'INSUFFICIENT_FUNDS'],
  ])('explains why the bundler refused it: %s', async (reason, code) => {
    const refusing = mockBundler({
      eth_sendUserOperation: () => {
        throw rpcError('eth_sendUserOperation', reason)
      },
    })
    const refusal = submit(signed, accepting(), refusing)
    await expect(refusal).rejects.toMatchObject({ code })
    if (code === 'BUNDLER_REJECTED') await expect(refusal).rejects.toThrow(reason)
  })

  test('tells a bundler that did not answer from one that refused', async () => {
    const silent = mockBundler({
      eth_sendUserOperation: () => {
        throw new TimeoutError({ body: {}, url: 'mock' })
      },
    })
    await expect(submit(signed, accepting(), silent)).rejects.toMatchObject({ code: 'BUNDLER_UNREACHABLE' })
    expect(silent.requests).toEqual(['eth_sendUserOperation'])
  })

  test('can be repeated when the first answer got lost', async () => {
    const already = mockBundler({
      eth_sendUserOperation: () => {
        throw rpcError('eth_sendUserOperation', 'Already known')
      },
    })
    expect(await submit(signed, accepting(), already)).toBe(hash)
  })

  test('refuses another hash from the bundler', async () => {
    const lying = mockBundler({ eth_sendUserOperation: () => vectors.valid[0].hash })
    await expect(submit(signed, accepting(), lying)).rejects.toMatchObject({ code: 'HASH_MISMATCH' })
  })
})

describe('waiting', () => {
  const transactionHash: Hash = `0x${'ab'.repeat(32)}`
  const ZERO = `0x${'00'.repeat(20)}` as const

  function log(address: Hex, topics: unknown, data: Hex) {
    const place = { blockHash: transactionHash, blockNumber: '0x10', transactionHash, transactionIndex: '0x0' }
    return { address, topics, data, ...place, logIndex: '0x0', removed: false }
  }
  const outcome = (success: boolean, { address = ENTRY_POINT as Hex, userOpHash = hash } = {}) =>
    log(
      address,
      encodeEventTopics({
        abi: entryPoint09Abi,
        eventName: 'UserOperationEvent',
        args: { userOpHash, sender: vault.address, paymaster: ZERO },
      }),
      encodeAbiParameters(
        [{ type: 'uint256' }, { type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }],
        [1n, success, 5000n, 3000n],
      ),
    )
  const verified = (address: Hex = vault.address) =>
    log(
      address,
      encodeEventTopics({
        abi: vaultAbi,
        eventName: 'HybridSignatureVerified',
        args: { userOpHash: hash, pqKeyId: vault.key.id, ecdsaSigner: vault.owner },
      }),
      encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }, { type: 'bytes32' }], [ZERO, hash, hash]),
    )

  const receipt = (logs: unknown[]) => ({
    transactionHash,
    blockHash: transactionHash,
    blockNumber: '0x10',
    transactionIndex: '0x0',
    from: ZERO,
    to: ENTRY_POINT,
    contractAddress: null,
    status: '0x1',
    type: '0x2',
    gasUsed: toHex(2_730_904n),
    cumulativeGasUsed: '0x0',
    effectiveGasPrice: '0x1',
    logsBloom: '0x',
    logs,
  })
  const wait = (logs: unknown[]) =>
    waitForOperation({
      client: mockNode({}, { eth_getTransactionReceipt: () => receipt(logs), eth_blockNumber: () => '0x10' }).client,
      // The bundler's own claims don't count: it always reports success and no logs here.
      bundler: mockBundler({
        eth_getUserOperationReceipt: () => ({ success: true, logs: [], userOpHash: hash, receipt: receipt([]) }),
      }).bundler,
      vault,
      hash,
    })

  test('reads the result from the transaction itself', async () => {
    expect(await wait([verified(), outcome(true)])).toEqual({
      hash,
      transactionHash,
      blockNumber: 16n,
      transactionGasUsed: 2_730_904n,
      chargedGas: 3000n,
      chargedFee: 5000n,
    })
  })

  test.each<[string, unknown[]]>([
    ['the call failed', [verified(), outcome(false)]],
    ['the transaction has no logs', []],
    ['the vault did not report both signatures', [outcome(true)]],
    ['another contract claims that the vault did', [verified(ZERO), outcome(true)]],
    ['another contract claims that it succeeded', [verified(), outcome(true, { address: ZERO })]],
    ['only another operation succeeded', [verified(), outcome(true, { userOpHash: vectors.valid[0].hash })]],
  ])('reports a failure when %s', async (_, logs) => {
    await expect(wait(logs)).rejects.toMatchObject({ code: 'OPERATION_FAILED' })
  })

  test('says when the operation is not in a block in time', async () => {
    const { bundler } = mockBundler({ eth_getUserOperationReceipt: () => null })
    await expect(
      waitForOperation({ client: mockNode().client, bundler, vault, hash, timeout: 30 }),
    ).rejects.toMatchObject({ code: 'INCLUSION_TIMEOUT' })
  })
})
