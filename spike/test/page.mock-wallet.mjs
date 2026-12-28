// TEST ONLY. Drives the Phase 0 page in Chromium with a MOCK wallet, a local Sepolia fork and a local Alto bundler.
// It also runs the real deploy.sh against the fork. It does not replace the real-MetaMask check.
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { createPublicClient, createTestClient, createWalletClient, http, parseEther } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import * as L from '../lib.mjs'
import { loadSnapWithMockServices } from './snap-harness.mjs'

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright')
const ALTO = process.env.ALTO_CLI // path to @pimlico/alto 0.0.21 esm/cli/alto.js
if (!ALTO) throw new Error('Set ALTO_CLI')
const RPC = process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com'
const FORK = 'http://127.0.0.1:8556', PAGE = 'http://localhost:3100'
const tmp = mkdtempSync(join(tmpdir(), 'pqv-'))
const children = []
const start = (cmd, args, env = {}) => { const c = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); c.log = ''; for (const o of [c.stdout, c.stderr]) o.on('data', (d) => { c.log += d }); children.push(c); return c }
const until = async (f, ms = 40000) => { const t = Date.now(); for (;;) { try { const r = await f(); if (r) return r } catch {} if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 250)) } }
let browser, alto
try {
  start('anvil', ['--fork-url', RPC, '--port', '8556', '--hardfork', 'amsterdam', '--silent'])
  const transport = http(FORK, { timeout: 60000 })
  const pub = createPublicClient({ chain: sepolia, transport }), test = createTestClient({ chain: sepolia, transport, mode: 'anvil' })
  await until(() => pub.getChainId())
  const [deployerKey, ownerKey, executorKey, utilityKey] = Array.from({ length: 4 }, generatePrivateKey)
  const owner = privateKeyToAccount(ownerKey)
  for (const k of [deployerKey, ownerKey, executorKey, utilityKey]) await test.setBalance({ address: privateKeyToAccount(k).address, value: parseEther('10') })

  // Regression: a real MetaMask account may be delegated to a smart account (EIP-7702), so it has code.
  await test.setCode({ address: owner.address, bytecode: '0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b' })

  // The real deploy script, with a throwaway encrypted keystore.
  const env = { ...process.env, HOME: tmp }, deployment = join(tmp, 'deployment.json')
  spawnSync('cast', ['wallet', 'import', 'throwaway', '--private-key', deployerKey, '--unsafe-password', 'test'], { env })
  const d = spawnSync('bash', ['scripts/deploy.sh', 'throwaway'], { input: 'deploy\ntest\n', encoding: 'utf8', env: { ...env, SEPOLIA_RPC_URL: FORK, DEPLOYMENT_FILE: deployment } })
  console.log(d.stdout, d.stderr)
  if (d.status !== 0) throw new Error('deploy.sh failed')

  alto = start('node', [ALTO, 'run', '--entrypoints', L.ENTRY_POINT, '--rpc-url', FORK, '--executor-private-keys', executorKey, '--utility-private-key', utilityKey,
    '--safe-mode', 'false', '--port', '4337', '--min-executor-balance', '0', '--log-level', 'info'])
  await until(async () => (await (await fetch('http://127.0.0.1:4337/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' })).json()).result)
  const server = start('node', ['scripts/serve.mjs'], { PORT: '3100', SEPOLIA_RPC_URL: FORK, BUNDLER_URL: 'http://127.0.0.1:4337/rpc', DEPLOYMENT_FILE: deployment, EVIDENCE_FILE: join(tmp, 'evidence.json') })
  await until(() => server.log.includes('Phase 0 page'))

  const snap = loadSnapWithMockServices()
  const wallet = createWalletClient({ account: owner, chain: sepolia, transport })
  const mockWalletRequest = async ({ method, params }) => {
    switch (method) {
      case 'eth_requestAccounts': case 'eth_accounts': return [owner.address]
      case 'eth_chainId': return '0xaa36a7'
      case 'wallet_switchEthereumChain': return null
      case 'web3_clientVersion': return 'MOCK-WALLET'
      case 'wallet_requestSnaps': case 'wallet_getSnaps': return { [L.SNAP_ID]: { id: L.SNAP_ID, version: L.SNAP_VERSION } }
      case 'wallet_invokeSnap': return snap.call(params.request.method, params.request.params)
      case 'eth_sendTransaction': { const [t] = params; return wallet.sendTransaction({ to: t.to, data: t.data, value: BigInt(t.value), gas: BigInt(t.gas) }) }
      case 'eth_signTypedData_v4': { const t = JSON.parse(params[1]); delete t.types.EIP712Domain; for (const k of ['nonce', 'preVerificationGas']) t.message[k] = BigInt(t.message[k]); return owner.signTypedData(t) }
      default: throw new Error(`mock wallet: ${method}`)
    }
  }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const page = await browser.newPage()
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message))
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()) })
  await page.exposeFunction('mockWalletRequest', async (r) => { try { return { ok: await mockWalletRequest(r) } } catch (e) { return { err: e.message } } })
  await page.addInitScript(() => {
    const provider = { request: async (r) => { const x = await window.mockWalletRequest(r); if (x.err) throw new Error(x.err); return x.ok } }
    const announce = () => dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { rdns: 'io.metamask', name: 'MOCK' }, provider } }))
    addEventListener('eip6963:requestProvider', announce)
  })
  await page.goto(PAGE)
  await page.waitForFunction(() => document.getElementById('deployment').textContent.startsWith('Factory'))
  await page.check('#ack')
  for (const step of ['connect', 'snap', 'key', 'create', 'deposit', 'prepare', 'sign', 'submit']) {
    await page.click(`button[data-step=${step}]`)
    await page.waitForFunction((s) => ['pass', 'fail'].includes(document.getElementById(s).className), step, { timeout: 60000 })
    const [cls, text] = await page.$eval(`#${step}`, (e) => [e.className, e.textContent])
    console.log(`${cls.toUpperCase()}  ${step}\n${text}`)
    if (cls !== 'pass') throw new Error(`step ${step} failed`)
  }
  console.log('PASS  whole page flow with a MOCK wallet and a local Alto bundler')
} catch (e) { console.error('FAIL', e.message); if (alto) console.error(alto.log.slice(-3000)); process.exitCode = 1 }
finally { await browser?.close(); for (const c of children) c.kill(); rmSync(tmp, { recursive: true, force: true }) }
