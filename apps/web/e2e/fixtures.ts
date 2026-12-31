import { randomInt } from 'node:crypto'
import AxeBuilder from '@axe-core/playwright'
import { test as base, expect, type Page } from '@playwright/test'
import {
  approveWithMetaMask,
  approveWithSnap,
  type Call,
  createSnapKey,
  createVaultTransaction,
  type Deployment,
  openVault,
  prepareOperation,
  submitOperation,
  type Vault,
  waitForOperation,
} from '@pq-vault/signing'
import { type Address, type Hash, http, parseEther } from 'viem'
import { createBundlerClient } from 'viem/account-abstraction'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { connect } from '../../../contracts/test/integration/local-network.ts'
import { MockMetaMask } from '../../../packages/signing/test/mock-wallet.ts'
import { unreadableControls } from './contrast.ts'
import { MockBrowserWallet } from './mock-browser-wallet.ts'

export { expect } from '@playwright/test'

export const env = (name: string) => process.env[name] as string
export const network = connect(env('E2E_RPC_URL'))
export const { client, node } = network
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
export async function payElsewhere(
  wallet: MockMetaMask,
  vault: Vault,
  calls: readonly [Call, ...Call[]] = [{ to: vault.owner, value: 1n }],
) {
  const prepared = await prepareOperation({ client, bundler, vault, calls })
  const ecdsa = await approveWithMetaMask({ client, provider: wallet, vault, prepared })
  const signed = await approveWithSnap({ provider: wallet, vault, prepared, ecdsa })
  const hash = await submitOperation({ client, bundler, vault, signed })
  return waitForOperation({ client, bundler, vault, hash })
}

/** A new vault with 1 ETH, made without the page. */
async function createVault(wallet: MockMetaMask): Promise<Vault> {
  await node.setBalance({ address: wallet.account.address, value: parseEther('10') })
  const { publicKey } = await createSnapKey(wallet, 'Test key')
  const keys = { owner: wallet.account.address, publicKey }
  await network.send(wallet.account, createVaultTransaction(deployment(), keys))
  const vault = await openVault(client, deployment(), keys)
  await node.setBalance({ address: vault.address, value: parseEther('1') })
  return vault
}

/** WCAG 2.2 AA, as far as a program can check it, and no sideways scrolling. */
export async function expectAccessible(page: Page, screen: string) {
  // A button that fades to its color has too little contrast on the way.
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map(({ finished }) => finished),
    ),
  )
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(
    violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ html }) => html) })),
    screen,
  ).toEqual([])
  expect.soft(await unreadableControls(page), `${screen}: text that is hard to read`).toEqual([])
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow, `${screen}: sideways scrolling`).toBeLessThanOrEqual(0)
}

/** A payment that somebody else has made. */
interface Payment {
  wallet: MockMetaMask
  vault: Vault
  to: Address
  transaction: Hash
  hash: Hash
}

interface Fixtures {
  wallet: MockBrowserWallet
  /** A vault with 1 ETH, and the page connected to it. */
  vault: Vault
}

export const test = base.extend<Fixtures & { strictPage: undefined }, { payment: Payment }>({
  payment: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the braces
    async ({}, use) => {
      const wallet = new MockMetaMask(privateKeyToAccount(generatePrivateKey()))
      const vault = await createVault(wallet)
      const to = newAddress()
      const calls = [{ to, value: parseEther('0.0123456789') }] as const
      const { transactionHash: transaction, hash } = await payElsewhere(wallet, vault, calls)
      await use({ wallet, vault, to, transaction, hash })
    },
    { scope: 'worker' },
  ],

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
    const vault = await createVault(wallet)
    await page.goto('/v1')
    await page.getByRole('button', { name: 'Connect MetaMask' }).click()
    await expect(page.getByRole('button', { name: 'Send ETH' })).toBeVisible()
    wallet.calls.length = 0
    await use(vault)
  },
})
