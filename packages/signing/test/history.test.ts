import { encodeAbiParameters, encodeEventTopics, type Hex, hexToBigInt, toHex } from 'viem'
import { entryPoint09Abi } from 'viem/account-abstraction'
import { expect, test } from 'vitest'
import { ENTRY_POINT, getHistory, vaultAbi } from '../src/index.ts'
import { mockNode, rpcError } from './mock-network.ts'
import { vectors } from './vectors.ts'

const LATEST = 100_000n
const [first, second] = vectors.valid
const ZERO = `0x${'00'.repeat(20)}` as const

/** Two operations. Only the first has the vault's own event. */
const events = [
  { block: 55_000n, hash: first.hash, success: true, verified: true },
  { block: 95_000n, hash: second.hash, success: false, verified: false },
]

const log = (address: Hex, block: bigint, topics: unknown, data: Hex) => ({
  address,
  topics,
  data,
  blockNumber: toHex(block),
  blockHash: first.hash,
  transactionHash: first.hash,
  transactionIndex: '0x0',
  logIndex: '0x0',
  removed: false,
})

/** A MOCK of a node that refuses long searches and has no events before `prunedBefore`. */
function node({ maxRange = 1_000_000n, prunedBefore = 0n }) {
  return mockNode(
    {},
    {
      eth_blockNumber: () => toHex(LATEST),
      eth_getLogs: ([filter]) => {
        const { address, fromBlock, toBlock } = filter as { address: Hex; fromBlock: Hex; toBlock: Hex }
        const [from, to] = [hexToBigInt(fromBlock), hexToBigInt(toBlock)]
        if (to - from > maxRange) throw rpcError('eth_getLogs', 'exceed maximum block range')
        if (from < prunedBefore) throw rpcError('eth_getLogs', 'pruned history unavailable')
        const found = events.filter(({ block }) => block >= from && block <= to)
        if (address === ENTRY_POINT)
          return found.map(({ block, hash, success }) =>
            log(
              address,
              block,
              encodeEventTopics({
                abi: entryPoint09Abi,
                eventName: 'UserOperationEvent',
                args: { userOpHash: hash, sender: vectors.vault, paymaster: ZERO },
              }),
              encodeAbiParameters(
                [{ type: 'uint256' }, { type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }],
                [0n, success, 7n, 3n],
              ),
            ),
          )
        return found
          .filter(({ verified }) => verified)
          .map(({ block, hash }) =>
            log(
              address,
              block,
              encodeEventTopics({
                abi: vaultAbi,
                eventName: 'HybridSignatureVerified',
                args: { userOpHash: hash, pqKeyId: vectors.key.id, ecdsaSigner: vectors.owner },
              }),
              encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }, { type: 'bytes32' }], [ZERO, hash, hash]),
            ),
          )
      },
    },
  ).client
}

const history = (limits: Parameters<typeof node>[0]) => getHistory(node(limits), vectors.vault, { fromBlock: 50_000n })

test.each([
  ['at once', {}],
  ['in chunks', { maxRange: 20_000n }],
])('finds every operation %s, newest first', async (_, limits) => {
  const { operations, searchedFrom } = await history(limits)
  expect(searchedFrom).toBe(50_000n)
  expect(operations).toMatchObject([
    { hash: second.hash, success: false, bothVerified: false, blockNumber: 95_000n, chargedFee: 7n },
    { hash: first.hash, success: true, bothVerified: true, blockNumber: 55_000n },
  ])
})

test('says from which block on it searched when the node has dropped older events', async () => {
  const { operations, searchedFrom } = await history({ prunedBefore: 72_000n })
  expect(operations.map(({ hash }) => hash)).toEqual([second.hash])
  expect(searchedFrom).toBe(80_001n)
})

test('fails when the node has no events at all', async () => {
  await expect(history({ prunedBefore: LATEST + 1n })).rejects.toThrow('pruned history unavailable')
})
