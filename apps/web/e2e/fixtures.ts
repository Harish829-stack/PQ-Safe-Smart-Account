import { randomInt } from 'node:crypto'
import AxeBuilder from '@axe-core/playwright'
import {
  approveWithMetaMask,
  approveWithSnap,
  createSnapKey,
  createVaultTransaction,
  type Deployment,
  openVault,
  prepareOperation,
  submitOperation,
  type Vault,
  waitForOperation,
} from '@pq-vault/signing'
import { test as base, expect, type Page } from '@playwright/test'
import { type Address, createPublicClient, createTestClient, http, parseEther } from 'viem'
import { createBundlerClient } from 'viem/account-abstraction'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { MockBrowserWallet } from './mock-browser-wallet.ts'

export { expect } from '@playwright/test'

const env = (name: string) => process.env[name] as string
const transport = () => http(env('E2E_RPC_URL'), { timeout: 60_000 })
export const client = createPublicClient({ chain: sepolia, transport: transport(), pollingInterval: 200 })
export const node = createTestClient({ chain: sepolia, transport: transport(), mode: 'anvil' })
const bundler = createBundlerClient({
  chain: sepolia,
  transport: http(env('E2E_BUNDLER_URL')),
  pollingInterval: 200,
})
export const deployment = (): Deployment => ({
  factory: env('E2E_FACTORY') as Address,
  verifier: env('E2E_VERIFIER') as Address,
})
export const newAddress = () => privateKeyToAccount(generatePrivateKey()).address

/** Pays from the vault without the page, as if from another tab. */
export async function payElsewhere(wallet: MockBrowserWallet, vault: Vault) {
  const calls = [{ to: vault.owner, value: 1n }] as const
  const prepared = await prepareOperation({ client, bundler, vault, calls })
  const ecdsa = await approveWithMetaMask({ client, provider: wallet, vault, prepared })
  const signed = await approveWithSnap({ provider: wallet, vault, prepared, ecdsa })
  await waitForOperation({ client, bundler, vault, hash: await submitOperation({ client, bundler, vault, signed }) })
}

/** WCAG 2.2 AA, as far as a program can check it, and no sideways scrolling. */
export async function expectAccessible(page: Page, screen: string) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(
    violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ html }) => html) })),
    screen,
  ).toEqual([])
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow, `${screen}: sideways scrolling`).toBeLessThanOrEqual(0)
}

interface Fixtures {
  wallet: MockBrowserWallet
  /** A vault with 1 ETH, and the page connected to it. */
  vault: Vault
}

export const test = base.extend<Fixtures & { strictPage: undefined }>({
  /** Every test fails if the page breaks its own security policy, talks to another server, or throws. */
  strictPage: [
    async ({ page }, use) => {
      const problems: string[] = []
      page.on('pageerror', (error) => problems.push(String(error)))
      page.on('console', (message) => {
        if (/Content Security Policy|hydrat/i.test(message.text())) problems.push(message.text())
      })
      page.on('request', (request) => {
        if (new URL(request.url()).host !== '127.0.0.1:3199') problems.push(`request to ${request.url()}`)
      })
      // Each test counts as another visitor for the rate limits.
      await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}` })
      await use(undefined)
      expect(problems).toEqual([])
    },
    { auto: true },
  ],

  wallet: async ({ page }, use) => {
    const wallet = new MockBrowserWallet(env('E2E_RPC_URL'))
    await node.setBalance({ address: wallet.account.address, value: parseEther('10') })
    await wallet.install(page)
    await use(wallet)
    expect(wallet.calls.join()).not.toMatch(/export|secret/i)
  },

  vault: async ({ page, wallet }, use) => {
    const { publicKey } = await createSnapKey(wallet, 'Test key')
    const keys = { owner: wallet.account.address, publicKey }
    wallet.isConnected = true
    const [transaction] = [createVaultTransaction(deployment(), keys)]
    const hash = await wallet.request({ method: 'eth_sendTransaction', params: [transaction] })
    await client.waitForTransactionReceipt({ hash: hash as `0x${string}` })
    const vault = await openVault(client, deployment(), keys)
    await node.setBalance({ address: vault.address, value: parseEther('1') })
    wallet.isConnected = false
    await page.goto('/')
    await page.getByRole('button', { name: 'Connect MetaMask' }).click()
    await expect(page.getByRole('link', { name: 'Open your vault' })).toBeVisible()
    wallet.calls.length = 0
    await use(vault)
  },
})
