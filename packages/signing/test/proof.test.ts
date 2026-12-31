// Replays the first real payment on Sepolia (test-vectors/sepolia-payment.json), and then lies about one thing at a
// time. The node is a MOCK that answers from that file, so these tests need no network.
import {
  type Address,
  decodeFunctionData,
  encodeFunctionData,
  type Hash,
  type Hex,
  hexToBigInt,
  isAddressEqual,
  keccak256,
  toHex,
} from 'viem'
import { entryPoint09Abi, type PackedUserOperation } from 'viem/account-abstraction'
import { describe, expect, test } from 'vitest'
import json from '../../../test-vectors/sepolia-payment.json' with { type: 'json' }
import {
  decodeCalls,
  decodeSignature,
  ENTRY_POINT,
  encodeCalls,
  encodeSignature,
  expandKey,
  type ForgeryAttempt,
  hashOperation,
  hashPackedOperation,
  invertByte,
  type KnownContracts,
  packOperation,
  proveOperation,
  readTransaction,
  type SignatureParts,
  tryToForge,
  vaultAbi,
} from '../src/index.ts'
import { mockNode, rpcError } from './mock-network.ts'
import { stranger } from './test-keys.ts'
import { vectors } from './vectors.ts'

const VERIFIER_CODE = '0x60006000' // stands for the verifier's 24 KB
const contracts: KnownContracts = {
  factory: json.contracts.factory as Address,
  fromBlock: BigInt(json.contracts.factoryBlock),
  verifier: json.contracts.verifier as Address,
  verifierCodeHash: keccak256(VERIFIER_CODE),
}
const HASH = json.transaction.hash as Hash
const VAULT = '0x1FC7279694F1d11D82fe5c33837bC090d29d3520'
const OWNER = '0x8375c615DEdf492B1B2036c786EDBcfB0801c3cb'
const [[packed], beneficiary] = decodeFunctionData({ abi: entryPoint09Abi, data: json.transaction.input as Hex })
  .args as unknown as [[PackedUserOperation], Address]
const signature = decodeSignature(packed.signature)
const BLOCK = 12_450_000n
const REAL_KEY_ID = keccak256(signature.expandedKey)

interface Log {
  address: string
  topics: string[]
  data: string
}
const isVaultLog = ({ address }: Log) => isAddressEqual(address as Address, VAULT)
/** The word at `index` of the vault's or the EntryPoint's event data. */
const replaceWord = (log: Log, index: number, word: Hex): Log => ({
  ...log,
  data: `${log.data.slice(0, 2 + 64 * index)}${word.slice(2)}${log.data.slice(2 + 64 * (index + 1))}`,
})

interface Lies {
  /** Fields of the operation in the transaction. */
  packed?: Partial<PackedUserOperation>
  signature?: Partial<SignatureParts>
  to?: Address
  logs?: (logs: Log[]) => Log[]
  /** What the contracts answer, as for `mockNode`. */
  calls?: Record<string, unknown>
  answers?: Parameters<typeof mockNode>[1]
}

/** The mock verifier knows one signature: the real one. */
const acceptsOnlyReal = (expandedKey: Hex, hash: Hash, mldsa: Hex) =>
  expandedKey === signature.expandedKey && hash === hashPackedOperation(packed) && mldsa === signature.mldsa

function node({ logs = (all) => all, ...lies }: Lies = {}) {
  const operation = { ...packed, ...lies.packed, signature: encodeSignature({ ...signature, ...lies.signature }) }
  const input = encodeFunctionData({
    abi: entryPoint09Abi,
    functionName: 'handleOps',
    args: [[operation], beneficiary],
  })
  return mockNode(
    {
      'vault.ecdsaOwner': OWNER,
      'vault.pqKeyId': REAL_KEY_ID,
      'vault.pqVerifier': contracts.verifier,
      'vault.verify': (key: Hex, hash: Hash, mldsa: Hex) =>
        acceptsOnlyReal(key, hash, mldsa) ? '0x024ad318' : '0xffffffff',
      'vault.validateUserOp': (op: PackedUserOperation, hash: Hash) => {
        const { expandedKey, mldsa } = decodeSignature(op.signature)
        return acceptsOnlyReal(expandedKey, hash, mldsa) ? 0n : 1n
      },
      ...lies.calls,
    },
    {
      eth_getTransactionByHash: () => ({ ...json.transaction, input, to: lies.to ?? json.transaction.to }),
      eth_getTransactionReceipt: () => ({ ...json.receipt, logs: logs(json.receipt.logs) }),
      eth_getLogs: () => [json.vaultCreated],
      eth_getCode: () => VERIFIER_CODE,
      eth_blockNumber: () => toHex(BLOCK),
      ...lies.answers,
    },
  ).client
}

async function prove(lies?: Lies) {
  const client = node(lies)
  const transaction = await readTransaction(client, HASH)
  expect(transaction.operations).toHaveLength(1)
  return proveOperation(client, contracts, transaction, transaction.operations[0] as never)
}

/** The numbers of the checks, as the page and the command show them. */
async function result(lies?: Lies) {
  const { checks, isProven } = await prove(lies)
  expect(checks).toHaveLength(8)
  const numbers = (status: string) => checks.flatMap((check, index) => (check.status === status ? [index + 1] : []))
  return { failed: numbers('fail'), notRun: numbers('not-run'), isProven }
}

describe('the real payment', () => {
  test('passes all eight checks', async () => {
    expect(await result()).toEqual({ failed: [], notRun: [], isProven: true })
  })

  test('shows the values that were compared', async () => {
    const { checks, creation } = await prove()
    for (const { values, reason } of checks) {
      expect(values.length).toBeGreaterThanOrEqual(2)
      expect(reason).toBeUndefined()
    }
    expect(expandKey(creation?.publicKey ?? '0x').id).toBe(REAL_KEY_ID)
  })
})

describe('one lie at a time', () => {
  const otherKey = expandKey(vectors.key.raw)
  test.each<[string, number[], Lies]>([
    ['one byte of the ML-DSA signature', [2, 5, 6], { signature: { mldsa: invertByte(signature.mldsa, 7).changed } }],
    ['one byte of the ECDSA signature', [2, 7], { signature: { ecdsa: invertByte(signature.ecdsa, 7).changed } }],
    [
      'an ML-DSA signature that is a byte short',
      [2, 5, 6],
      { signature: { mldsa: signature.mldsa.slice(0, -2) as Hex } },
    ],
    ['another ML-DSA key in the transaction', [4, 6], { signature: { expandedKey: otherKey.expanded } }],
    [
      'another recipient',
      [1, 3, 5, 6, 7],
      { packed: { callData: encodeCalls([{ to: stranger.address, value: 100_000_000_000_000n }]) } },
    ],
    ['another nonce', [1, 3, 5, 6, 7], { packed: { nonce: 1n } }],
    [
      'an event about another operation',
      [3],
      { logs: (logs) => logs.map((l) => (isVaultLog(l) ? { ...l, topics: l.topics.with(1, HASH) } : l)) },
    ],
    [
      'an event with another ML-DSA signature',
      [2],
      { logs: (logs) => logs.map((l) => (isVaultLog(l) ? replaceWord(l, 2, HASH) : l)) },
    ],
    ['two events for one operation', [2], { logs: (logs) => [...logs, ...logs.filter(isVaultLog)] }],
    [
      'a payment that failed',
      [1],
      {
        logs: (logs) =>
          logs.map((l) => (l.topics.length === 4 && !isVaultLog(l) ? replaceWord(l, 1, toHex(0, { size: 32 })) : l)),
      },
    ],
    ['no event from the EntryPoint', [1], { logs: (logs) => logs.filter(isVaultLog) }],
    ['a vault that the factory did not create', [4, 5, 8], { answers: { eth_getLogs: () => [] } }],
    ['a vault with another owner', [7], { calls: { 'vault.ecdsaOwner': stranger.address } }],
    ['a vault with another key', [4], { calls: { 'vault.pqKeyId': otherKey.id } }],
    ['a vault with another verifier', [8], { calls: { 'vault.pqVerifier': stranger.address } }],
    ['another code at the verifier’s address', [8], { answers: { eth_getCode: () => '0x6001' } }],
    ['no code at the verifier’s address', [8], { answers: { eth_getCode: () => '0x' } }],
    ['a verifier that refuses', [6], { calls: { 'vault.verify': '0xffffffff' } }],
    [
      'a verifier that reverts',
      [6],
      {
        calls: {
          'vault.verify': () => {
            throw rpcError('eth_call', 'execution reverted', 3)
          },
        },
      },
    ],
  ])('%s', async (_, failed, lies) => {
    expect(await result(lies)).toEqual({ failed, notRun: [], isProven: false })
  })

  test('a signature that is not even encoded', async () => {
    const input = encodeFunctionData({
      abi: entryPoint09Abi,
      functionName: 'handleOps',
      args: [[{ ...packed, signature: '0x1234' }], beneficiary],
    })
    const lies: Lies = { answers: { eth_getTransactionByHash: () => ({ ...json.transaction, input }) } }
    expect(await result(lies)).toEqual({ failed: [2, 4, 5, 6, 7], notRun: [], isProven: false })
  })
})

describe('a check that can’t run never counts as passed', () => {
  const refuse = (method: string, code?: number) => () => {
    throw rpcError(method, 'Too many requests', code)
  }
  test.each<[string, number[], Lies]>([
    ['the vault’s creation', [4, 5, 8], { answers: { eth_getLogs: refuse('eth_getLogs') } }],
    ['the verifier’s code', [8], { answers: { eth_getCode: refuse('eth_getCode') } }],
    ['the verifier', [6], { calls: { 'vault.verify': refuse('eth_call') } }],
    ['the verifier, with an internal error', [6], { calls: { 'vault.verify': refuse('eth_call', -32603) } }],
    ['the owner', [7], { calls: { 'vault.ecdsaOwner': refuse('eth_call') } }],
    ['the key', [4], { calls: { 'vault.pqKeyId': refuse('eth_call') } }],
  ])('the node does not answer about %s', async (_, notRun, lies) => {
    expect(await result(lies)).toEqual({ failed: [], notRun, isProven: false })
  })

  test('says why, without the address of the node', async () => {
    const { checks } = await prove({ answers: { eth_getCode: refuse('eth_getCode') } })
    expect(checks[7]).toMatchObject({ status: 'not-run', reason: 'Too many requests' })
    expect(JSON.stringify(checks)).not.toMatch(/mock|http/i)
  })

  test('the node has dropped the events from the time of the vault’s creation', async () => {
    const block = hexToBigInt(json.transaction.blockNumber as Hex)
    const search = (filter: unknown) => {
      const { fromBlock } = filter as { fromBlock: Hex }
      if (hexToBigInt(fromBlock) < block + 90_000n) throw rpcError('eth_getLogs', 'pruned history unavailable')
      return []
    }
    const client = node({ answers: { eth_getLogs: ([filter]) => search(filter) } })
    const transaction = await readTransaction(client, HASH)
    const later = { blockNumber: block + 100_000n }
    const { checks } = await proveOperation(client, contracts, later, transaction.operations[0] as never)
    expect(checks[7]?.status).toBe('not-run')
    expect(checks[7]?.reason).toContain(`no longer has events before block ${block + 90_001n}`)
  })
})

describe('finding the operation', () => {
  test('an event from a contract that sent no operation counts for nothing', async () => {
    const fake = { ...(json.receipt.logs.find(isVaultLog) as Log), address: stranger.address }
    const alone = await readTransaction(node({ to: stranger.address, logs: () => [fake] }), HASH)
    expect(alone).toMatchObject({ operations: [], impostors: [stranger.address] })

    const next = await readTransaction(node({ logs: (logs) => [fake, ...logs] }), HASH)
    expect(next.impostors).toHaveLength(1)
    expect(next.operations).toHaveLength(1)
    expect(next.operations[0]?.vaultReports).toHaveLength(1)
  })

  test('a call to another contract than the EntryPoint holds no operation', async () => {
    expect(await readTransaction(node({ to: stranger.address }), HASH)).toMatchObject({
      operations: [],
      impostors: [VAULT],
    })
  })

  test.each(['eth_getTransactionByHash', 'eth_getTransactionReceipt'])('nothing from %s', async (method) => {
    const client = node({ answers: { [method]: () => null } })
    await expect(readTransaction(client, HASH)).rejects.toMatchObject({ code: 'TRANSACTION_NOT_FOUND' })
  })

  test('a node that fails is not the same as a transaction that does not exist', async () => {
    const client = node({
      answers: {
        eth_getTransactionReceipt: () => {
          throw rpcError('x', 'busy')
        },
      },
    })
    await expect(readTransaction(client, HASH)).rejects.not.toMatchObject({ code: 'TRANSACTION_NOT_FOUND' })
  })
})

describe('trying to forge it', () => {
  const real = { packed, hash: hashPackedOperation(packed) }

  test('both contracts refuse the changed signature and accept the real one', async () => {
    const forgery = await tryToForge(node(), contracts, real, 3308)
    expect(forgery).toMatchObject({ position: 3308, isAsExpected: true })
    expect(forgery.attempts).toMatchObject([
      { askedContract: 'verifier', isForged: false, answer: '0x024ad318', isAccepted: true },
      { askedContract: 'verifier', isForged: true, answer: '0xffffffff', isAccepted: false },
      { askedContract: 'vault', isForged: false, answer: '0', isAccepted: true },
      { askedContract: 'vault', isForged: true, answer: '1', isAccepted: false },
    ])
  })

  test('reports what was asked, at which block, and the answer as it came', async () => {
    const arrived: ForgeryAttempt[] = []
    const { attempts } = await tryToForge(node(), contracts, real, 0, (attempt) => arrived.push(attempt))
    expect(new Set(arrived)).toEqual(new Set(attempts))
    const [verifier, , , vault] = attempts
    expect(verifier).toMatchObject({ raw: `0x024ad318${'0'.repeat(56)}`, blockNumber: BLOCK })
    expect(verifier?.call.to).toBe(contracts.verifier)
    expect(vault).toMatchObject({ raw: toHex(1, { size: 32 }), blockNumber: BLOCK })
    expect(vault?.call).toMatchObject({ to: VAULT, from: ENTRY_POINT })
    const { args } = decodeFunctionData({ abi: vaultAbi, data: vault?.call.data as Hex })
    const [asked] = args as unknown as [PackedUserOperation]
    const sent = decodeSignature(asked.signature)
    expect(sent).toEqual({ ...signature, mldsa: invertByte(signature.mldsa, 0).changed })
  })

  test('a contract that reverts refuses, and a node that fails is no answer', async () => {
    const fail = (message: string, code: number) => (op: PackedUserOperation) => {
      if (decodeSignature(op.signature).mldsa === signature.mldsa) return 0n
      throw rpcError('eth_call', message, code)
    }
    const reverts = node({ calls: { 'vault.validateUserOp': fail('execution reverted', 3) } })
    const forgery = await tryToForge(reverts, contracts, real, 5)
    expect(forgery.isAsExpected).toBe(true)
    expect(forgery.attempts[3]).toMatchObject({ raw: undefined, answer: 'reverted', isAccepted: false })
    const fails = node({ calls: { 'vault.validateUserOp': fail('Too many requests', -32005) } })
    await expect(tryToForge(fails, contracts, real, 5)).rejects.toThrow()
  })

  test('asks again when a node is a block late', async () => {
    let calls = 0
    const late = node({
      calls: {
        'vault.pqKeyId': () => {
          if (++calls === 1) throw rpcError('eth_call', 'header not found', -32000)
          return REAL_KEY_ID
        },
      },
    })
    expect(await tryToForge(late, contracts, real, 5)).toMatchObject({ isAsExpected: true, hasNewKey: false })
    expect(calls).toBe(2)
  })

  test('picks another byte each time', async () => {
    const positions = await Promise.all(
      [1, 2, 3, 4, 5].map(async () => (await tryToForge(node(), contracts, real)).position),
    )
    expect(new Set(positions).size).toBeGreaterThan(1)
    for (const position of positions) expect(position).toBeLessThan(3309)
  })

  test.each<[string, Record<string, unknown>]>([
    ['the verifier accepts everything', { 'vault.verify': '0x024ad318' }],
    ['the vault accepts everything', { 'vault.validateUserOp': 0n }],
    ['the vault refuses everything', { 'vault.validateUserOp': 1n }],
  ])('is not as expected when %s', async (_, calls) => {
    expect((await tryToForge(node({ calls }), contracts, real)).isAsExpected).toBe(false)
  })

  test('changes exactly one byte', () => {
    expect(invertByte('0x00ff0a', 0)).toEqual({ changed: '0xffff0a', before: '0x00', after: '0xff' })
    expect(invertByte('0x00ff0a', 1)).toEqual({ changed: '0x00000a', before: '0xff', after: '0x00' })
    expect(invertByte('0x00ff0a', 2)).toEqual({ changed: '0x00fff5', before: '0x0a', after: '0xf5' })
  })
})

describe('reading an operation from a transaction', () => {
  test('its hash is the one that the wallet signs', () => {
    for (const { operation, hash } of vectors.valid) {
      expect(hashPackedOperation(packOperation(operation))).toBe(hash)
      expect(hashOperation(operation)).toBe(hash)
    }
  })

  test('its calls are those that were encoded', () => {
    for (const { calls, operation } of vectors.valid)
      expect(decodeCalls(operation.callData)).toEqual(calls.map((call) => ({ value: 0n, data: '0x', ...call })))
    expect(decodeCalls('0x12345678')).toBeUndefined()
    expect(decodeCalls(encodeFunctionData({ abi: vaultAbi, functionName: 'pqKeyId' }))).toBeUndefined()
  })
})
