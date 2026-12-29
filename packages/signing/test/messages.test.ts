import { encodeFunctionData, type Hex, hashTypedData, parseEther, type TypedDataDefinition } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { beforeEach, describe, expect, test } from 'vitest'
import {
  createPqSignerKey,
  decodeVaultChange,
  encodeCalls,
  encodeKeyChange,
  expandKey,
  hashMessage712,
  hashOperation,
  hashToSign,
  messageToSign,
  newKeyMessage,
  newOwnerMessage,
  type Operation,
  pqKeyLabelId,
  refusedSignature,
  signMessageWithPqSigner,
  type Vault,
  vaultV3Abi,
} from '../src/index.ts'
import { MockFlask } from './mock-flask.ts'

// The integration tests compare these messages with the contract's own hashes.

const owner = privateKeyToAccount(`0x${'11'.repeat(32)}`)
const other = privateKeyToAccount(`0x${'22'.repeat(32)}`)
let flask: MockFlask
let vault: Vault

const operation = (callData: Hex): Operation => ({
  sender: vault.address,
  nonce: 7n,
  callData,
  callGasLimit: 100_000n,
  verificationGasLimit: 1_400_000n,
  preVerificationGas: 1_600_000n,
  maxFeePerGas: 1_234_567_891n,
  maxPriorityFeePerGas: 1n,
})

beforeEach(async () => {
  flask = new MockFlask(owner)
  const { publicKey, algorithm } = await createPqSignerKey(flask, 'Falcon-512', 'test')
  const address = '0x80C8aE18e715fcf8531344b505646708FAb4C285'
  vault = { address, owner: owner.address, key: expandKey(publicKey, algorithm), version: 3, keyVersion: 2n }
})

describe('the messages of version 3', () => {
  test('say what a payment does', () => {
    const payment = operation(encodeCalls([{ to: other.address, value: parseEther('0.01') }]))
    const message = messageToSign(vault, payment)
    expect(message).toMatchObject({
      domain: { name: 'PQ Vault', version: '3', chainId: 11155111, verifyingContract: vault.address },
      primaryType: 'Payment',
    })
    // In this order, because a wallet shows it from the top. The fee is rounded up.
    expect(Object.entries(message.message)).toEqual([
      ['amount', '0.01 ETH'],
      ['to', other.address],
      ['maxFee', '0.003828 ETH'],
      ['keyVersion', '2'],
      ['userOpHash', hashOperation(payment)],
    ])
    expect(JSON.parse(JSON.stringify(message))).toEqual(message)
    expect(hashToSign(vault, payment)).toBe(hashTypedData(message as unknown as TypedDataDefinition))
  })

  test('list every call, with its data', () => {
    const call = { to: other.address, value: 0n, data: '0xa9059cbb' } as const
    expect(messageToSign(vault, operation(encodeCalls([call])))).toMatchObject({
      primaryType: 'ContractCall',
      message: { to: other.address, amount: '0 ETH', data: '0xa9059cbb' },
    })
    expect(messageToSign(vault, operation(encodeCalls([call, { to: owner.address, value: 1n }])))).toMatchObject({
      primaryType: 'Batch',
      message: {
        calls: [{ data: '0xa9059cbb' }, { to: owner.address, amount: '0.000000000000000001 ETH', data: '0x' }],
      },
    })
  })

  test('name the new key and the new owner', async () => {
    const { publicKey } = await createPqSignerKey(flask, 'Falcon-512', 'next')
    const key = expandKey(publicKey, 'Falcon-512')
    const message = newKeyMessage(vault, key)
    expect(message.message).toEqual({ algorithm: 'Falcon-512', keyId: flask.keys[1]?.keyId, keyVersion: '2' })
    const callData = encodeKeyChange(vault, key, await signMessageWithPqSigner(flask, { message, key }))
    expect(decodeVaultChange(callData)).toEqual({ algorithm: 'Falcon-512' })
    expect(messageToSign(vault, operation(callData))).toMatchObject({
      primaryType: 'ChangeAlgorithm',
      message: { newAlgorithm: 'Falcon-512', newKeyId: pqKeyLabelId(key.raw) },
    })
    const change = encodeFunctionData({ abi: vaultV3Abi, functionName: 'changeOwner', args: [other.address, '0x'] })
    expect(decodeVaultChange(change)).toEqual({ newOwner: other.address })
    expect(messageToSign(vault, operation(change)).message).toMatchObject({ newOwner: other.address })
  })

  test('are different for another vault and after a change of a key', () => {
    const hashes = [vault, { ...vault, keyVersion: 3n }, { ...vault, address: other.address }].flatMap((signing) => [
      hashMessage712(newOwnerMessage(signing, other.address)),
      hashMessage712(newKeyMessage(signing, vault.key)),
    ])
    expect(new Set(hashes).size).toBe(hashes.length)
  })

  test('do not exist for any other call', () => {
    for (const callData of ['0x', '0xdeadbeef', '0xb61d27f6'] as const)
      expect(() => messageToSign(vault, operation(callData))).toThrow('no message')
    expect(decodeVaultChange(encodeCalls([{ to: other.address }]))).toBeUndefined()
  })
})

test('versions 1 and 2 keep signing the operation itself', () => {
  const payment = operation(encodeCalls([{ to: other.address, value: 1n }]))
  for (const version of [1, 2] as const) expect(hashToSign({ ...vault, version }, payment)).toBe(hashOperation(payment))
})

test('refuses an answer from PQ Signer for another message', async () => {
  const message = newKeyMessage(vault, vault.key)
  const { request } = flask
  flask.request = async (call) => {
    const answer = await request.call(flask, call)
    const { request: inner } = (call.params ?? {}) as { request?: { method: string } }
    return inner?.method === 'pq_signTypedData' ? { ...(answer as object), hash: `0x${'00'.repeat(32)}` } : answer
  }
  await expect(signMessageWithPqSigner(flask, { message, key: vault.key })).rejects.toMatchObject({
    code: 'SNAP_BAD_RESPONSE',
  })
})

test('a refused signature has the size of a real one and another key', () => {
  const signature = refusedSignature(vault.key)
  expect(signature).not.toContain(vault.key.expanded.slice(2))
  expect(signature).toContain(vault.key.expanded.slice(4))
})
