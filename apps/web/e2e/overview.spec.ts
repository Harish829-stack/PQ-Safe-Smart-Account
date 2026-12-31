import type { Page } from '@playwright/test'
import { decodeSignature, invertByte } from '@pq-vault/signing'
import { slice } from 'viem'
import { PAYMENT } from '../components/landing/payment.ts'
import { recordedPayment } from '../lib/recorded-payment.ts'
import { env, expect, expectAccessible, test } from './fixtures.ts'
import { MockBrowserFlask } from './mock-browser-wallet.ts'

/** Part of the changed signature, around a byte, as it has to appear in a request. */
const changedAt = (position: number) => {
  const { mldsa } = decodeSignature(recordedPayment.packed.signature)
  return slice(invertByte(mldsa, position).changed, position - 20, position + 20).slice(2)
}
const attack = (page: Page) => page.getByRole('button', { name: 'Run the attack' })
const target = (page: Page, name: string) => page.getByRole('article').filter({ hasText: name })

for (const [size, viewport] of [
  ['a large', { width: 1280, height: 800 }],
  ['a small', { width: 320, height: 640 }],
] as const)
  test.describe(`on ${size} screen`, () => {
    test.use({ viewport })
    test('one click shows the risk and the fix, without a wallet', async ({ page }) => {
      await page.goto('/')
      await expect(page.getByText('Money gone')).toBeHidden()
      await expectAccessible(page, 'Overview')

      await attack(page).click()
      await expect(target(page, 'Ordinary account')).toContainText('Money gone')
      await expect(target(page, 'PQ Vault')).toContainText('Refused')
      for (const summary of await page.locator('summary').all()) await summary.click()
      const answers = page.locator('.break-it tbody tr')
      await expect(answers).toHaveCount(4)
      await expect(answers.nth(2)).toContainText(/The vault.*real signature.*0x00000000…0000.*Accepted/)
      await expect(answers.nth(3)).toContainText(/The vault.*changed signature.*0x00000000…0001.*Refused/)
      await expectAccessible(page, 'Overview after the attack, with all details')
    })
  })

test('the visitor picks the byte, and the page shows what was asked and answered', async ({ page }) => {
  await page.goto('/')
  await attack(page).click()
  const record = page.locator('.live-record')
  await expect(record.getByText('Refused')).toHaveCount(2)
  await expect(record.getByRole('link', { name: PAYMENT.vault.slice(0, 10) }).first()).toHaveAttribute(
    'href',
    `https://sepolia.etherscan.io/address/${PAYMENT.vault}`,
  )
  await expect(
    record
      .locator('tbody tr')
      .nth(3)
      .getByRole('link', { name: /^[\d,]+ on Etherscan$/ }),
  ).toHaveAttribute('href', /^https:\/\/sepolia\.etherscan\.io\/block\/\d+$/)

  await record.getByLabel('Byte', { exact: true }).fill('1234')
  const asked = page.waitForRequest((request) => {
    const body = request.postDataJSON()
    return body?.method === 'eth_call' && body.params[0].data.includes(changedAt(1233))
  })
  await record.getByRole('button', { name: 'Change it and ask Sepolia' }).click()
  await asked // the request really carries the byte that the page names
  await expect(record.locator('.live-change')).toContainText('Byte 1,234:')
  await expect(record.getByText('Refused')).toHaveCount(2)

  await record.locator('canvas').click({ position: { x: 3, y: 3 } })
  await expect(record.locator('.live-change')).toContainText('Byte 1:')
  await expect(record.getByText('Refused')).toHaveCount(2)
  await page.getByText('Repeat it without this website').click()
  await expect(record.getByText(`node try-to-forge.mjs ${PAYMENT.transaction} --byte 1`)).toBeVisible()
  await expect(record.locator('.raw')).toContainText('"method": "eth_call"')
  await expect(record.locator('.raw')).toContainText(`"to": "${PAYMENT.vault}"`)
  await expect(record.locator('.raw')).toContainText(`→ 0x${'0'.repeat(63)}1`)
})

test('a button that waits stays readable under the pointer', async ({ page }) => {
  await page.route('**/api/rpc', () => {}) // Sepolia never answers
  await page.goto('/')
  await attack(page).click() // the pointer stays on the button
  await expect(page.getByRole('button', { name: 'Asking the vault on Sepolia…' })).toBeVisible()
  await expectAccessible(page, 'Overview during the attack')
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
  await expectAccessible(page, 'Overview after an attack without an answer')
  await expect(page.getByText('Money gone')).toBeHidden()
  await expect(page.getByText('Refused', { exact: true })).toBeHidden()
})

test('the overview leads to the video, the proof and the vault', async ({ page, request }) => {
  await page.goto('/')
  for (const file of ['/how-it-works.mp4', '/how-it-works.png']) expect((await request.get(file)).status()).toBe(200)
  // While the page streams in, React can hold a second, hidden copy for a moment.
  await expect(page.locator('video')).toHaveCount(1)
  await expect(page.locator('video')).toBeVisible()
  await page.getByRole('link', { name: 'Vault', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Set up your vault' })).toBeVisible()
  await expectAccessible(page, 'Vault without a wallet')
  await page.getByRole('link', { name: 'check a real payment' }).click()
  await expect(page.getByRole('heading', { name: 'Check a payment' })).toBeVisible()
})

test.describe('the three steps of the setup', () => {
  const step = (page: Page, title: string) =>
    page
      .locator('.start-steps')
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: title }) })

  test('all three are on the first screen, and lead to MetaMask’s store page', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto('/')
    const get = page.getByRole('link', { name: 'Get MetaMask Flask' })
    for (const action of [
      get,
      page.getByRole('button', { name: 'Connect MetaMask' }),
      page.getByRole('link', { name: 'Create a vault' }),
    ])
      await expect(action).toBeInViewport({ ratio: 1 })
    await expect(get).toHaveAttribute(
      'href',
      /^https:\/\/chromewebstore\.google\.com\/detail\/[a-z-]+\/ljfoeinjpaedjfecbmggjgodbgkmjkjk$/,
    )
    await expect(step(page, 'Install MetaMask Flask')).toHaveAttribute('aria-current', 'step')
    await expect(page.getByRole('button', { name: 'Connect MetaMask' })).toBeDisabled()
  })

  test('with Flask, one click connects and adds the signer, and nothing is asked before it', async ({ page }) => {
    const wallet = new MockBrowserFlask(env('E2E_RPC_URL'))
    await wallet.install(page)
    await page.goto('/')
    await expect(step(page, 'Install MetaMask Flask').getByText('Installed', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Get MetaMask Flask' })).toBeHidden()
    const connect = step(page, 'Connect and add PQ Signer')
    await expect(connect.getByRole('button', { name: 'Connect MetaMask' })).toBeEnabled()
    expect(wallet.calls).not.toContain('wallet_requestPermissions')
    expect(wallet.flask.calls.filter((method) => method !== 'wallet_getSnaps')).toEqual([])

    wallet.flask.refuse.add('wallet_requestSnaps')
    await connect.getByRole('button', { name: 'Connect MetaMask' }).click()
    await expect(page.getByRole('main').getByRole('alert')).toContainText('You declined the request')
    wallet.flask.refuse.clear()
    await connect.getByRole('button', { name: 'Connect MetaMask' }).click()
    await expect(connect.getByText('Connected', { exact: true })).toBeVisible()
    await expect(connect.getByRole('button')).toHaveCount(0)
    await expectAccessible(page, 'Setup with Flask')
    await page.getByRole('link', { name: 'Create a vault' }).click()
    await expect(page.getByRole('heading', { name: 'Create your vault' })).toBeVisible()
  })
})
