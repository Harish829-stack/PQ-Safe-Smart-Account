import { listSnapKeys, predictVault, SNAP_ID } from '@pq-vault/signing'
import { parseEther } from 'viem'
import { client, deployment, expect, expectAccessible, newAddress, test } from './fixtures.ts'

test('from an empty wallet to a payment with both signatures', async ({ page, wallet }) => {
  wallet.chainId = 1
  wallet.snapVersion = undefined

  await test.step('setup', async () => {
    await page.goto('/')
    await expect(page.getByText('Sepolia testnet, experimental')).toBeVisible()
    await expectAccessible(page, 'Setup')
    await page.getByRole('button', { name: 'Connect MetaMask' }).click()
    await page.getByRole('button', { name: 'Switch to Sepolia' }).click()
    await page.getByRole('button', { name: 'Install the Snap' }).click()
    await page.getByLabel('Name for the key').fill('My vault key')
    await page.getByRole('button', { name: 'Create the ML-DSA key' }).click()
    await page.getByRole('link', { name: 'Continue to your vault' }).click()
  })
  const [key] = await listSnapKeys(wallet)
  expect(key?.label).toBe('My vault key')
  const keys = { owner: wallet.account.address, publicKey: key?.publicKey ?? '0x' }
  const address = await predictVault(client, deployment(), keys)

  await test.step('create the vault, only after accepting the risks', async () => {
    await expect(page.getByText(address)).toBeVisible()
    await expect(page.getByText(/up to .* ETH/)).toBeVisible()
    await expectAccessible(page, 'Create')
    const create = page.getByRole('button', { name: 'Create the vault' })
    await create.click()
    await expect(page.getByText('Confirm all three points')).toBeVisible()
    expect(wallet.calls).not.toContain('eth_sendTransaction')
    expect(await client.getCode({ address })).toBeUndefined()
    for (const box of await page.getByRole('checkbox').all()) await box.check()
    await create.click()
    await expect(page.getByRole('heading', { name: 'Your vault', exact: true })).toBeVisible()
    expect(await client.getCode({ address })).toBeDefined()
  })

  await test.step('deposit', async () => {
    await page.getByLabel('Deposit from MetaMask').fill('0.25')
    await page.getByRole('button', { name: 'Deposit', exact: true }).click()
    await expect(page.getByText('Deposited 0.25 ETH')).toBeVisible()
    await expect(page.locator('.balance')).toHaveText('0.25 ETH')
    expect(await client.getBalance({ address })).toBe(parseEther('0.25'))
    await expect(page.getByText('No payments yet')).toBeVisible()
    await expectAccessible(page, 'Vault')
  })

  const recipient = newAddress()
  await test.step('review', async () => {
    await page.getByRole('link', { name: 'Send ETH' }).click()
    await expectAccessible(page, 'Send')
    await page.getByLabel('Recipient address').fill(recipient)
    await page.getByLabel('Amount in ETH').fill('0.0123456789')
    await page.getByRole('button', { name: 'Review the payment' }).click()
    await expect(page.getByRole('heading', { name: 'Review the payment' })).toBeFocused()
    await expect(page.getByText(recipient)).toBeVisible()
    await expect(page.getByText('0.0123456789 ETH')).toBeVisible()
    await expect(page.getByText('Ethereum Sepolia (testnet)')).toBeVisible()
    await expect(page.getByText(/^0x[0-9a-f]{64}$/)).toBeVisible()
    await expectAccessible(page, 'Review')
  })
  const hash = await page.getByText(/^0x[0-9a-f]{64}$/).innerText()

  await test.step('approve twice', async () => {
    await page.getByRole('button', { name: 'Continue to the two approvals' }).click()
    await expect(page.getByRole('button', { name: 'Sign with the Snap and send' })).toBeHidden()
    await expectAccessible(page, 'Approval 1')
    await page.getByRole('button', { name: 'Sign with MetaMask' }).click()
    await expect(page.getByRole('heading', { name: 'Now approve with the Snap' })).toBeFocused()
    expect(wallet.calls).not.toContain('qs_signHybrid') // nothing opens by itself
    await expect(page.locator('.hash-check')).toHaveText(hash.slice(0, 18))
    await expectAccessible(page, 'Approval 2')
    await page.getByRole('button', { name: 'Sign with the Snap and send' }).click()
    await expect(page.getByRole('heading', { name: 'Payment sent' })).toBeVisible({ timeout: 40_000 })
    expect(wallet.dialogs.at(-1)).toContain(hash.slice(0, 18))
    await expectAccessible(page, 'Payment sent')
  })
  expect(await client.getBalance({ address: recipient })).toBe(parseEther('0.0123456789'))

  await test.step('proof', async () => {
    await page.getByRole('link', { name: 'See the proof' }).click()
    await expect(page.getByText('This transfer was approved by two signatures')).toBeVisible()
    await expect(page.getByText('All 8 passed')).toBeVisible()
    await expect(page.getByText(hash).first()).toBeVisible()
    await page.goBack()
  })

  await test.step('history', async () => {
    await page.getByRole('link', { name: 'Vault', exact: true }).click()
    const row = page.getByRole('row').nth(1)
    await expect(row).toContainText(hash.slice(0, 12))
    await expect(row).toContainText('Sent')
    await expect(row).toContainText('2 of 2')
    await expectAccessible(page, 'History')
    await row.getByRole('link', { name: /proof/i }).click()
    await expect(page.getByText('All 8 passed')).toBeVisible()
  })
  expect(wallet.calls.filter((method) => method === 'eth_signTypedData_v4')).toHaveLength(1)
  expect(SNAP_ID).toBe('npm:@quantumshield-js/snap')
})
