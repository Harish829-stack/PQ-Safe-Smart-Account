import type { Page } from '@playwright/test'
import { type Address, parseEther } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { client, env, expect, expectAccessible, newAddress, node, test } from './fixtures.ts'
import { MockBrowserFlask } from './mock-browser-wallet.ts'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const done = (page: Page, name: string) => expect(heading(page, name)).toBeFocused({ timeout: 40_000 })
const key = (page: Page, number: 1 | 2) => page.getByRole('region', { name: `Key ${number}` })
const alert = (page: Page) => page.getByRole('main').getByRole('alert')
const signatures = ({ flask: { calls } }: MockBrowserFlask) =>
  calls.filter((method) => ['eth_signTypedData_v4', 'pq_signTypedData'].includes(method))

async function newWallet(page: Page) {
  const wallet = new MockBrowserFlask(env('E2E_RPC_URL'))
  await node.setBalance({ address: wallet.account.address, value: parseEther('10') })
  await wallet.install(page)
  return wallet
}

/** The whole way to a vault with ETH: two clicks. */
async function openNewVault(page: Page, balance = '0.01') {
  await page.goto('/vault')
  await button(page, 'Connect MetaMask').click()
  await button(page, 'Create the vault with 0.01 ETH').click()
  await expect(page.locator('.balance')).toHaveText('0.01 ETH')
  if (balance === '0.01') return
  const vault = page.getByRole('region', { name: 'Balance' }).locator('.mono')
  await node.setBalance({ address: (await vault.getAttribute('title')) as Address, value: parseEther(balance) })
}

test('from an empty wallet to a proven payment in three clicks', async ({ page }) => {
  const wallet = await newWallet(page)
  wallet.chainId = 1 // the first click also switches the network
  wallet.flask.chainId = 1
  await page.goto('/vault')
  await expectAccessible(page, 'Start')
  await expect(page.getByRole('listitem').filter({ hasText: 'Install MetaMask Flask' })).toContainText('Installed')
  expect(wallet.calls).not.toContain('wallet_requestPermissions') // nothing opens by itself

  await button(page, 'Connect MetaMask').click()
  await expect(heading(page, 'Create your vault')).toBeVisible()
  expect(wallet.calls.filter((method) => /^wallet_(?:requestPermissions|switchEthereumChain)$/.test(method))).toEqual([
    'wallet_requestPermissions',
    'wallet_switchEthereumChain',
  ])
  await expectAccessible(page, 'Create')

  await button(page, 'Create the vault with 0.01 ETH').click()
  await expect(page.locator('.balance')).toHaveText('0.01 ETH')
  await expect(key(page, 2)).toContainText('ML-DSA-44')
  await expectAccessible(page, 'Vault')

  // The first payment is filled in: 0.001 ETH to the visitor's own account.
  wallet.flask.shown.length = 0
  await button(page, 'Send 0.001 ETH').click()
  await done(page, '0.001 ETH sent')
  await expect(page.getByText('8 of 8 checks passed')).toBeVisible()
  await expectAccessible(page, 'Sent')
  expect(wallet.flask.shown).toHaveLength(2)
  for (const { primaryType, message } of wallet.flask.shown) {
    expect(primaryType).toBe('Payment')
    expect(message).toMatchObject({ amount: '0.001 ETH', to: wallet.account.address })
  }
  await page.getByRole('link', { name: 'See the proof' }).click()
  await expect(page.getByText('All 8 passed')).toBeVisible()
})

test('a vault that replaces both keys', async ({ page }) => {
  test.setTimeout(240_000)
  const wallet = await newWallet(page)
  const secondOwner = privateKeyToAccount(generatePrivateKey())
  await page.goto('/vault')
  await button(page, 'Connect MetaMask').click()
  await page.getByRole('radio', { name: /^ML-DSA-65/ }).check()
  await page.getByRole('radio', { name: 'Later' }).check()
  await button(page, 'Create the vault').click()
  await expect(page.locator('.balance')).toHaveText('0 ETH')
  await expect(button(page, 'Send 0.001 ETH')).toBeDisabled()
  await expectAccessible(page, 'Empty vault')
  await page.getByLabel('Add from MetaMask').fill('abc')
  await button(page, 'Add test ETH').click()
  await expect(alert(page)).toContainText('Enter an amount in ETH')
  await page.getByLabel('Add from MetaMask').fill('5')
  await button(page, 'Add test ETH').click()
  await expect(page.locator('.balance')).toHaveText('5 ETH')
  await page.getByText('Contracts behind this vault').click()
  const address = await page.locator('.activity .record .mono').first().innerText()

  await test.step('a payment to somebody else, with what both wallets show', async () => {
    const to = newAddress()
    await page.getByLabel('To', { exact: true }).fill(to)
    await page.getByLabel('Amount in ETH').fill('0.002')
    wallet.flask.shown.length = 0
    wallet.flask.refuse.add('pq_signTypedData')
    await button(page, 'Send 0.002 ETH').click()
    await expect(alert(page)).toContainText('You declined the request')
    const row = (name: string) => page.locator('.message .record > div').filter({ hasText: new RegExp(`^${name}`) })
    await expect(row('Amount')).toContainText('0.002 ETH')
    await expect(row('To')).toContainText(to)
    const fee = await row('Max fee').locator('dd').innerText()
    await expectAccessible(page, 'Declined')
    wallet.flask.refuse.clear()
    await button(page, 'Open PQ Signer again').click()
    await done(page, '0.002 ETH sent')
    // The page showed exactly what both wallets got.
    expect(wallet.flask.shown).toHaveLength(2)
    for (const { message } of wallet.flask.shown)
      expect(message).toMatchObject({ amount: '0.002 ETH', to, maxFee: fee })
    expect(await client.getBalance({ address: to })).toBe(parseEther('0.002'))
    await button(page, 'Back to the vault').click()
  })

  await test.step('another algorithm, with one click', async () => {
    await button(page, 'Switch the algorithm').click()
    await page.getByRole('radio', { name: /^Falcon-512/ }).check()
    await expectAccessible(page, 'Switch the algorithm')
    await button(page, 'Switch to Falcon-512').click()
    await done(page, 'Key 2 is Falcon-512 now')
    await button(page, 'Back to the vault').click()
    await expect(key(page, 2)).toContainText('Falcon-512')
  })

  await test.step('another owner', async () => {
    await button(page, 'Replace key 1').click()
    await expect(page.getByText('This page can use only one account so far')).toBeVisible()
    await expect(button(page, 'Replace the key')).toBeDisabled()
    wallet.flask.accounts.push(secondOwner)
    await button(page, 'Let this page use another account').click()
    await page.getByRole('radio', { name: secondOwner.address }).check()
    await expectAccessible(page, 'Replace key 1')
    await button(page, 'Replace the key').click()
    await done(page, 'Key 1 is replaced')
    await expect(page.getByText(`Write down the vault’s address, ${address}`)).toBeVisible()
    await button(page, 'Back to the vault').click()
    await expect(key(page, 1).locator('.mono')).toHaveAttribute('title', secondOwner.address)
    await expect(page.locator('.skeleton')).toHaveCount(0) // the form stays, with what is in it
    await page.getByLabel('To', { exact: true }).fill(newAddress())
    await page.getByLabel('Amount in ETH').fill('0.001')
    await button(page, 'Send 0.001 ETH').click()
    await done(page, '0.001 ETH sent')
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
    const vault = page.getByRole('region', { name: 'Balance' }).locator('.mono')
    wallet.flask.accounts.splice(0, 1) // only the second owner stays connected
    await page.goto('/vault')
    await expect(vault).toHaveAttribute('title', address)
    await page.evaluate(() => window.localStorage.removeItem('pq-vault:v3-vaults'))
    await page.reload()
    await expect(heading(page, 'Create your vault')).toBeVisible()
    await button(page, 'Open a vault by its address').click()
    await page.getByLabel('Vault address').fill(newAddress())
    await button(page, 'Open the vault').click()
    await expect(page.getByText('no version 3 vault at this address')).toBeVisible()
    await expectAccessible(page, 'Open by address')
    await page.getByLabel('Vault address').fill(address)
    await button(page, 'Open the vault').click()
    await expect(vault).toHaveAttribute('title', address)
    await expect(heading(page, 'Send ETH')).toBeVisible()
  })
})

test.describe('when something fails', () => {
  /** Changes what the page gets for some requests, like a node or a bundler in trouble. Returns how often it did. */
  async function trouble(page: Page, path: 'rpc' | 'bundler', method: string, answer: object | 'none', times = 1_000) {
    const seen = { count: 0 }
    await page.route(`**/api/${path}`, (route) => {
      const { id, method: asked } = route.request().postDataJSON()
      if (asked !== method || seen.count >= times) return route.fallback()
      seen.count++
      return answer === 'none'
        ? route.abort('connectionfailed')
        : route.fulfill({ json: { jsonrpc: '2.0', id, ...answer } })
    })
    return seen
  }

  test('a refusal anywhere on the way goes on from there', async ({ page }) => {
    const wallet = await newWallet(page)
    await page.goto('/vault')
    for (const [refused, on] of [
      ['wallet_requestPermissions', wallet],
      ['wallet_requestSnaps', wallet.flask],
    ] as const) {
      on.refuse.add(refused)
      await button(page, 'Connect MetaMask').click()
      await expect(alert(page)).toContainText('You declined the request')
      on.refuse.clear()
    }
    await button(page, 'Connect MetaMask').click()
    expect(wallet.calls.filter((method) => method === 'wallet_requestPermissions')).toHaveLength(2)

    // A refused transaction doesn't leave a second key behind.
    wallet.refuse.add('eth_sendTransaction')
    await button(page, 'Create the vault with 0.01 ETH').click()
    await expect(alert(page)).toContainText('You declined the request')
    wallet.refuse.clear()
    await button(page, 'Create the vault with 0.01 ETH').click()
    await expect(page.locator('.balance')).toHaveText('0.01 ETH')
    expect(wallet.flask.keys).toHaveLength(1)

    wallet.flask.calls.length = 0
    wallet.flask.refuse.add('eth_signTypedData_v4')
    await button(page, 'Send 0.001 ETH').click()
    await expect(key(page, 1)).toContainText('Waiting for you')
    await expect(alert(page)).toContainText('You declined the request')
    wallet.flask.refuse.clear()
    await button(page, 'Open MetaMask again').click()
    await done(page, '0.001 ETH sent')
    expect(signatures(wallet)).toEqual(['eth_signTypedData_v4', 'eth_signTypedData_v4', 'pq_signTypedData'])
  })

  test('without test ETH, the page says where to get some and goes on when it arrives', async ({ page }) => {
    const wallet = new MockBrowserFlask(env('E2E_RPC_URL'))
    await wallet.install(page)
    await page.goto('/vault')
    await button(page, 'Connect MetaMask').click()
    await expect(page.getByText('Your MetaMask account has no test ETH yet')).toBeVisible()
    await expect(button(page, /^Create the vault/)).toBeDisabled()
    await expectAccessible(page, 'No test ETH')
    await node.setBalance({ address: wallet.account.address, value: parseEther('10') })
    await expect(button(page, 'Create the vault with 0.01 ETH')).toBeEnabled()
  })

  test('a node that answers “0x” is read again, and never shown as such', async ({ page }) => {
    await newWallet(page)
    await openNewVault(page, '1')
    const once = await trouble(page, 'rpc', 'eth_call', { result: '0x' }, 1)
    await button(page, 'Send 0.001 ETH').click()
    await done(page, '0.001 ETH sent') // nobody noticed
    expect(once.count).toBe(1)
    await button(page, 'Back to the vault').click()

    await trouble(page, 'rpc', 'eth_call', { result: '0x' })
    await button(page, 'Use my MetaMask account').click()
    await button(page, 'Send 0.001 ETH').click()
    await expect(alert(page).locator('.notice-title')).toHaveText('Sepolia’s node gave no complete answer.')
    await expect(alert(page)).toContainText('Your vault and its ETH are not affected')
    await expect(alert(page).getByText('0x')).toBeHidden()
    await page.unrouteAll()
    await button(page, 'Try again').click()
    await done(page, '0.001 ETH sent')
  })

  test('trouble of the bundler is never shown as a problem of the vault', async ({ page }) => {
    const wallet = await newWallet(page)
    await openNewVault(page, '5')
    wallet.flask.calls.length = 0
    // Pimlico's answer when its own simulation fails, although the vault has plenty of ETH.
    const error = { code: -32521, message: 'UserOperation reverted during simulation with reason: 0x' }
    await trouble(page, 'bundler', 'eth_estimateUserOperationGas', { error })
    await button(page, 'Send 0.001 ETH').click()
    await expect(alert(page).locator('.notice-title')).toContainText(
      'The bundler, which carries payments to Sepolia, refused',
    )
    await expect(alert(page)).toContainText('its balance is not the reason')
    await expect(alert(page)).not.toContainText('cannot pay')
    await page.unrouteAll()

    await trouble(page, 'bundler', 'pimlico_getUserOperationGasPrice', 'none')
    await button(page, 'Try again').click()
    await expect(alert(page).locator('.notice-title')).toContainText('is not answering')
    await expect(page.getByRole('banner').getByRole('status')).toContainText('payments delayed')
    await button(page, 'Edit the payment').click()
    await expect(page.getByText('Payments work again as soon as it answers')).toBeVisible()
    await expectAccessible(page, 'Bundler not answering')
    expect(signatures(wallet)).toEqual([]) // nobody signed for nothing
    await button(page, 'Check again').click()
    await page.unrouteAll() // the page can notice it by itself before the next click
    await expect(async () => {
      if (await button(page, 'Check again').isVisible()) await button(page, 'Check again').click()
      await expect(page.getByRole('banner').getByRole('status')).toContainText('block', { timeout: 1_000 })
    }).toPass()
    await button(page, 'Send 0.001 ETH').click()
    await done(page, '0.001 ETH sent')
  })

  test('a payment that the vault can’t cover is stopped before anybody signs', async ({ page }) => {
    const wallet = await newWallet(page)
    await openNewVault(page)
    wallet.flask.calls.length = 0
    await page.getByLabel('Amount in ETH').fill('0.02')
    await button(page, 'Send 0.02 ETH').click()
    await expect(alert(page)).toHaveText('The vault holds 0.01 ETH.')
    await page.getByLabel('Amount in ETH').fill('0.01')
    await button(page, 'Send 0.01 ETH').click()
    await expect(alert(page)).toContainText('The vault cannot pay for this and the network fee')
    await button(page, 'Edit the payment').click()
    await expect(page.getByLabel('Amount in ETH')).toHaveValue('0.01') // the form keeps what was in it
    expect(signatures(wallet)).toEqual([])
  })

  test('no answer after both signatures: the same payment is submitted again', async ({ page }) => {
    const wallet = await newWallet(page)
    await openNewVault(page)
    wallet.flask.calls.length = 0
    await trouble(page, 'bundler', 'eth_sendUserOperation', 'none')
    await button(page, 'Send 0.001 ETH').click()
    await expect(alert(page)).toContainText('The payment may still go through')
    await page.unrouteAll()
    await button(page, 'Submit it again').click()
    await done(page, '0.001 ETH sent')
    expect(signatures(wallet)).toHaveLength(2)
  })

  test('another network in the middle of a payment', async ({ page }) => {
    const wallet = await newWallet(page)
    await openNewVault(page)
    wallet.flask.refuse.add('eth_signTypedData_v4')
    await button(page, 'Send 0.001 ETH').click()
    await expect(alert(page)).toContainText('You declined the request')
    wallet.flask.refuse.clear()
    wallet.chainId = 1 // without an event, as if the page had missed it
    await button(page, 'Open MetaMask again').click()
    await expect(alert(page)).toContainText('MetaMask is on another network')
    await button(page, 'Switch to Sepolia').click()
    await done(page, '0.001 ETH sent')
  })
})

test.describe('on a small screen, 320 pixels wide', () => {
  test.use({ viewport: { width: 320, height: 640 } })
  test('every screen fits and passes the automatic checks', async ({ page }) => {
    const wallet = await newWallet(page)
    await page.goto('/vault')
    await expectAccessible(page, 'Start')
    await button(page, 'Connect MetaMask').click()
    await expect(heading(page, 'Create your vault')).toBeVisible()
    await expectAccessible(page, 'Create')
    await button(page, 'Create the vault with 0.01 ETH').click()
    await expect(page.locator('.balance')).toHaveText('0.01 ETH')
    await expectAccessible(page, 'Vault')
    wallet.flask.refuse.add('eth_signTypedData_v4')
    await button(page, 'Send 0.001 ETH').click()
    await expect(alert(page)).toContainText('You declined the request')
    await expectAccessible(page, 'Declined')
    wallet.flask.refuse.clear()
    await button(page, 'Open MetaMask again').click()
    await done(page, '0.001 ETH sent')
    await expectAccessible(page, 'Sent')
  })
})
