// TEST ONLY. An Anvil fork of Sepolia with amsterdam rules, and Pimlico's open-source bundler (Alto) on top of it.
// Nothing is sent to Sepolia. The keys are made for one run and hold local ETH only.
import { type ChildProcess, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { type AddressInfo, createServer } from 'node:net'
import { dirname, join } from 'node:path'
import {
  type Abi,
  type Address,
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeDeployData,
  type Hex,
  http,
  parseEther,
} from 'viem'
import { generatePrivateKey, type PrivateKeyAccount, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'

const ROOT = new URL('../../../', import.meta.url)
const SEPOLIA_RPC = process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com'
const ALTO = join(dirname(createRequire(import.meta.url).resolve('@pimlico/alto')), 'cli/alto.js')

export const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, ROOT), 'utf8'))
export const readArtifact = (contract: string): { abi: Abi; bytecode: { object: Hex } } =>
  readJson(`out/${contract}.sol/${contract}.json`)

/** The live contracts that the fork reuses. */
const live = readJson('deployments/sepolia.json')
export const ENTRY_POINT: Address = live.entryPoint.address
export const VERIFIER: Address = live.mldsa65Verifier.address

async function until<T>(what: string, attempt: () => Promise<T>, child: ChildProcess & { log?: string }): Promise<T> {
  for (const end = Date.now() + 60_000; Date.now() < end && child.exitCode === null; ) {
    try {
      return await attempt()
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
  throw new Error(`${what} did not start:\n${child.log?.slice(-2000)}`)
}

/** A port that nobody uses, so that several networks can run at the same time. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })
}

export async function startLocalNetwork() {
  const [anvilPort, altoPort] = [await freePort(), await freePort()]
  const children: (ChildProcess & { log?: string })[] = []
  const start = (command: string, args: string[]) => {
    const child: ChildProcess & { log?: string } = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    child.log = ''
    for (const stream of [child.stdout, child.stderr])
      stream?.on('data', (chunk) => {
        child.log += chunk
      })
    children.push(child)
    return child
  }
  const stop = () => {
    for (const child of children) child.kill()
  }

  try {
    const rpcUrl = `http://127.0.0.1:${anvilPort}`
    const bundlerUrl = `http://127.0.0.1:${altoPort}/rpc`
    const transport = http(rpcUrl, { timeout: 120_000 })
    const client = createPublicClient({ chain: sepolia, transport, pollingInterval: 100 })
    const node = createTestClient({ chain: sepolia, transport, mode: 'anvil' })
    const anvil = start('anvil', [
      '--fork-url',
      SEPOLIA_RPC,
      '--port',
      `${anvilPort}`,
      '--hardfork',
      'amsterdam',
      '--silent',
    ])
    await until('Anvil', () => client.getChainId(), anvil)

    const fundedAccount = async () => {
      const key = generatePrivateKey()
      const account = privateKeyToAccount(key)
      await node.setBalance({ address: account.address, value: parseEther('10') })
      return { key, account }
    }
    const [executor, utility] = [await fundedAccount(), await fundedAccount()]
    // The command line is visible to other local processes. These keys are worthless outside this fork.
    const alto = start(process.execPath, [
      ALTO,
      'run',
      '--entrypoints',
      ENTRY_POINT,
      '--rpc-url',
      rpcUrl,
      '--executor-private-keys',
      executor.key,
      '--utility-private-key',
      utility.key,
      '--safe-mode',
      'false',
      '--port',
      `${altoPort}`,
      '--min-executor-balance',
      '0',
      // Fixed fees. Otherwise they jump when local blocks replace those of Sepolia in the fee history.
      '--floor-max-fee-per-gas',
      '3',
      '--floor-max-priority-fee-per-gas',
      '2',
      '--log-level',
      'info',
    ])
    const ping = { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }
    await until(
      'Alto',
      () =>
        fetch(bundlerUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(ping),
        }),
      alto,
    )

    /** Sends a transaction and returns its receipt. Throws if it reverts. */
    const send = async (account: PrivateKeyAccount, tx: { to?: Address; data?: Hex; value?: bigint }) => {
      const hash = await createWalletClient({ account, chain: sepolia, transport }).sendTransaction(tx)
      const receipt = await client.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new Error('transaction reverted')
      return receipt
    }
    const deployFactory = async (account: PrivateKeyAccount) => {
      const { abi, bytecode } = readArtifact('PQVaultFactory')
      const data = encodeDeployData({ abi, bytecode: bytecode.object, args: [ENTRY_POINT, VERIFIER] })
      const receipt = await send(account, { data })
      return { address: receipt.contractAddress as Address, gasUsed: receipt.gasUsed }
    }
    return {
      rpcUrl,
      bundlerUrl,
      client,
      node,
      executor: executor.account.address,
      fundedAccount,
      send,
      deployFactory,
      stop,
    }
  } catch (error) {
    stop()
    throw error
  }
}

export type LocalNetwork = Awaited<ReturnType<typeof startLocalNetwork>>
