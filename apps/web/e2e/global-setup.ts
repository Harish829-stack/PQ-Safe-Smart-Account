// TEST ONLY. Starts a local fork of Sepolia with Pimlico's open-source bundler, deploys the factory there, and serves the
// production build of the app on top of it. Nothing is sent to Sepolia.
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startLocalNetwork, VERIFIER, VERIFIER_CODE_HASH } from '../../../contracts/test/integration/local-network.ts'

const PORT = '3199'
const WEB = join(import.meta.dirname, '..')

export default async function setup() {
  const network = await startLocalNetwork()
  const { account } = await network.fundedAccount()
  const factory = await network.deployFactory(account)
  const deployment = {
    factory: { address: factory.address, block: Number(await network.client.getBlockNumber()) },
    mldsa65Verifier: { address: VERIFIER, codeHash: VERIFIER_CODE_HASH },
  }
  await network.node.setIntervalMining({ interval: 1 }) // like a real chain, new blocks also come without transactions
  const file = join(mkdtempSync(join(tmpdir(), 'pq-vault-e2e-')), 'deployment.json')
  writeFileSync(file, JSON.stringify(deployment))
  process.env.E2E_RPC_URL = network.rpcUrl
  process.env.E2E_BUNDLER_URL = network.bundlerUrl
  process.env.E2E_FACTORY = factory.address
  process.env.E2E_VERIFIER = VERIFIER

  const app = spawn('node_modules/.bin/next', ['start', '--hostname', '127.0.0.1', '--port', PORT], {
    cwd: WEB,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      ...process.env,
      DEPLOYMENT_FILE: file,
      SEPOLIA_RPC_URL: network.rpcUrl,
      SEPOLIA_RPC_FALLBACK_URL: network.rpcUrl,
      BUNDLER_URL: network.bundlerUrl,
    },
  })
  const stop = () => {
    app.kill()
    network.stop()
  }
  for (const end = Date.now() + 30_000; ; ) {
    if (
      await fetch(`http://127.0.0.1:${PORT}`).then(
        ({ ok }) => ok,
        () => false,
      )
    )
      break
    if (Date.now() > end || app.exitCode !== null) {
      stop()
      throw new Error('the app did not start. Run `pnpm --filter @pq-vault/web build` first.')
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return stop
}
