// The library end to end: create a vault, sign twice, submit through Alto and read the result, on a local fork of
// Sepolia with amsterdam rules. The wallet is a MOCK. The Snap bundle, the contracts and the bundler are real.
import { bytesToHex, getAddress, http, parseEther } from 'viem'
import { type BundlerClient, createBundlerClient } from 'viem/account-abstraction'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { type LocalNetwork, startLocalNetwork, VERIFIER } from '../../../../contracts/test/integration/local-network.ts'
import {
  checkHash,
  createSnapKey,
  createVaultTransaction,
  type Deployment,
  decodeSignature,
  encodeSignature,
  openVault,
  prepareOperation,
  signOperation,
  submitOperation,
  type Vault,
  verifyMldsaOnChain,
  waitForOperation,
} from '../../src/index.ts'
import { MockMetaMask } from '../mock-wallet.ts'
import { flipBit } from '../test-keys.ts'

let network: LocalNetwork
let bundler: BundlerClient
let deployment: Deployment
let provider: MockMetaMask
let vault: Vault

const newAddress = () => privateKeyToAccount(generatePrivateKey()).address

beforeAll(async () => {
  network = await startLocalNetwork()
  bundler = createBundlerClient({ chain: sepolia, transport: http(network.bundlerUrl), pollingInterval: 100 })
  const { account } = await network.fundedAccount()
  deployment = { factory: (await network.deployFactory(account)).address, verifier: VERIFIER }
  provider = new MockMetaMask(account)
  const { publicKey } = await createSnapKey(provider, 'test vault')
  const keys = { owner: account.address, publicKey }

  await expect(openVault(network.client, deployment, keys)).rejects.toMatchObject({ code: 'VAULT_NOT_FOUND' })
  await network.send(account, createVaultTransaction(deployment, keys))
  vault = await openVault(network.client, deployment, keys)
  await network.send(account, { to: vault.address, value: parseEther('0.1') })
}, 120_000)

afterAll(() => network?.stop())

const prepare = (to: `0x${string}`, value: bigint) =>
  prepareOperation({ client: network.client, bundler, vault, calls: [{ to, value }] })
const sign = (prepared: Awaited<ReturnType<typeof prepare>>) =>
  signOperation({ client: network.client, provider, vault, prepared })
const submit = (signed: Awaited<ReturnType<typeof sign>>) =>
  submitOperation({ client: network.client, bundler, vault, signed })

describe('a hybrid operation', () => {
  test.each([
    ['a new address', newAddress()],
    ['the owner', undefined],
  ])('pays %s', async (_, to = vault.owner) => {
    const { client } = network
    const before = await client.getBalance({ address: to })
    const steps: string[] = []
    const prepared = await prepare(to, parseEther('0.001'))
    const signed = await signOperation({ client, provider, vault, prepared, onStep: (step) => steps.push(step) })
    expect(steps).toEqual(['ecdsa', 'mldsa'])

    const hash = await submit(signed)
    const result = await waitForOperation({ client, bundler, vault, hash, timeout: 30_000 })
    expect(await client.getBalance({ address: to })).toBe(before + parseEther('0.001'))
    expect(result.transactionGasUsed).toBeGreaterThan(2_000_000n)
    expect(result.chargedFee).toBeLessThanOrEqual(prepared.maxFee)

    await expect(submit(signed)).rejects.toMatchObject({ code: 'STALE_NONCE' })
  })

  test('is refused with a changed signature, here, by the verifier and by the vault', async () => {
    const signed = await sign(await prepare(newAddress(), 1n))
    const { ecdsa, mldsa, expandedKey } = decodeSignature(signed.signature)
    const forged = flipBit(mldsa, 100)
    const { client } = network
    const onChain = (signature: `0x${string}`) =>
      verifyMldsaOnChain(client, VERIFIER, { hash: signed.hash, mldsa: signature, expandedKey })
    expect([await onChain(mldsa), await onChain(forged)]).toEqual([true, false])
    await expect(
      submit({ ...signed, signature: encodeSignature({ ecdsa, mldsa: forged, expandedKey }) }),
    ).rejects.toMatchObject({ code: 'MLDSA_INVALID' })
  })

  test('is refused before signing when its call would fail or the vault is too poor', async () => {
    await expect(prepare(newAddress(), parseEther('5'))).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' })
    await expect(prepare(deployment.factory, 1n)).rejects.toMatchObject({ code: 'CALL_REVERTS' })
    const balance = await network.client.getBalance({ address: vault.address })
    await expect(prepare(newAddress(), balance)).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' })
  })
})

test('the local hash is the hash of the live EntryPoint for 50 random operations', async () => {
  const random = (bytes: number) => bytesToHex(crypto.getRandomValues(new Uint8Array(bytes)))
  const number = (bytes: number) => BigInt(random(bytes))
  for (let i = 0; i < 50; i++) {
    await checkHash(network.client, {
      sender: getAddress(random(20)),
      nonce: number(32),
      callData: random(i * 7),
      callGasLimit: number(16),
      verificationGasLimit: number(16),
      preVerificationGas: number(32),
      maxFeePerGas: number(16),
      maxPriorityFeePerGas: number(16),
    })
  }
})
