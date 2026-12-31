import type { Page } from '@playwright/test'
import { env, expect, expectAccessible, test } from './fixtures.ts'
import { MockBrowserFlask } from './mock-browser-wallet.ts'

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' })
const PAGES = [
  ['Vault', 'Set up your vault'],
  ['Proof', 'Check a payment'],
  ['PQ Signer', 'Post-quantum signatures inside MetaMask'],
  ['Overview', 'Two signatures guard every payment.'],
] as const

test('every page opens at once, with its styles and the same navigation', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('banner').getByRole('status')).toContainText('block')
  await page.waitForLoadState('networkidle') // the pages behind the links are here now
  const box = await nav(page).boundingBox()
  // From now on, the server answers nobody. What a click shows has to be in the browser already.
  await page.route('**/*', (route) => route.abort())
  for (const [name, title] of PAGES) {
    await nav(page).getByRole('link', { name, exact: true }).click()
    await expect(page.getByRole('heading', { name: title })).toBeVisible({ timeout: 1_000 })
    await expect(nav(page).getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page')
    expect(await nav(page).boundingBox(), name).toEqual(box)
    const card = page.locator('.card, .hero').first()
    expect(await card.evaluate((element) => getComputedStyle(element).borderRadius), name).not.toBe('0px')
  }
})

for (const width of [1280, 1920, 2560])
  test(`every page fills a screen of ${width} pixels`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    for (const path of ['/', '/vault', '/proof', '/signer', '/v2', '/v1']) {
      await page.goto(path)
      const main = await page.getByRole('main').boundingBox()
      expect(main?.width, path).toBeGreaterThan(width * 0.94)
    }
  })

test.describe('PQ Signer’s own page', () => {
  test('two clicks make and check a signature without Flask, and one more breaks it', async ({ page }) => {
    await page.goto('/signer')
    for (const target of [
      page.getByRole('link', { name: 'Get MetaMask Flask' }),
      page.getByRole('button', { name: 'Create the key' }),
    ])
      await expect(target).toBeInViewport({ ratio: 1 })
    await expectAccessible(page, 'Signer')
    await page.getByLabel('Algorithm', { exact: true }).selectOption('Falcon-1024') // the one that no vault takes
    await page.getByRole('button', { name: 'Create the key' }).click()
    await page.getByRole('button', { name: 'Sign the message' }).click()
    await expect(page.getByText('This key signed exactly this message')).toBeVisible()
    await expect(page.getByText('Sepolia has no contract that checks Falcon-1024')).toBeVisible()
    await expect(page.locator('.checkers tbody tr')).toHaveCount(1)
    await expectAccessible(page, 'Signed')
    await page.getByRole('button', { name: 'Change one bit' }).click()
    await expect(page.getByText('the signature no longer counts')).toBeVisible()
    await page.getByRole('button', { name: 'Undo the change' }).click()
    await expect(page.getByText('This key signed exactly this message')).toBeVisible()
    await page.setViewportSize({ width: 320, height: 640 })
    await expectAccessible(page, 'Signed, on a small screen')
  })

  for (const algorithm of ['ML-DSA-44', 'ML-DSA-65', 'SLH-DSA-SHA2-128s', 'Falcon-512'])
    test(`the contract on Sepolia checks ${algorithm} too`, async ({ page }) => {
      await page.goto('/signer')
      await page.getByLabel('Algorithm', { exact: true }).selectOption(algorithm)
      await page.getByRole('button', { name: 'Create the key' }).click()
      await page.getByRole('button', { name: 'Sign the message' }).click()
      const checks = page.locator('.checkers tbody tr')
      await expect(checks.nth(0)).toContainText(/Your browser.*true.*Valid/)
      await expect(checks.nth(1)).toContainText(/A contract on Sepolia.*0x024ad318…0000.*Valid/)
      await page.getByRole('button', { name: 'Change one bit' }).click()
      await expect(checks.nth(0)).toContainText(/Your browser.*false.*Refused/)
      await expect(checks.nth(1)).toContainText(/A contract on Sepolia.*0xffffffff…0000.*Refused/)
      await page.getByText('Repeat it without this website').click()
      await expect(page.getByText('"verifierKey(uint8,bytes)(bytes)"')).toBeVisible()
      await expectAccessible(page, 'Refused by both')
      await page.setViewportSize({ width: 320, height: 640 })
      await expectAccessible(page, 'Refused by both, on a small screen')
      await page.getByRole('button', { name: 'Undo the change' }).click()
      await expect(checks.nth(1)).toContainText(/A contract on Sepolia.*0x024ad318…0000.*Valid/)
    })

  test('without an answer from Sepolia, the page claims none', async ({ page }) => {
    await page.route('**/api/rpc', (route) => route.fulfill({ status: 502, body: '' }))
    await page.goto('/signer')
    await page.getByRole('button', { name: 'Create the key' }).click()
    await page.getByRole('button', { name: 'Sign the message' }).click()
    await expect(page.getByRole('button', { name: 'Ask Sepolia again' })).toBeVisible({ timeout: 40_000 })
    const checks = page.locator('.checkers tbody tr')
    await expect(checks.nth(1)).toContainText('No answer')
    await expect(checks.nth(1)).not.toContainText(/Valid|Refused/)
    await page.unrouteAll()
    await page.getByRole('button', { name: 'Ask Sepolia again' }).click()
    await expect(checks.nth(1)).toContainText('Valid')
  })

  test('with Flask, the key is made in PQ Signer, and nothing is asked before the click', async ({ page }) => {
    const wallet = new MockBrowserFlask(env('E2E_RPC_URL'))
    await wallet.install(page)
    await page.goto('/signer')
    const create = page.getByRole('button', { name: 'Create the key' })
    await expect(page.getByText('Installed', { exact: true })).toBeVisible()
    expect(wallet.flask.calls.filter((method) => method !== 'wallet_getSnaps')).toEqual([])
    wallet.flask.refuse.add('wallet_requestSnaps')
    await create.click()
    await expect(page.getByRole('main').getByRole('alert')).toContainText('You declined the request')
    wallet.flask.refuse.clear()
    await create.click()
    await expect(page.getByText('ML-DSA-44 ready')).toBeVisible()
    expect(wallet.flask.keys).toHaveLength(1)
    await page.getByRole('button', { name: 'Sign the message' }).click()
    await expect(page.getByText('This key signed exactly this message')).toBeVisible()
    await expect(page.getByText('PQ Signer in MetaMask Flask', { exact: true })).toBeVisible()
  })
})
