import type { Page } from '@playwright/test'
import { expect, expectAccessible, test } from './fixtures.ts'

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
