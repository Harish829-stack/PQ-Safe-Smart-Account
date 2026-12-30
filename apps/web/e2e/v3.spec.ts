import type { Page } from '@playwright/test'
import { parseEther } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { client, env, expect, expectAccessible, newAddress, node, test } from './fixtures.ts'
import { MockBrowserFlask } from './mock-browser-wallet.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function approve(page: Page, done: string) {
  await button(page, 'Sign with MetaMask').click()
  await button(page, 'Sign with PQ Signer and send').click()
  await expect(page.getByRole('heading', { name: done })).toBeVisible({ timeout: 40_000 })
}

async function pay(page: Page, to: string) {
  await button(page, 'Send ETH').click()
  await page.getByLabel('Recipient address').fill(to)
  await page.getByLabel('Amount in ETH').fill('0.001')
  await button(page, 'Review the payment').click()
  await expect(page.getByText('Both wallets show exactly this message')).toBeVisible()
}

test('a vault with readable messages that replaces both keys', async ({ page }) => {
  test.setTimeout(240_000)
  const wallet = new MockBrowserFlask(env('E2E_RPC_URL'))
  const secondOwner = privateKeyToAccount(generatePrivateKey())
  await node.setBalance({ address: wallet.account.address, value: parseEther('10') })
  await wallet.install(page)

  await page.goto('/vault')
  await expectAccessible(page, 'Start')
  await button(page, 'Connect MetaMask Flask').click()
  await button(page, 'Install PQ Signer').click()
  await page.getByText('Choose another algorithm').click()
  await page.getByRole('radio', { name: /^ML-DSA-65/ }).check()
  await page.getByRole('checkbox').check()
  await button(page, 'Create the key and the vault').click()
  await expect(page.getByText('The vault is ready and empty')).toBeVisible()
  const address = await page.locator('.record .mono').first().innerText()
  await page.getByLabel('Deposit from MetaMask').fill('5')
  await button(page, 'Deposit').click()
  await expect(page.locator('.balance')).toHaveText('5 ETH')
  await expectAccessible(page, 'Vault')

  await test.step('a payment that both wallets show', async () => {
    const to = newAddress()
    await pay(page, to)
    const row = (name: string) => page.locator('.record > div').filter({ hasText: new RegExp(`^${name}`) })
    await expect(row('Amount')).toContainText('0.001 ETH')
    await expect(row('To')).toContainText(to)
    const fee = await row('Max fee').locator('dd').innerText()
    await expectAccessible(page, 'Approve')
    wallet.flask.shown.length = 0
    await approve(page, 'Send ETH: done')
    // The page showed exactly what both wallets got.
    expect(wallet.flask.shown).toHaveLength(2)
    for (const { primaryType, message } of wallet.flask.shown) {
      expect(primaryType).toBe('Payment')
      expect(message).toMatchObject({ amount: '0.001 ETH', to, maxFee: fee })
    }
    expect(await client.getBalance({ address: to })).toBe(parseEther('0.001'))
    await button(page, 'Back to the vault').click()
  })

  await test.step('another algorithm', async () => {
    await button(page, 'Change the algorithm').click()
    await page.getByRole('radio', { name: /^Falcon-512/ }).check()
    await button(page, 'Create the new key and prepare the change').click()
    await expect(page.getByText('New algorithm', { exact: true })).toBeVisible()
    await approve(page, 'Change the algorithm: done')
    await button(page, 'Back to the vault').click()
    await expect(page.getByText('Signature 2, Falcon-512')).toBeVisible()
  })

  await test.step('another owner', async () => {
    await button(page, 'Change the owner').click()
    await expect(page.getByText('This page can use only one account so far')).toBeVisible()
    await expect(button(page, 'Sign as the new owner')).toBeDisabled()
    wallet.flask.accounts.push(secondOwner)
    await button(page, 'Let this page use another account').click()
    await page.getByRole('radio', { name: secondOwner.address }).check()
    await expectAccessible(page, 'Change the owner')
    await button(page, 'Sign as the new owner').click()
    await expect(page.getByText('New owner', { exact: true })).toBeVisible()
    await approve(page, 'Change the owner: done')
    await expect(page.getByText(`Write down the vault’s address, ${address}`)).toBeVisible()
    await button(page, 'Back to the vault').click()
    await expect(page.locator('.record').first()).toContainText(secondOwner.address)
    await expect(page.locator('.record .mono').first()).toHaveText(address)
    await pay(page, newAddress())
    await approve(page, 'Send ETH: done')
    await button(page, 'Back to the vault').click()
  })

  await test.step('the proofs', async () => {
    const rows = page.getByRole('row')
    await expect(rows).toHaveCount(1 + 4)
    await rows.nth(1).getByRole('link').click()
    await expect(page.getByText('approved by two signatures: ECDSA and Falcon-512')).toBeVisible()
    await expect(page.getByText('All 8 passed')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'What both keys signed' })).toBeVisible()
    await expectAccessible(page, 'Proof')
    await button(page, 'Change one byte and ask again').click()
    await expect(page.getByText('both contracts refused it')).toBeVisible()
    await page.goBack()
    await rows.nth(2).getByRole('link').click()
    await expect(page.getByText('This change of the owner was approved by two signatures')).toBeVisible()
    await expect(page.getByText('All 8 passed')).toBeVisible()
    await button(page, 'Change one byte and ask again').click()
    await expect(page.getByText('it has changed a key since')).toBeVisible()
  })

  await test.step('found again with the new owner alone', async () => {
    wallet.flask.accounts.splice(0, 1) // only the second owner stays connected
    await page.goto('/vault')
    await expect(page.locator('.record .mono').first()).toHaveText(address)
    await page.evaluate(() => window.localStorage.removeItem('pq-vault:v3-vaults'))
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Create a vault' })).toBeVisible()
    await button(page, 'Open a vault by its address').click()
    await page.getByLabel('Vault address').fill(newAddress())
    await button(page, 'Open the vault').click()
    await expect(page.getByText('no version 3 vault at this address')).toBeVisible()
    await expectAccessible(page, 'Open by address')
    await page.getByLabel('Vault address').fill(address)
    await button(page, 'Open the vault').click()
    await expect(page.locator('.record .mono').first()).toHaveText(address)
    await expect(button(page, 'Send ETH')).toBeVisible()
  })
})
