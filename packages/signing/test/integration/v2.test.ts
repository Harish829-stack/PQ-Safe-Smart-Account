// Version 2 end to end: the live factory and its four verifiers on a local fork of Sepolia, with the real bundler. The
// wallet is a MOCK. One vault pays with each algorithm, and changes from one to the next.
import { execFile } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { type Hash, http, parseEther } from 'viem'
import { type BundlerClient, createBundlerClient } from 'viem/account-abstraction'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { type LocalNetwork, readJson, startLocalNetwork } from '../../../../contracts/test/integration/local-network.ts'
import { readContractsV2 } from '../../scripts/deployments.ts'
import {
  ALGORITHM_NAMES,
  type AlgorithmName,
  createPqSignerKey,
  createVaultV2Transaction,
  encodeChange,
  expandKey,
  findVaultsV2,
  getChangeHash,
  type KnownContractsV2,
  openVaultV2,
  type PqSignerKey,
  prepareOperation,
  proveOperationV2,
  readTransaction,
  readVaultVersion,
  signOperation,
  signWithPqSigner,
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
/** The transaction of each algorithm's payment. */
const payments = new Map<AlgorithmName, Hash>()

const newAddress = () => privateKeyToAccount(generatePrivateKey()).address
const deployment = () => ({
  factory: contracts.factory,
  verifiers: Object.fromEntries(
    Object.entries(contracts.verifiers).map(([name, { address }]) => [name, address]),
  ) as Record<AlgorithmName, `0x${string}`>,
})
const open = () => openVaultV2(network.client, deployment(), provider.account.address, firstKey, provider.keys)

type What = Pick<Parameters<typeof prepareOperation>[0] & { calls: never }, 'calls'> | { callData: `0x${string}` }
async function run(what: What) {
  const { client } = network
  const prepared = await prepareOperation({ client, bundler, vault, ...what } as never)
  const signed = await signOperation({ client, provider, vault, prepared })
  const hash = await submitOperation({ client, bundler, vault, signed })
  return waitForOperation({ client, bundler, vault, hash, timeout: 30_000 })
}
const pay = (to: `0x${string}`) => run({ calls: [{ to, value: parseEther('0.001') }] } as never)

async function changeTo(algorithm: AlgorithmName) {
  const { client } = network
  const created = await createPqSignerKey(provider, algorithm, `${algorithm} ${provider.keys.length}`)
  const key = expandKey(created.publicKey, algorithm)
  const changeHash = await getChangeHash(client, vault, key)
  const signature = await signWithPqSigner(provider, { hash: changeHash, key })
  expect(() => encodeChange(key, changeHash, flipBit(signature, 400))).toThrow('did not sign')
  const result = await run({ callData: encodeChange(key, changeHash, signature) })
  vault = await open()
  return result
}

async function prove(hash: Hash) {
  const transaction = await readTransaction(network.client, hash)
  const [operation] = transaction.operations
  if (!operation) throw new Error('no operation')
  return { operation, proof: await proveOperationV2(network.client, contracts, transaction, operation) }
}

beforeAll(async () => {
  network = await startLocalNetwork()
  bundler = createBundlerClient({ chain: sepolia, transport: http(network.bundlerUrl), pollingInterval: 100 })
  contracts = { ...readContractsV2(), fromBlock: await network.client.getBlockNumber() }
  const { account } = await network.fundedAccount()
  provider = new MockFlask(account)
  firstKey = await createPqSignerKey(provider, ALGORITHM_NAMES[0] as AlgorithmName, 'first')
  await expect(open()).rejects.toMatchObject({ code: 'VAULT_NOT_FOUND' })
  await network.send(account, createVaultV2Transaction(deployment(), account.address, firstKey))
  vault = await open()
  await network.send(account, { to: vault.address, value: parseEther('5') })
}, 120_000)

afterAll(() => network?.stop())

describe('a vault that changes its algorithm', () => {
  test.each(ALGORITHM_NAMES)('pays with %s', async (algorithm) => {
    const { address } = vault
    if (vault.key.algorithm !== algorithm) await changeTo(algorithm)
    expect(vault).toMatchObject({ address, version: 2, key: { algorithm } })
    const to = newAddress()
    const { transactionHash } = await pay(to)
    expect(await network.client.getBalance({ address: to })).toBe(parseEther('0.001'))
    payments.set(algorithm, transactionHash)
  })

  test('changes back to ML-DSA-65, and to another key of the same algorithm', async () => {
    await changeTo('ML-DSA-65')
    const { id } = vault.key
    await expect(getChangeHash(network.client, vault, vault.key)).rejects.toMatchObject({ code: 'SAME_KEY' })
    const { transactionHash } = await changeTo('ML-DSA-65')
    expect(vault.key.id).not.toBe(id)
    // A change is signed by the key before it.
    const { proof } = await prove(transactionHash)
    expect(proof).toMatchObject({ isProven: true, key: { pqKeyId: id, isChanged: true } })
  })

  test('is found again by its first key', async () => {
    expect(await findVaultsV2(network.client, deployment(), vault.owner, provider.keys)).toEqual([
      { firstKey: provider.keys[0], address: vault.address },
    ])
    expect(await readVaultVersion(network.client, vault.address)).toBe(2)
    expect(await readVaultVersion(network.client, contracts.factory)).toBe(1)
  })

  test('does not open without its current key', async () => {
    await expect(openVaultV2(network.client, deployment(), vault.owner, firstKey, [firstKey])).rejects.toMatchObject({
      code: 'SNAP_KEY_MISSING',
    })
  })

  test.each(ALGORITHM_NAMES)('has a proof for its old payment with %s', async (algorithm) => {
    const { proof, operation } = await prove(payments.get(algorithm) as Hash)
    expect(proof.checks.filter(({ status }) => status !== 'pass')).toEqual([])
    expect(proof).toMatchObject({ isProven: true, key: { algorithm, isChanged: algorithm !== 'ML-DSA-44' } })
    // It has another key now, so only the verifier can still say whether the old signature is valid.
    const forgery = await tryToForge(network.client, { verifier: contracts.verifiers[algorithm].address }, operation)
    expect(forgery).toMatchObject({ isAsExpected: true, hasNewKey: true })
    expect(forgery.attempts).toHaveLength(2)
  })

  test('has a proof on the command line too', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'pq-vault-')), 'v2.json')
    const live = readJson('deployments/sepolia-v2.json')
    writeFileSync(file, JSON.stringify({ ...live, factory: { ...live.factory, block: Number(contracts.fromBlock) } }))
    const { rpcUrl: url } = network
    const script = new URL('../../scripts/verify-tx.ts', import.meta.url).pathname
    const prove = (...args: string[]) =>
      promisify(execFile)(process.execPath, [script, payments.get('Falcon-512') as string, ...args], {
        env: { ...process.env, DEPLOYMENT_V2_FILE: file, SEPOLIA_RPC_URL: url, SEPOLIA_RPC_FALLBACK_URL: url },
      })
    const { stdout } = await prove()
    expect(stdout).toContain('Algorithm Falcon-512, vault version 2')
    expect(stdout).toContain('PROVEN: the vault checked both signatures')
    await expect(prove('--tamper')).rejects.toMatchObject({ code: 1 })
  })

  test('refuses a forged signature with the current key', async () => {
    const { transactionHash } = await pay(newAddress())
    const { operation } = await prove(transactionHash)
    const verifier = contracts.verifiers[vault.key.algorithm].address
    const forgery = await tryToForge(network.client, { verifier }, operation)
    expect(forgery).toMatchObject({ isAsExpected: true, hasNewKey: false })
    expect(forgery.attempts).toHaveLength(4)
  })
})
