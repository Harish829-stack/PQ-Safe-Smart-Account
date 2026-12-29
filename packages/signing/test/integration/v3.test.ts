// Version 3 end to end: its own contracts with the live verifiers on a local fork of Sepolia, and the real bundler. The
// wallet is a MOCK. One vault pays with each algorithm, changes its key and its owner, and keeps its address.
import { execFile } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { type Address, type Hash, type Hex, http, parseEther } from 'viem'
import { type BundlerClient, createBundlerClient, entryPoint09Abi } from 'viem/account-abstraction'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  ENTRY_POINT,
  type LocalNetwork,
  startLocalNetwork,
} from '../../../../contracts/test/integration/local-network.ts'
import { readContractsV2 } from '../../scripts/deployments.ts'
import {
  ALGORITHM_NAMES,
  type AlgorithmName,
  type Call,
  createPqSignerKey,
  createVaultV3Transaction,
  encodeKeyChange,
  encodeOwnerChange,
  expandKey,
  findVaultsV3,
  getNewKeyMessage,
  getNewOwnerMessage,
  type KnownContractsV2,
  openVaultV3,
  type PreparedOperation,
  type PqSignerKey,
  predictVaultV3,
  prepareOperation,
  proveOperationV3,
  readTransaction,
  readVaultVersion,
  signMessageWithPqSigner,
  signOperation,
  signWithMetaMask,
  submitOperation,
  tryToForge,
  type Vault,
  waitForOperation,
} from '../../src/index.ts'
import { MockFlask } from '../mock-flask.ts'
import { flipBit } from '../test-keys.ts'

let network: LocalNetwork
let bundler: BundlerClient
let contracts: KnownContractsV2
let provider: MockFlask
let firstKey: PqSignerKey
let vault: Vault
const payments = new Map<AlgorithmName, Hash>()
const firstOwner = privateKeyToAccount(generatePrivateKey())
const secondOwner = privateKeyToAccount(generatePrivateKey())

const newAddress = () => privateKeyToAccount(generatePrivateKey()).address
const deployment = () => ({
  factory: contracts.factory,
  verifiers: Object.fromEntries(
    Object.entries(contracts.verifiers).map(([name, { address }]) => [name, address]),
  ) as Record<AlgorithmName, Address>,
})
const reopen = () => openVaultV3(network.client, deployment(), vault.address, provider.keys)

type What = { calls: readonly [Call, ...Call[]] } | { callData: Hex }
const prepare = (what: What) => prepareOperation({ client: network.client, bundler, vault, ...what })
async function send(prepared: PreparedOperation) {
  const { client } = network
  const signed = await signOperation({ client, provider, vault, prepared })
  const hash = await submitOperation({ client, bundler, vault, signed })
  return waitForOperation({ client, bundler, vault, hash, timeout: 30_000 })
}
const run = async (what: What) => send(await prepare(what))
const pay = (to: Address) => run({ calls: [{ to, value: parseEther('0.001') }] })

async function changeTo(algorithm: AlgorithmName) {
  const created = await createPqSignerKey(provider, algorithm, `${algorithm} ${provider.keys.length}`)
  const key = expandKey(created.publicKey, algorithm)
  const message = await getNewKeyMessage(network.client, vault, key)
  const signature = await signMessageWithPqSigner(provider, { message, key })
  expect(() => encodeKeyChange(vault, key, flipBit(signature, 400))).toThrow('did not sign')
  const result = await run({ callData: encodeKeyChange(vault, key, signature) })
  vault = await reopen()
  return result
}

async function prove(hash: Hash) {
  const transaction = await readTransaction(network.client, hash)
  const [operation] = transaction.operations
  if (!operation) throw new Error('no operation')
  return { operation, proof: await proveOperationV3(network.client, contracts, transaction, operation) }
}

beforeAll(async () => {
  network = await startLocalNetwork()
  bundler = createBundlerClient({ chain: sepolia, transport: http(network.bundlerUrl), pollingInterval: 100 })
  const { account: deployer } = await network.fundedAccount()
  await network.node.setBalance({ address: firstOwner.address, value: parseEther('100') })
  const { verifiers } = readContractsV2()
  const { address: factory } = await network.deployFactoryV3(deployer)
  contracts = { factory, verifiers, fromBlock: await network.client.getBlockNumber() }
  provider = new MockFlask(firstOwner)
  firstKey = await createPqSignerKey(provider, ALGORITHM_NAMES[0] as AlgorithmName, 'first')
  const { client } = network
  const address = await predictVaultV3(client, deployment(), firstOwner.address, firstKey)
  await expect(openVaultV3(client, deployment(), address, [firstKey])).rejects.toMatchObject({
    code: 'VAULT_NOT_FOUND',
  })
  await network.send(firstOwner, createVaultV3Transaction(deployment(), firstOwner.address, firstKey))
  vault = await openVaultV3(client, deployment(), address, provider.keys)
  await network.send(firstOwner, { to: vault.address, value: parseEther('50') })
}, 120_000)

afterAll(() => network?.stop())

describe('a vault that changes both of its keys', () => {
  test.each(ALGORITHM_NAMES)('pays with %s, and the wallets show the payment', async (algorithm) => {
    const { address } = vault
    if (vault.key.algorithm !== algorithm) await changeTo(algorithm)
    expect(vault).toMatchObject({ address, version: 3, key: { algorithm } })
    provider.shown.length = 0
    const to = newAddress()
    const { transactionHash } = await pay(to)
    expect(await network.client.getBalance({ address: to })).toBe(parseEther('0.001'))
    payments.set(algorithm, transactionHash)
    // Both wallets got the same words, and neither a bare hash.
    expect(provider.shown).toHaveLength(2)
    expect(provider.shown[0]).toMatchObject({
      primaryType: 'Payment',
      message: { amount: '0.001 ETH', to, keyVersion: String(vault.keyVersion) },
    })
    expect(provider.shown[1]?.message).toEqual(provider.shown[0]?.message)
    expect(provider.calls).not.toContain('pq_signHash')
  })

  test('changes back to ML-DSA-65, and to another key of the same algorithm', async () => {
    await changeTo('ML-DSA-65')
    const { id } = vault.key
    await expect(getNewKeyMessage(network.client, vault, vault.key)).rejects.toMatchObject({ code: 'SAME_KEY' })
    provider.shown.length = 0
    const { transactionHash } = await changeTo('ML-DSA-65')
    expect(provider.shown.map(({ primaryType }) => primaryType)).toEqual([
      'BecomeVaultKey',
      'ChangeAlgorithm',
      'ChangeAlgorithm',
    ])
    expect(vault.key.id).not.toBe(id)
    // A change is signed by the key before it.
    const { proof } = await prove(transactionHash)
    expect(proof).toMatchObject({ isProven: true, key: { pqKeyId: id, isChanged: true } })
  })

  test('pays several calls at once, and calls contracts', async () => {
    const [a, b] = [newAddress(), newAddress()]
    provider.shown.length = 0
    const data: Hex = `0xb760faf9${b.slice(2).toLowerCase().padStart(64, '0')}` // depositTo(address)
    await run({
      calls: [
        { to: a, value: 1n },
        { to: ENTRY_POINT, value: 5n, data },
      ],
    })
    await run({ calls: [{ to: ENTRY_POINT, value: 2n, data }] })
    expect(await network.client.getBalance({ address: a })).toBe(1n)
    const deposit = { address: ENTRY_POINT, abi: entryPoint09Abi, functionName: 'balanceOf', args: [b] } as const
    expect(await network.client.readContract(deposit)).toBe(7n)
    expect(provider.shown.map(({ primaryType }) => primaryType)).toEqual([
      'Batch',
      'Batch',
      'ContractCall',
      'ContractCall',
    ])
  })

  test('changes its owner, and the old owner can do nothing more', async () => {
    const { client } = network
    const before = vault
    // The payment was approved by both keys before the change, and never sent.
    const stale = await prepare({ calls: [{ to: newAddress(), value: 1n }] })
    const signedBefore = await signOperation({ client, provider, vault, prepared: stale })

    await expect(getNewOwnerMessage(client, vault, firstOwner.address)).rejects.toMatchObject({ code: 'SAME_KEY' })
    const message = await getNewOwnerMessage(client, vault, secondOwner.address)
    provider.accounts.push(secondOwner)
    const signature = await signWithMetaMask(provider, secondOwner.address, message)
    await expect(encodeOwnerChange(vault, newAddress(), signature)).rejects.toMatchObject({ code: 'ECDSA_INVALID' })
    const callData = await encodeOwnerChange(vault, secondOwner.address, signature)
    const { transactionHash } = await run({ callData })

    vault = await reopen()
    expect(vault).toMatchObject({ address: before.address, owner: secondOwner.address, key: before.key })
    expect(vault.keyVersion).toBe((before.keyVersion ?? 0n) + 1n)
    await expect(submitOperation({ client, bundler, vault: before, signed: signedBefore })).rejects.toThrow()

    // The first owner approved the change, and the second owner approves what follows.
    expect((await prove(transactionHash)).proof).toMatchObject({ isProven: true })
    const { proof } = await prove((await pay(newAddress())).transactionHash)
    expect(proof.checks.filter(({ status }) => status !== 'pass')).toEqual([])
    expect(proof.checks[6]?.values).toContainEqual(['Owner of the vault then, from its events', secondOwner.address])

    // As the first owner, the app would now sign something that the vault refuses, so it stops before.
    const wrong: Vault = { ...before, keyVersion: vault.keyVersion as bigint }
    const prepared = await prepareOperation({ client, bundler, vault: wrong, calls: [{ to: newAddress(), value: 1n }] })
    const signed = await signOperation({ client, provider, vault: wrong, prepared })
    await expect(submitOperation({ client, bundler, vault: wrong, signed })).rejects.toMatchObject({
      code: 'SIMULATION_FAILED',
    })
  })

  test('is found by its first keys, and by its address after a change of the owner', async () => {
    const { client } = network
    const found = { address: vault.address, owner: secondOwner.address }
    expect(await findVaultsV3(client, deployment(), firstOwner.address, provider.keys)).toEqual([
      { ...found, firstKey: provider.keys[0] },
    ])
    expect(await findVaultsV3(client, deployment(), secondOwner.address, provider.keys)).toEqual([])
    const known = [vault.address, newAddress(), contracts.factory]
    expect(await findVaultsV3(client, deployment(), secondOwner.address, provider.keys, known)).toEqual([found])
    expect(await readVaultVersion(client, vault.address)).toBe(3)
  })

  test('does not open without its current key, or when another contract made it', async () => {
    const { client } = network
    await expect(openVaultV3(client, deployment(), vault.address, [firstKey])).rejects.toMatchObject({
      code: 'SNAP_KEY_MISSING',
    })
    await expect(openVaultV3(client, deployment(), contracts.factory, provider.keys)).rejects.toMatchObject({
      code: 'VAULT_NOT_FOUND',
    })
  })

  test.each(ALGORITHM_NAMES)('has a proof for its old payment with %s', async (algorithm) => {
    const { proof, operation } = await prove(payments.get(algorithm) as Hash)
    expect(proof.checks.filter(({ status }) => status !== 'pass')).toEqual([])
    expect(proof).toMatchObject({
      isProven: true,
      key: { algorithm, isChanged: algorithm !== 'ML-DSA-44' },
      message: { primaryType: 'Payment', message: { amount: '0.001 ETH' } },
    })
    // Its keys have changed since, so only the verifier can still say whether the old signature is valid.
    const { signedHash } = proof
    const used = { verifier: contracts.verifiers[algorithm].address, signedHash }
    const forgery = await tryToForge(network.client, used, operation)
    expect(forgery).toMatchObject({ isAsExpected: true, hasNewKey: true })
    expect(forgery.attempts).toHaveLength(2)
  })

  test('has a proof on the command line too', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'pq-vault-')), 'v3.json')
    writeFileSync(file, JSON.stringify({ factory: { address: contracts.factory, block: Number(contracts.fromBlock) } }))
    const { rpcUrl: url } = network
    const script = new URL('../../scripts/verify-tx.ts', import.meta.url).pathname
    const prove = (...args: string[]) =>
      promisify(execFile)(process.execPath, [script, payments.get('Falcon-512') as string, ...args], {
        env: { ...process.env, DEPLOYMENT_V3_FILE: file, SEPOLIA_RPC_URL: url, SEPOLIA_RPC_FALLBACK_URL: url },
      })
    const { stdout } = await prove()
    expect(stdout).toContain('Algorithm Falcon-512, vault version 3')
    expect(stdout).toContain('Signed    Payment {"amount":"0.001 ETH"')
    expect(stdout).toContain('PROVEN: the vault checked both signatures')
    await expect(prove('--tamper')).rejects.toMatchObject({ code: 1 })
  })

  test('refuses a forged signature with the current keys', async () => {
    const { transactionHash } = await pay(newAddress())
    const { operation, proof } = await prove(transactionHash)
    const verifier = contracts.verifiers[vault.key.algorithm].address
    const forgery = await tryToForge(network.client, { verifier, signedHash: proof.signedHash }, operation)
    expect(forgery).toMatchObject({ isAsExpected: true, hasNewKey: false })
    expect(forgery.attempts).toHaveLength(4)
  })
})
