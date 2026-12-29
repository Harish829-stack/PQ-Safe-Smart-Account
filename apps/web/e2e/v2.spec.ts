import type { Page } from '@playwright/test'
import { ALGORITHM_NAMES } from '@pq-vault/signing'
import { parseEther } from 'viem'
import { client, env, expect, expectAccessible, newAddress, node, test } from './fixtures.ts'
import { MockBrowserFlask } from './mock-browser-wallet.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function approve(page: Page, done: string) {
  await button(page, 'Sign with MetaMask').click()
  await button(page, 'Sign with PQ Signer and send').click()
  await expect(page.getByRole('heading', { name: done })).toBeVisible({ timeout: 40_000 })
}

test('one vault with every algorithm', async ({ page }) => {
  test.setTimeout(240_000)
  const wallet = new MockBrowserFlask(env('E2E_RPC_URL'))
  await node.setBalance({ address: wallet.account.address, value: parseEther('10') })
  await wallet.install(page)

  await page.goto('/vault')
  await button(page, 'Connect MetaMask Flask').click()
  await button(page, 'Install PQ Signer').click()
  await expect(page.getByRole('heading', { name: 'Create a vault' })).toBeVisible()
  await expectAccessible(page, 'Create')

  await expect(page.getByText('Create the vault', { exact: true })).toHaveAttribute('aria-current', 'step')
  await page.getByText('Choose another algorithm').click()

  // A refused transaction doesn't leave a second key behind.
  await page.getByRole('radio', { name: /^ML-DSA-44/ }).check()
  await page.getByRole('checkbox').check()
  wallet.refuse.add('eth_sendTransaction')
  await button(page, 'Create the key and the vault').click()
  await expect(page.getByText('You declined the request')).toBeVisible()
  wallet.refuse.clear()
  await button(page, 'Create the key and the vault').click()
  await expect(page.getByText('The vault is ready and empty')).toBeVisible()
  await expect(button(page, 'Send ETH')).toBeHidden()
  expect(wallet.flask.keys).toHaveLength(1)

  await page.getByLabel('Deposit from MetaMask').fill('5')
  await button(page, 'Deposit').click()
  await expect(page.locator('.balance')).toHaveText('5 ETH')
  const address = await page.locator('.record .mono').first().innerText()
  await expectAccessible(page, 'Vault')

  for (const algorithm of [...ALGORITHM_NAMES, 'ML-DSA-65']) {
    if (algorithm !== ALGORITHM_NAMES[0]) {
      await button(page, 'Change the algorithm').click()
      await page.getByRole('radio', { name: new RegExp(`^${algorithm}`) }).check()
      await expectAccessible(page, 'Change')
      await button(page, 'Create the new key and prepare the change').click()
      await approve(page, 'Change the algorithm: done')
      await button(page, 'Back to the vault').click()
      await expect(page.getByText(`Signature 2, ${algorithm}`)).toBeVisible()
      await expect(page.locator('.record .mono').first()).toHaveText(address)
    }
    const to = newAddress()
    await button(page, 'Send ETH').click()
    await page.getByLabel('Recipient address').fill(to)
    await page.getByLabel('Amount in ETH').fill('0.001')
    await button(page, 'Review the payment').click()
    await expect(page.getByText(to)).toBeVisible()
    await approve(page, 'Send ETH: done')
    expect(await client.getBalance({ address: to })).toBe(parseEther('0.001'))
    await button(page, 'Back to the vault').click()
  }

  await test.step('the proofs', async () => {
    const rows = page.getByRole('row')
    await expect(rows).toHaveCount(1 + 5 + 4)
    // Newest first: a payment with the current key, then the change to it.
    await rows.nth(1).getByRole('link').click()
    await expect(page.getByText('approved by two signatures: ECDSA and ML-DSA-65')).toBeVisible()
    await expect(page.getByText('All 8 passed')).toBeVisible()
    await expectAccessible(page, 'Proof')
    await button(page, 'Change one byte and ask again').click()
    await expect(page.getByText('both contracts refused it')).toBeVisible()
    await page.goBack()
    await rows.nth(2).getByRole('link').click()
    await expect(
      page.getByText('This change of the key was approved by two signatures: ECDSA and Falcon-512'),
    ).toBeVisible()
    await expect(page.getByText('The vault now uses a new ML-DSA-65 key')).toBeVisible()
    await button(page, 'Change one byte and ask again').click()
    await expect(page.getByText('it has changed a key since')).toBeVisible()
  })

  await test.step('without the current key', async () => {
    const [first] = wallet.flask.keys
    wallet.flask.keys.splice(0, wallet.flask.keys.length, ...(first ? [first] : []))
    await page.goto('/vault')
    await expect(page.getByText('PQ Signer does not have the ML-DSA-65 key')).toBeVisible()
  })
})

test('regular MetaMask is sent to Flask', async ({ page, wallet }) => {
  await page.goto('/v1')
  await page.getByRole('button', { name: 'Connect MetaMask' }).click()
  await expect(page.getByRole('button', { name: 'Create the ML-DSA key' })).toBeVisible()
  await page.goto('/vault')
  await expect(page.getByText('You are connected with regular MetaMask')).toBeVisible()
  await expectAccessible(page, 'Regular MetaMask')
  expect(wallet.calls).not.toContain('wallet_requestSnaps')
})
