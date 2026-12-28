// The proof against real contracts on a local fork of Sepolia: a genuine payment, and contracts that only pretend.
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Address, bytesToHex, concat, encodeFunctionData, type Hash, type Hex, parseEther, toHex } from 'viem'
import { entryPoint09Abi, type PackedUserOperation } from 'viem/account-abstraction'
import { generatePrivateKey, type PrivateKeyAccount, privateKeyToAccount } from 'viem/accounts'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  type LocalNetwork,
  readArtifact,
  startLocalNetwork,
  VERIFIER,
  VERIFIER_CODE_HASH,
} from '../../../../contracts/test/integration/local-network.ts'
import {
  createSnapKey,
  createVaultTransaction,
  ENTRY_POINT,
  hashPackedOperation,
  type KnownContracts,
  openVault,
  proveOperation,
  readTransaction,
  type SignedOperation,
  signOperation,
  tryToForge,
  type Vault,
} from '../../src/index.ts'
import { firstPayment, handleOps, signWithNothing } from '../direct-operations.ts'
import { MockMetaMask } from '../mock-wallet.ts'

let network: LocalNetwork
let contracts: KnownContracts
let provider: MockMetaMask
let account: PrivateKeyAccount
let vault: Vault
let genuine: SignedOperation

const recipient = privateKeyToAccount(generatePrivateKey()).address
const signFor = (address: Address) =>
  signOperation({
    client: network.client,
    provider,
    vault: { ...vault, address },
    prepared: firstPayment(address, recipient),
  })
async function deployFunded(contract: string, args: readonly unknown[]) {
  const { address } = await network.deploy(account, contract, args)
  await network.node.setBalance({ address, value: parseEther('1') })
  return address
}
const send = async (...operations: SignedOperation[]) =>
  (await network.send(account, handleOps(operations, account.address))).transactionHash

async function prove(hash: Hash) {
  const transaction = await readTransaction(network.client, hash)
  const proofs = await Promise.all(
    transaction.operations.map(async (operation) => {
      const { checks, isProven } = await proveOperation(network.client, contracts, transaction, operation)
      const failed = checks.flatMap(({ status }, index) => (status === 'pass' ? [] : [`${index + 1} ${status}`]))
      return { sender: operation.packed.sender, failed, isProven }
    }),
  )
  return { transaction, proofs }
}

beforeAll(async () => {
  network = await startLocalNetwork()
  account = (await network.fundedAccount()).account
  const { address: factory } = await network.deployFactory(account)
  contracts = {
    factory,
    verifier: VERIFIER,
    verifierCodeHash: VERIFIER_CODE_HASH,
    fromBlock: await network.client.getBlockNumber(),
  }
  provider = new MockMetaMask(account)
  const { publicKey } = await createSnapKey(provider, 'test vault')
  const keys = { owner: account.address, publicKey }
  await network.send(account, createVaultTransaction(contracts, keys))
  vault = await openVault(network.client, contracts, keys)
  await network.node.setBalance({ address: vault.address, value: parseEther('1') })
  genuine = await signFor(vault.address)
}, 120_000)

afterAll(() => network?.stop())

describe('what passes and what does not', () => {
  test('a genuine payment, next to a contract that only pretends', async () => {
    const fake = await deployFunded('FakeVault', [vault.address])
    const pretended = signWithNothing(firstPayment(fake, recipient), vault)
    const { proofs, transaction } = await prove(await send(pretended, genuine))
    expect(proofs).toEqual([
      { sender: fake, failed: ['4 fail', '5 fail', '6 fail', '7 fail', '8 fail'], isProven: false },
      { sender: vault.address, failed: [], isProven: true },
    ])
    expect(transaction.impostors).toEqual([])
    const real = transaction.operations[1] as never
    expect(await tryToForge(network.client, contracts, real)).toMatchObject({ isAsExpected: true })
  })

  test('a contract that pretends, with two valid signatures that it never checked', async () => {
    const fake = await deployFunded('FakeVault', [vault.address])
    const { proofs, transaction } = await prove(await send(await signFor(fake)))
    expect(proofs).toEqual([{ sender: fake, failed: ['4 fail', '5 fail', '8 fail'], isProven: false }])
    // It accepts a forged signature as well.
    const forgery = await tryToForge(network.client, contracts, transaction.operations[0] as never)
    expect(forgery.isAsExpected).toBe(false)
  })

  test('a copy of the vault that the known factory did not create', async () => {
    const copy = await deployFunded('PQVault', [ENTRY_POINT, vault.owner, vault.key.id, VERIFIER])
    const { proofs } = await prove(await send(await signFor(copy)))
    expect(proofs).toEqual([{ sender: copy, failed: ['4 fail', '5 fail', '8 fail'], isProven: false }])
  })

  test('an event without an operation', async () => {
    const { address: fake } = await network.deploy(account, 'FakeVault', [vault.address])
    const data = encodeFunctionData({
      abi: readArtifact('FakeVault').abi,
      functionName: 'pretend',
      args: [genuine.hash, genuine.signature],
    })
    const { transactionHash } = await network.send(account, { to: fake, data })
    const { proofs, transaction } = await prove(transactionHash)
    expect(proofs).toEqual([])
    expect(transaction.impostors).toEqual([fake])
  })
})

describe('pnpm verify:tx', () => {
  function run(...args: string[]) {
    const file = join(mkdtempSync(join(tmpdir(), 'pq-vault-proof-')), 'deployment.json')
    const deployment = {
      factory: { address: contracts.factory, block: Number(contracts.fromBlock) },
      mldsa65Verifier: { address: VERIFIER, codeHash: VERIFIER_CODE_HASH },
    }
    writeFileSync(file, JSON.stringify(deployment))
    const { rpcUrl } = network
    const env = { ...process.env, DEPLOYMENT_FILE: file, SEPOLIA_RPC_URL: rpcUrl, SEPOLIA_RPC_FALLBACK_URL: rpcUrl }
    const script = new URL('../../scripts/verify-tx.ts', import.meta.url).pathname
    const child = spawn(process.execPath, [script, ...args], { env })
    let output = ''
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (chunk) => {
        output += chunk
      })
    return new Promise<{ code: number | null; output: string }>((resolve) => {
      child.on('close', (code) => resolve({ code, output }))
    })
  }

  test('says yes to a genuine payment, and no to a changed or a fake one', async () => {
    const owner = (await network.fundedAccount()).account
    const wallet = new MockMetaMask(owner)
    const keys = { owner: owner.address, publicKey: (await createSnapKey(wallet, 'second vault')).publicKey }
    await network.send(owner, createVaultTransaction(contracts, keys))
    const second = await openVault(network.client, contracts, keys)
    await network.node.setBalance({ address: second.address, value: parseEther('1') })
    const prepared = firstPayment(second.address, recipient)
    const signed = await signOperation({ client: network.client, provider: wallet, vault: second, prepared })
    const hash = await send(signed)
    const fake = await deployFunded('FakeVault', [vault.address])
    const fakeHash = await send(signWithNothing(firstPayment(fake, recipient), vault))

    const [yes, tampered, no, unknown, wrong] = await Promise.all([
      run(hash),
      run(hash, '--tamper'),
      run(fakeHash),
      run(toHex(1, { size: 32 })),
      run('0x1234'),
    ])
    expect(yes.output).toContain('PROVEN: the vault checked both signatures')
    expect(yes.output).not.toMatch(/FAIL|NOT/)
    expect(yes.output.match(/^PASS/gm)).toHaveLength(12)
    expect(yes.code).toBe(0)
    expect(tampered.output.match(/^FAIL +\d/gm)?.map((line) => line.at(-1))).toEqual(['2', '5', '6'])
    expect(tampered.output).toContain('NOT PROVEN')
    expect(tampered.code).toBe(1)
    expect(no.output).toContain('NOT PROVEN')
    expect(no.code).toBe(1)
    expect(unknown.output).toContain('no finished transaction')
    expect(unknown.code).toBe(2)
    expect(wrong.output).toContain('Usage')
    expect(wrong.code).toBe(2)
    for (const { output } of [yes, tampered, no, unknown, wrong]) expect(output).not.toContain(network.rpcUrl)
  })
})

test('the local hash is the hash of the live EntryPoint, also with a paymaster and its signature', async () => {
  const random = (bytes: number) => bytesToHex(crypto.getRandomValues(new Uint8Array(bytes)))
  const mark = '0x22e325a297439656'
  const paymasters: Hex[] = [
    '0x',
    random(52),
    random(100),
    concat([random(52), random(65), toHex(65, { size: 2 }), mark]),
    concat([random(60), random(300), toHex(300, { size: 2 }), mark]),
  ]
  for (const paymasterAndData of paymasters) {
    const packed: PackedUserOperation = {
      sender: vault.address,
      nonce: BigInt(random(32)),
      initCode: random(40),
      callData: random(77),
      accountGasLimits: random(32),
      preVerificationGas: BigInt(random(32)),
      gasFees: random(32),
      paymasterAndData,
      signature: random(10),
    }
    const onChain = await network.client.readContract({
      address: ENTRY_POINT,
      abi: entryPoint09Abi,
      functionName: 'getUserOpHash',
      args: [packed],
    })
    expect(hashPackedOperation(packed)).toBe(onChain)
  }
})
