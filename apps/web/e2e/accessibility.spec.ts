import type { Locator, Page } from '@playwright/test'
import { parseEther } from 'viem'
import { client, expect, expectAccessible, newAddress, test } from './fixtures.ts'

/** Presses Tab until the element has the focus, as somebody without a mouse would. */
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`${target} can't be reached with the keyboard`)
}

test('a payment with the keyboard alone', async ({ page, vault: _ }) => {
  const press = async (role: 'button' | 'link', name: string) => {
    await tabTo(page, page.getByRole(role, { name, exact: true }))
    await page.keyboard.press('Enter')
  }
  const to = newAddress()
  await page.reload()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused()
  await press('link', 'Send')
  await tabTo(page, page.getByLabel('Recipient address'))
  await page.keyboard.type(to)
  await page.keyboard.press('Tab')
  await page.keyboard.type('0.01')
  await page.keyboard.press('Enter')
  await press('button', 'Continue to the two approvals')
  await press('button', 'Sign with MetaMask')
  await press('button', 'Sign with the Snap and send')
  await expect(page.getByRole('heading', { name: 'Payment sent' })).toBeFocused({ timeout: 40_000 })
  expect(await client.getBalance({ address: to })).toBe(parseEther('0.01'))
})

test.describe('on a small screen, 320 pixels wide', () => {
  test.use({ viewport: { width: 320, height: 640 } })

  test('every screen fits and passes the automatic checks', async ({ page, wallet, vault: _ }) => {
    await expectAccessible(page, 'Setup')
    await page.getByRole('button', { name: 'Create another key' }).click()
    await page.getByRole('button', { name: 'Create the ML-DSA key' }).click()
    await expectAccessible(page, 'Setup with two keys')
    await page.getByRole('link', { name: 'Continue to your vault' }).click()
    await expect(page.getByText(/up to .* ETH/)).toBeVisible()
    await page.getByRole('button', { name: 'Create the vault' }).click()
    await expectAccessible(page, 'Create, with an error')
    await page.goto('/')
    await page.getByRole('radio', { name: /Test key/ }).check()

    await page.getByRole('link', { name: 'Send', exact: true }).click()
    await page.getByRole('button', { name: 'Review the payment' }).click()
    await expectAccessible(page, 'Send, with errors')
    await page.getByLabel('Recipient address').fill(newAddress())
    await page.getByLabel('Amount in ETH').fill('0.012345678912345678')
    await page.getByRole('button', { name: 'Review the payment' }).click()
    await expect(page.getByRole('heading', { name: 'Review the payment' })).toBeVisible()
    await expectAccessible(page, 'Review')
    await page.getByRole('button', { name: 'Continue to the two approvals' }).click()
    wallet.refuse.add('eth_signTypedData_v4')
    await page.getByRole('button', { name: 'Sign with MetaMask' }).click()
    await expect(page.getByText('You declined the request')).toBeVisible()
    await expectAccessible(page, 'Approval 1, declined')
    wallet.refuse.clear()
    await page.getByRole('button', { name: 'Sign with MetaMask' }).click()
    await expect(page.locator('.hash-check')).toBeVisible()
    await expectAccessible(page, 'Approval 2')
    await page.getByRole('button', { name: 'Sign with the Snap and send' }).click()
    await expect(page.getByRole('heading', { name: 'Payment sent' })).toBeVisible({ timeout: 40_000 })
    await expectAccessible(page, 'Payment sent')
    await page.getByRole('link', { name: 'Back to the vault' }).click()
    await expect(page.getByRole('row').nth(1)).toContainText('Sent')
    await expectAccessible(page, 'Vault with a payment')
  })
})

test('a page that does not exist says so', async ({ page }) => {
  await page.goto('/nowhere')
  await expect(page.getByRole('heading', { name: 'This page does not exist' })).toBeVisible()
  await expectAccessible(page, 'Not found')
})
