import { beforeEach, describe, expect, test } from 'vitest'
import {
  assertSignature,
  connectSnap,
  createSnapKey,
  expandKey,
  hashOperation,
  type PreparedOperation,
  signOperation,
  snapHashPrefix,
  type Vault,
  type VaultErrorCode,
} from '../src/index.ts'
import { mockNode } from './mock-network.ts'
import { MockMetaMask } from './mock-wallet.ts'
import { flipBit, owner, stranger } from './test-keys.ts'
import { vectors } from './vectors.ts'

const { operation, hash } = vectors.valid[1]
const prepared: PreparedOperation = { operation, hash, maxFee: 0n }
let provider: MockMetaMask
let vault: Vault

beforeEach(async () => {
  provider = new MockMetaMask(owner)
  const { publicKey } = await createSnapKey(provider, 'test vault')
  vault = { address: vectors.vault, owner: owner.address, key: expandKey(publicKey), version: 1 }
  provider.calls.length = 0
})

const sign = (hashOnChain = hash, operationToSign = prepared) =>
  signOperation({
    client: mockNode({ getUserOpHash: hashOnChain }).client,
    provider,
    vault,
    prepared: operationToSign,
  })

const METAMASK = 'eth_signTypedData_v4'
const SNAP = 'qs_signHybrid'
/** The signature requests that the user saw. */
const prompts = () => provider.calls.filter((method) => method === METAMASK || method === SNAP)

async function expectRefusal(signing: Promise<unknown>, code: VaultErrorCode, after: string[] = []) {
  await expect(signing).rejects.toMatchObject({ name: 'VaultError', code })
  expect(prompts()).toEqual(after)
}

describe('signing', () => {
  test('collects both signatures, ECDSA first, and never asks for the secret key', async () => {
    const signed = await sign()
    expect(signed).toMatchObject({ operation, hash })
    await assertSignature(hash, signed.signature, { owner: owner.address, publicKey: vault.key.raw })
    expect(provider.calls).toEqual([
      'eth_chainId',
      'eth_accounts',
      'wallet_getSnaps',
      'eth_signTypedData_v4',
      'eth_chainId',
      'eth_accounts',
      'wallet_getSnaps',
      'wallet_invokeSnap',
      'qs_listKeys',
      'wallet_invokeSnap',
      'qs_signHybrid',
    ])
  })

  test("shows the user the same hash prefix as the Snap's own dialog", async () => {
    await sign()
    expect(provider.dialogs.at(-1)).toContain(`${snapHashPrefix(hash)}...`)
  })

  test('stops when the user refuses in MetaMask', async () => {
    provider.refuse.add('eth_signTypedData_v4')
    await expectRefusal(sign(), 'USER_REJECTED', [METAMASK])
  })

  test('stops when the user refuses in the Snap', async () => {
    provider.refuse.add('qs_signHybrid')
    await expectRefusal(sign(), 'USER_REJECTED', [METAMASK, SNAP])
  })

  test('stops on another network', async () => {
    provider.chainId = 1
    await expectRefusal(sign(), 'WRONG_NETWORK')
  })

  test('stops with another account', async () => {
    provider.account = stranger
    await expectRefusal(sign(), 'WRONG_ACCOUNT')
  })

  test.each([undefined, '0.1.4', '0.1.6'])('stops without the pinned Snap version (%s)', async (version) => {
    provider.snapVersion = version
    await expectRefusal(sign(), 'SNAP_MISSING')
    await expect(
      connectSnap({ request: async (r) => (r.method === 'wallet_requestSnaps' ? {} : provider.request(r)) }),
    ).rejects.toMatchObject({ code: 'SNAP_MISSING' })
  })

  test('stops between the approvals when MetaMask changes to another network', async () => {
    const real = provider.request.bind(provider)
    provider.request = async (request) => {
      const answer = await real(request)
      if (request.method === METAMASK) provider.chainId = 1
      return answer
    }
    await expectRefusal(sign(), 'WRONG_NETWORK', [METAMASK])
  })

  test("stops when the Snap does not have the vault's key", async () => {
    vault = { ...vault, key: vectors.key }
    await expectRefusal(sign(), 'SNAP_KEY_MISSING', [METAMASK])
  })

  test('uses the right key when the Snap has several', async () => {
    await createSnapKey(provider, 'another key')
    const signed = await sign()
    await assertSignature(hash, signed.signature, { owner: owner.address, publicKey: vault.key.raw })
  })

  test('stops before the Snap when MetaMask signs with another account', async () => {
    const real = provider.request.bind(provider)
    provider.request = (request) => {
      if (request.method === 'eth_signTypedData_v4') provider.account = stranger
      return real(request)
    }
    await expectRefusal(sign(), 'ECDSA_INVALID', [METAMASK])
  })

  test('refuses a wrong ML-DSA signature from the Snap', async () => {
    const real = provider.snap
    provider.snap = async (method, params) => {
      const answer = await real(method, params)
      if (method !== 'qs_signHybrid') return answer
      const { signature, version } = answer as { signature: `0x${string}`; version: number }
      return { signature: flipBit(signature, 2000), version }
    }
    await expectRefusal(sign(), 'MLDSA_INVALID', [METAMASK, SNAP])
  })

  test('stops before both signatures when the EntryPoint computes another hash', async () => {
    await expectRefusal(sign(vectors.valid[0].hash), 'HASH_MISMATCH')
  })

  test('stops before both signatures when the operation changed after it was prepared', async () => {
    const changed = { ...operation, maxFeePerGas: operation.maxFeePerGas + 1n }
    await expectRefusal(sign(hashOperation(changed), { ...prepared, operation: changed }), 'HASH_MISMATCH')
  })

  test('passes on an error that is not a refusal', async () => {
    provider.snap = async () => {
      throw new Error('the Snap crashed')
    }
    await expect(sign()).rejects.toThrow('the Snap crashed')
  })
})
