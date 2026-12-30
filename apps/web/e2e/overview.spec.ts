import type { Page } from '@playwright/test'
import { env, expect, expectAccessible, test } from './fixtures.ts'
import { MockBrowserFlask } from './mock-browser-wallet.ts'

const attack = (page: Page) => page.getByRole('button', { name: 'Break the first signature' })
const slip = (page: Page, name: string) => page.getByRole('article').filter({ hasText: name })

for (const [size, viewport] of [
  ['a large', { width: 1280, height: 800 }],
  ['a small', { width: 320, height: 640 }],
] as const)
  test.describe(`on ${size} screen`, () => {
    test.use({ viewport })
    test('one click shows the risk and the fix, without a wallet', async ({ page }) => {
      await page.goto('/')
      await expect(attack(page)).toBeInViewport({ ratio: 1 })
      await expect(page.getByText('Money gone')).toBeHidden()
      await expectAccessible(page, 'Overview')

      await attack(page).click()
      await expect(slip(page, 'Ordinary account')).toContainText('Money gone')
      await expect(slip(page, 'PQ Vault')).toContainText('Refused')
      for (const summary of await page.locator('summary').all()) await summary.click()
      const answers = page.locator('.break-it tbody tr')
      await expect(answers.nth(0)).toContainText('0, accepted')
      await expect(answers.nth(1)).toContainText('1, refused')
      await expectAccessible(page, 'Overview after the attack, with all details')
    })
  })

test('the attack shows no result that the contracts did not give', async ({ page }) => {
  await page.route('**/api/rpc', (route) => {
    const { id, method, params } = route.request().postDataJSON()
    // A MOCK of a vault that accepts every signature: validateUserOp always answers 0.
    if (method !== 'eth_call' || !params[0].data.startsWith('0x19822f7c')) return route.fallback()
    return route.fulfill({ json: { jsonrpc: '2.0', id, result: `0x${'0'.repeat(64)}` } })
  })
  await page.goto('/')
  await attack(page).click()
  await expect(page.getByRole('main').getByRole('alert')).toContainText('do not rely on this vault')
  await expect(page.getByText('Money gone')).toBeHidden()
  await expect(page.getByText('Refused', { exact: true })).toBeHidden()
})

test('the overview leads to the video, the proof and the vault', async ({ page, request }) => {
  await page.goto('/')
  for (const file of ['/how-it-works.mp4', '/how-it-works.png']) expect((await request.get(file)).status()).toBe(200)
  await expect(page.locator('video')).toBeVisible()
  await page.getByRole('link', { name: 'Open the vault' }).click()
  await expect(page.getByRole('heading', { name: 'Your vault' })).toBeVisible()
  await expectAccessible(page, 'Vault without a wallet')
  await page.getByRole('link', { name: 'check a real payment' }).click()
  await expect(page.getByRole('heading', { name: 'Check a payment' })).toBeVisible()
})

test.describe('the three steps of the setup', () => {
  const step = (page: Page, title: string) =>
    page
      .locator('#try-it')
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: title }) })
  const SNAP_PAGE = 'https://harish829-stack.github.io/PQ-Safe-Smart-Account/'

  test('without Flask, they lead to MetaMask’s store page and to the Snap’s page', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('link', { name: 'Set up the demo in three steps' }).click()
    const flask = step(page, '1. Install MetaMask Flask')
    await expect(flask.getByRole('link', { name: 'Get MetaMask Flask' })).toBeInViewport()
    await expect(flask.getByRole('link', { name: 'Get MetaMask Flask' })).toHaveAttribute(
      'href',
      /^https:\/\/chromewebstore\.google\.com\/detail\/[a-z-]+\/ljfoeinjpaedjfecbmggjgodbgkmjkjk$/,
    )
    const signer = step(page, '2. Add PQ Signer')
    await expect(signer.getByRole('link', { name: 'See PQ Signer’s own page' })).toHaveAttribute('href', SNAP_PAGE)
    await expect(signer.getByRole('button')).toHaveCount(0)
    await expect(page.getByRole('navigation').getByRole('link', { name: 'PQ Signer' })).toHaveAttribute(
      'href',
      SNAP_PAGE,
    )
  })

  test('with Flask, the signer is added right there, and nothing is asked before the click', async ({ page }) => {
    const wallet = new MockBrowserFlask(env('E2E_RPC_URL'))
    await wallet.install(page)
    await page.goto('/')
    await expect(step(page, '1. Install MetaMask Flask').getByText('Installed', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Get MetaMask Flask' })).toBeHidden()
    const signer = step(page, '2. Add PQ Signer')
    const add = signer.getByRole('button', { name: 'Add PQ Signer' })
    await expect(add).toBeVisible()
    expect(wallet.flask.calls.filter((method) => method !== 'wallet_getSnaps')).toEqual([])

    wallet.flask.refuse.add('wallet_requestSnaps')
    await add.click()
    await expect(signer.getByText('You declined the request')).toBeVisible()
    wallet.flask.refuse.clear()
    await add.click()
    await expect(signer.getByText('Added', { exact: true })).toBeVisible()
    await expect(add).toBeHidden()
    await expectAccessible(page, 'Setup with Flask')
  })
})
