import { predictVault, type Vault } from '@pq-vault/signing'
import type { Page } from '@playwright/test'
import { parseEther, parseGwei, toHex } from 'viem'
import { client, deployment, expect, newAddress, node, payElsewhere, test } from './fixtures.ts'
import type { MockBrowserWallet } from './mock-browser-wallet.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name })
const heading = (page: Page, name: string) => page.getByRole('heading', { name })
// Next.js has an alert of its own outside <main>, which announces page changes.
const alert = (page: Page) => page.getByRole('main').getByRole('alert')
const signatures = (wallet: MockBrowserWallet) =>
  wallet.calls.filter((method) => ['eth_signTypedData_v4', 'qs_signHybrid'].includes(method))

async function review(page: Page, to = newAddress(), amount = '0.01') {
  await page.getByRole('link', { name: 'Send', exact: true }).click()
  await page.getByLabel('Recipient address').fill(to)
  await page.getByLabel('Amount in ETH').fill(amount)
  await button(page, 'Review the payment').click()
  return to
}
async function continueToApprovals(page: Page) {
  await button(page, 'Continue to the two approvals').click()
  await expect(button(page, 'Sign with MetaMask')).toBeVisible()
}
async function signFirst(page: Page) {
  await button(page, 'Sign with MetaMask').click()
  await expect(heading(page, 'Now approve with the Snap')).toBeVisible()
}
const signSecond = (page: Page) => button(page, 'Sign with the Snap and send').click()
async function expectPaid(page: Page, to: `0x${string}`, amount = '0.01') {
  await expect(heading(page, 'Payment sent')).toBeVisible({ timeout: 40_000 })
  expect(await client.getBalance({ address: to })).toBe(parseEther(amount))
}
/** A MOCK answer from the bundler to one method. All other requests go to the real local bundler. */
async function mockBundlerAnswer(page: Page, method: string, answer: unknown | 'no answer') {
  await page.route('**/api/bundler', async (route) => {
    const request = route.request().postDataJSON()
    if (request.method !== method) return route.fallback()
    if (answer === 'no answer') return route.abort('connectionfailed')
    return route.fulfill({ json: { jsonrpc: '2.0', id: request.id, ...(answer as object) } })
  })
}

test.describe('in the wallet', () => {
  test('a refusal at either approval can be tried again, without repeating the other one', async ({
    page,
    wallet,
    vault: _,
  }) => {
    const to = await review(page)
    await continueToApprovals(page)

    wallet.refuse.add('eth_signTypedData_v4')
    await button(page, 'Sign with MetaMask').click()
    await expect(alert(page)).toContainText('You declined the request in MetaMask, so nothing was sent')
    wallet.refuse.clear()
    await signFirst(page)

    wallet.refuse.add('qs_signHybrid')
    await signSecond(page)
    await expect(alert(page)).toContainText('You declined the request')
    expect(await client.getBalance({ address: to })).toBe(0n)
    wallet.refuse.clear()
    await signSecond(page)
    await expectPaid(page, to)
    expect(signatures(wallet)).toEqual([
      'eth_signTypedData_v4',
      'eth_signTypedData_v4',
      'qs_signHybrid',
      'qs_signHybrid',
    ])
  })

  test('a refusal to connect, switch, install or create a key can be tried again', async ({ page, wallet }) => {
    wallet.chainId = 1
    wallet.snapVersion = undefined
    await page.goto('/')
    for (const [method, name] of [
      ['wallet_requestPermissions', 'Connect MetaMask'],
      ['wallet_switchEthereumChain', 'Switch to Sepolia'],
      ['wallet_requestSnaps', 'Install the Snap'],
      ['qs_generateKeyPair', 'Create the ML-DSA key'],
    ] as const) {
      wallet.refuse.add(method)
      await button(page, name).click()
      await expect(alert(page)).toContainText('You declined the request')
      wallet.refuse.clear()
      await button(page, name).click()
      await expect(button(page, name)).toBeHidden()
    }
    await expect(page.getByRole('link', { name: 'Continue to your vault' })).toBeVisible()
  })

  test('another network during a payment', async ({ page, wallet, vault: _ }) => {
    const to = await review(page)
    await continueToApprovals(page)
    await wallet.changeNetwork(1)
    await button(page, 'Sign with MetaMask').click()
    await expect(alert(page)).toContainText('MetaMask is on another network')
    expect(signatures(wallet)).toEqual([])
    await button(page, 'Switch to Sepolia').click()
    await expect(alert(page)).toBeHidden()
    await signFirst(page)
    await signSecond(page)
    await expectPaid(page, to)
  })

  test('another account during a payment', async ({ page, wallet, vault }) => {
    await review(page)
    await continueToApprovals(page)
    wallet.account = wallet.anotherAccount()
    await button(page, 'Sign with MetaMask').click()
    await expect(alert(page)).toContainText(`MetaMask is not connected with the owner of the vault`)
    await expect(alert(page)).toContainText(vault.owner)
    expect(signatures(wallet)).toEqual([])
  })

  test('a missing or outdated Snap, during setup and during a payment', async ({ page, wallet, vault: _ }) => {
    await review(page)
    await continueToApprovals(page)
    wallet.snapVersion = undefined
    await button(page, 'Sign with MetaMask').click()
    await expect(alert(page)).toContainText('does not have version 0.1.5 of the QuantumShield Snap')

    wallet.snapVersion = '0.1.4'
    await page.goto('/')
    await expect(button(page, 'Install the Snap')).toBeVisible()
    wallet.snapToInstall = '0.1.4' // for example when MetaMask keeps the old one
    await button(page, 'Install the Snap').click()
    await expect(alert(page)).toContainText('does not have version 0.1.5')
  })

  test('a Snap without the key of this vault', async ({ page, wallet, vault: _ }) => {
    await review(page)
    await continueToApprovals(page)
    await signFirst(page)
    wallet.forgetSnapKeys()
    await signSecond(page)
    await expect(alert(page)).toContainText('does not have this vault’s ML-DSA key')

    await page.goto('/')
    await expect(button(page, 'Create the ML-DSA key')).toBeVisible()
  })
})

test.describe('in the payment', () => {
  test('a wrong address or amount, too little ETH, and a recipient that refuses it', async ({
    page,
    wallet,
    vault,
  }) => {
    await review(page, '0x1234', 'abc')
    await expect(page.getByText('Enter a full Ethereum address')).toBeVisible()
    await expect(page.getByText('Enter an amount in ETH')).toBeVisible()
    await expect(page.getByLabel('Recipient address')).toHaveAttribute('aria-invalid', 'true')

    await review(page, vault.address)
    await expect(page.getByText('This is the vault’s own address')).toBeVisible()

    await review(page, newAddress(), '2')
    await expect(alert(page)).toContainText('The vault does not have that much ETH')
    await review(page, newAddress(), '1')
    await expect(alert(page)).toContainText('The vault cannot pay for this and the network fee')

    const refuses = newAddress()
    await node.setCode({ address: refuses, bytecode: '0x5f5ffd' })
    await review(page, refuses)
    await expect(alert(page)).toContainText('The recipient does not accept this payment')
    expect(signatures(wallet)).toEqual([])
  })

  test('another payment from the same vault in the meantime needs a new review and both signatures', async ({
    page,
    wallet,
    vault,
  }) => {
    const to = await review(page)
    await continueToApprovals(page)
    await signFirst(page)
    await payElsewhere(wallet, vault)
    wallet.calls.length = 0
    await signSecond(page)
    await expect(alert(page)).toContainText('The vault sent another payment after you prepared this one')

    await button(page, 'Review it again').click()
    await expect(page.getByText('so this payment was prepared again')).toBeVisible()
    await continueToApprovals(page)
    await signFirst(page)
    await signSecond(page)
    await expectPaid(page, to)
    expect(signatures(wallet)).toEqual(['qs_signHybrid', 'eth_signTypedData_v4', 'qs_signHybrid'])
  })

  test('a payment that is prepared again before anything is signed', async ({ page, wallet, vault }) => {
    await review(page)
    await expect(heading(page, 'Review the payment')).toBeVisible()
    await payElsewhere(wallet, vault)
    await button(page, 'Continue to the two approvals').click()
    await expect(page.getByText('so this payment was prepared again')).toBeVisible()
    await continueToApprovals(page)
  })

  test('the payment fails after both signatures were accepted', async ({ page, vault: _ }) => {
    const to = await review(page)
    await continueToApprovals(page)
    await signFirst(page)
    await node.setCode({ address: to, bytecode: '0x5f5ffd' }) // the recipient starts to refuse ETH
    await signSecond(page)
    await expect(heading(page, 'The payment failed')).toBeVisible({ timeout: 40_000 })
    await expect(alert(page)).toContainText('The vault paid the network fee')
    await page.getByRole('link', { name: 'See the vault’s payments' }).click()
    await expect(page.getByRole('row').nth(1)).toContainText('Failed, fee paid')
  })
})

test.describe('in the bundler', () => {
  test('fees that rose after signing need a new review and both signatures', async ({ page, wallet, vault: _ }) => {
    const to = await review(page)
    await continueToApprovals(page)
    await signFirst(page)
    const error = { code: -32602, message: 'maxFeePerGas must be at least 5000000000 (current maxFeePerGas: 1)' }
    await mockBundlerAnswer(page, 'eth_sendUserOperation', { error })
    await signSecond(page)
    await expect(alert(page)).toContainText('Network fees went up while you were signing')
    await page.unroute('**/api/bundler')

    await button(page, 'Review it again').click()
    await continueToApprovals(page)
    await signFirst(page)
    await signSecond(page)
    await expectPaid(page, to)
    expect(signatures(wallet)).toHaveLength(4)
  })

  test('fees that rose during the review are shown before signing', async ({ page, wallet, vault: _ }) => {
    await review(page)
    await expect(heading(page, 'Review the payment')).toBeVisible()
    const high = toHex(parseGwei('100'))
    const result = { standard: { maxFeePerGas: high, maxPriorityFeePerGas: high } }
    await mockBundlerAnswer(page, 'pimlico_getUserOperationGasPrice', { result })
    const before = await page.locator('dt:text("Maximum fee") + dd').innerText()
    await button(page, 'Continue to the two approvals').click()
    await expect(page.getByText('so this payment was prepared again')).toBeVisible()
    await expect(page.locator('dt:text("Maximum fee") + dd')).not.toHaveText(before)
    expect(signatures(wallet)).toEqual([])
  })

  test('a rejection shows the bundler’s reason', async ({ page, vault: _ }) => {
    await review(page)
    await continueToApprovals(page)
    await signFirst(page)
    await mockBundlerAnswer(page, 'eth_sendUserOperation', { error: { code: -32500, message: 'mock reason 42' } })
    await signSecond(page)
    await expect(alert(page)).toContainText('mock reason 42')
    await expect(button(page, 'Review it again')).toBeVisible()
    await expect(button(page, 'Submit the same payment again')).toBeHidden()
  })

  test('no answer: the same signed payment is submitted again', async ({ page, wallet, vault: _ }) => {
    const to = await review(page)
    await continueToApprovals(page)
    await signFirst(page)
    await mockBundlerAnswer(page, 'eth_sendUserOperation', 'no answer')
    await signSecond(page)
    await expect(alert(page)).toContainText('The bundler did not answer. The payment may still go through')
    await page.unroute('**/api/bundler')
    await button(page, 'Submit the same payment again').click()
    await expectPaid(page, to)
    expect(signatures(wallet)).toHaveLength(2)
  })

  test('a timeout: the app keeps the payment and checks again', async ({ page, wallet, vault: _ }) => {
    await page.clock.install()
    const to = await review(page)
    await continueToApprovals(page)
    await signFirst(page)
    await mockBundlerAnswer(page, 'eth_getUserOperationReceipt', { result: null })
    await signSecond(page)
    await expect(page.getByText('Waiting for a block')).toBeVisible()
    for (let seconds = 0; seconds <= 180; seconds += 5) {
      await page.clock.runFor(5_000)
      await page.waitForLoadState('networkidle') // or the clock would outrun the answers
    }
    await expect(alert(page)).toContainText('It can still go through, so do not send it again')
    await page.unroute('**/api/bundler')
    await button(page, 'Check again').click()
    await expectPaid(page, to)
    expect(signatures(wallet)).toHaveLength(2)
  })
})

test('a vault that does not match the keys gets no deposit form', async ({ page, wallet, vault }) => {
  // The mock contract answers every call with 32 zero bytes.
  await node.setCode({ address: vault.address, bytecode: '0x60205ff3' })
  await page.goto('/vault')
  await expect(alert(page)).toContainText('does not match. Do not deposit')
  await expect(page.getByLabel('Deposit from MetaMask')).toBeHidden()
  await page.goto('/send')
  await expect(page.getByLabel('Amount in ETH')).toBeHidden()
  expect(wallet.calls).not.toContain('eth_sendTransaction')
})

test('pages without a wallet or a vault say what to do first', async ({ page, wallet: _ }) => {
  for (const path of ['/create', '/vault', '/send']) {
    await page.goto(path)
    await expect(page.getByText('Connect MetaMask first')).toBeVisible()
  }
  await page.getByRole('link', { name: 'Go to Setup' }).click()
  await expect(button(page, 'Connect MetaMask')).toBeVisible()
})

test('two keys have two vaults', async ({ page, wallet, vault }) => {
  await page.goto('/')
  await button(page, 'Create another key').click()
  await page.getByLabel('Name for the key').fill('Second key')
  await button(page, 'Create the ML-DSA key').click()
  await page.getByRole('link', { name: 'Continue to your vault' }).click()
  await expect(page.getByRole('heading', { name: 'Create your vault' })).toBeVisible()
  const second = await predictVault(client, deployment(), {
    owner: wallet.account.address,
    publicKey: (await wallet.snapKeys()).at(-1)?.publicKey as Vault['key']['raw'],
  })
  await expect(page.getByText(second)).toBeVisible()
  await page.goto('/')
  await page.getByRole('radio', { name: /Test key/ }).check()
  await page.getByRole('link', { name: 'Open your vault' }).click()
  await expect(page.getByText(vault.address)).toBeVisible()
})
