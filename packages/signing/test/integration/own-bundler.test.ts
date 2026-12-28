// scripts/bundler.sh, the way out when no hosted bundler takes the operations: it runs Alto with a keystore account on a
// local fork of Sepolia, and one payment goes through it. The wallet is a MOCK and the keystore is made for this run.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Hex, http, parseEther } from 'viem'
import { createBundlerClient } from 'viem/account-abstraction'
import { generatePrivateKey, type PrivateKeyAccount, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type LocalNetwork, startLocalNetwork, VERIFIER } from '../../../../contracts/test/integration/local-network.ts'
import {
  createSnapKey,
  createVaultTransaction,
  openVault,
  prepareOperation,
  signOperation,
  submitOperation,
  waitForOperation,
} from '../../src/index.ts'
import { MockMetaMask } from '../mock-wallet.ts'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const PORT = 14337
const PASSWORD = 'test only'
const home = mkdtempSync(join(tmpdir(), 'pq-vault-keystore-'))
const scripts: ChildProcess[] = []
let network: LocalNetwork

/** Puts a new account into a keystore of its own. */
function keystore(name: string): PrivateKeyAccount & { key: Hex } {
  const key = generatePrivateKey()
  const args = ['wallet', 'import', name, '--private-key', key, '--unsafe-password', PASSWORD]
  execFileSync('cast', args, { env: { ...process.env, HOME: home }, stdio: 'ignore' })
  return { ...privateKeyToAccount(key), key }
}

/** Runs the script and answers its two questions. `output` is everything it printed. */
function runScript(name: string) {
  const script = spawn('bash', ['scripts/bundler.sh', name], {
    cwd: ROOT,
    env: { ...process.env, HOME: home, SEPOLIA_RPC_URL: network.rpcUrl, BUNDLER_PORT: `${PORT}` },
  })
  scripts.push(script)
  const run = { output: '', exitCode: new Promise<number | null>((resolve) => script.on('exit', resolve)) }
  for (const stream of [script.stdout, script.stderr])
    stream.on('data', (chunk) => {
      run.output += chunk
    })
  script.stdin.write(`${PASSWORD}\nstart\n`)
  return run
}

const canConnect = (host: string) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ host, port: PORT, timeout: 2_000 })
    const done = (answer: boolean) => () => {
      socket.destroy()
      resolve(answer)
    }
    socket.once('connect', done(true)).once('error', done(false)).once('timeout', done(false))
  })

beforeAll(async () => {
  network = await startLocalNetwork()
}, 120_000)

afterAll(() => {
  for (const script of scripts) script.kill()
  network?.stop()
  rmSync(home, { recursive: true })
})

test('refuses an account without ETH, and one that has code', async () => {
  keystore('empty')
  const empty = runScript('empty')
  expect(await empty.exitCode).toBe(1)
  expect(empty.output).toContain('has no Sepolia ETH')

  const { address } = keystore('delegated')
  await network.node.setBalance({ address, value: parseEther('1') })
  await network.node.setCode({ address, bytecode: `0xef0100${'11'.repeat(20)}` })
  const delegated = runScript('delegated')
  expect(await delegated.exitCode).toBe(1)
  expect(delegated.output).toContain('EIP-7702')
})

test('takes a payment, for this machine only and without showing the key', async () => {
  const { client } = network
  const executor = keystore('bundler')
  await network.node.setBalance({ address: executor.address, value: parseEther('1') })
  const script = runScript('bundler')
  await expect.poll(() => canConnect('127.0.0.1'), { timeout: 60_000, interval: 500 }).toBe(true)

  const others = Object.values(networkInterfaces()).flatMap((list) => list?.filter(({ internal }) => !internal) ?? [])
  for (const { address, family } of others) if (family === 'IPv4') expect(await canConnect(address)).toBe(false)

  const { account } = await network.fundedAccount()
  const provider = new MockMetaMask(account)
  const deployment = { factory: (await network.deployFactory(account)).address, verifier: VERIFIER }
  const { publicKey } = await createSnapKey(provider, 'test vault')
  const keys = { owner: account.address, publicKey }
  await network.send(account, createVaultTransaction(deployment, keys))
  const vault = await openVault(client, deployment, keys)
  await network.send(account, { to: vault.address, value: parseEther('0.1') })

  const bundler = createBundlerClient({ chain: sepolia, transport: http(`http://127.0.0.1:${PORT}/rpc`) })
  const to = privateKeyToAccount(generatePrivateKey()).address
  const prepared = await prepareOperation({ client, bundler, vault, calls: [{ to, value: 1n }] })
  const signed = await signOperation({ client, provider, vault, prepared })
  const hash = await submitOperation({ client, bundler, vault, signed })
  const { transactionHash } = await waitForOperation({ client, bundler, vault, hash, timeout: 60_000 })

  expect(await client.getBalance({ address: to })).toBe(1n)
  const { from } = await client.getTransaction({ hash: transactionHash })
  expect(from).toBe(executor.address.toLowerCase())
  expect(script.output).toContain(executor.address)
  expect(script.output.toLowerCase()).not.toContain(executor.key.slice(2))
  expect(script.output).not.toContain(PASSWORD)
})
