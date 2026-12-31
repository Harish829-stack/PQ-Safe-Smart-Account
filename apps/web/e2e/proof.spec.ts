import type { Page } from '@playwright/test'
import { decodeSignature, encodeSignature, invertByte } from '@pq-vault/signing'
import { decodeFunctionData, encodeFunctionData, type Hash, type Hex, parseEther } from 'viem'
import { entryPoint09Abi } from 'viem/account-abstraction'
import { readArtifact } from '../../../contracts/test/integration/local-network.ts'
import { firstPayment, handleOps, signWithNothing } from '../../../packages/signing/test/direct-operations.ts'
import { client, env, expect, expectAccessible, network, newAddress, node, test } from './fixtures.ts'

const main = (page: Page) => page.getByRole('main')
const PROVEN = 'This transfer was approved by two signatures: ECDSA and ML-DSA-65, a NIST post-quantum standard.'
/** Waits for the eight checks and returns the numbers of those that did not pass, with their result. */
async function problems(page: Page) {
  const checks = page.locator('.check')
  await expect(checks).toHaveCount(8)
  const states = await checks.evaluateAll((all) => all.map(({ dataset }) => dataset.status))
  return states.flatMap((state, index) => (state === 'pass' ? [] : [`${index + 1} ${state}`]))
}
interface Request {
  id: number
  method: string
}
/** Changes the real answers of the local node on their way to the page, like a node that lies. */
async function changeAnswers(page: Page, method: string, change: (answer: { result: never }) => object) {
  await page.route('**/api/rpc', async (route) => {
    const request: Request = route.request().postDataJSON()
    if (request.method !== method) return route.fallback()
    const response = await route.fetch()
    return route.fulfill({ json: change(await response.json()) })
  })
}
const deployFake = async (victim: Hex) => {
  const { account } = await network.fundedAccount()
  const { address } = await network.deploy(account, 'FakeVault', [victim])
  await node.setBalance({ address, value: parseEther('1') })
  return { account, address }
}

test('anyone can check a payment, without a wallet', async ({ page, payment }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Proof', exact: true }).click()
  await expectAccessible(page, 'Check a payment')
  await page.getByLabel('Transaction hash').fill('0x1234')
  await page.getByRole('button', { name: 'Check the payment' }).click()
  await expect(main(page).getByRole('alert')).toContainText('Enter a full transaction hash')
  await page.getByLabel('Transaction hash').fill(` ${payment.transaction} `)
  await page.getByRole('button', { name: 'Check the payment' }).click()

  await expect(page.getByText(PROVEN)).toBeVisible()
  await expect(page).toHaveURL(`/proof/${payment.transaction}`)
  expect(await problems(page)).toEqual([])
  await expect(page.getByText('0.0123456789 ETH')).toBeVisible()
  for (const value of [payment.to, payment.vault.address, payment.hash])
    await expect(main(page).getByText(value).first()).toBeVisible()

  await page.getByText('Contracts, signatures, gas and events').click()
  await page.getByText('See what was compared').click()
  const evidence = page.getByRole('region', { name: 'Technical evidence' })
  for (const fact of ['ML-DSA-65, NIST FIPS 204, category 3', '65 bytes', '3,309 bytes', '1,952 bytes'])
    await expect(evidence.getByText(fact).first()).toBeVisible()
  const receipt = await client.getTransactionReceipt({ hash: payment.transaction })
  await expect(evidence.getByText(`${receipt.gasUsed.toLocaleString('en-US')} by the whole transaction`)).toBeVisible()
  await expect(evidence.getByRole('link', { name: env('E2E_VERIFIER') }).first()).toHaveAttribute(
    'href',
    `https://sepolia.etherscan.io/address/${env('E2E_VERIFIER')}`,
  )
  await expectAccessible(page, 'Proof')
})

test('a changed signature is refused by the live contracts', async ({ page, payment }) => {
  await page.goto(`/proof/${payment.transaction}`)
  await page.getByRole('button', { name: 'Change one byte and ask again' }).click()
  const answers = page.getByRole('region', { name: 'Try to forge it' }).locator('tbody tr')
  await expect(answers).toHaveCount(4)
  await expect(answers.nth(0)).toContainText(/verifier.*real signature.*0x024ad318…0000.*Accepted/)
  await expect(answers.nth(1)).toContainText(/verifier.*changed signature.*0xffffffff…0000.*Refused/)
  await expect(answers.nth(2)).toContainText(/vault.*real signature and a valid ECDSA one.*0x00000000…0000.*Accepted/)
  await expect(answers.nth(3)).toContainText(/vault.*changed signature and a valid ECDSA one.*0x00000000…0001.*Refused/)
  await expect(page.getByText('both contracts refused it')).toBeVisible()
  await page.getByText('Repeat it without this website').click()
  await expectAccessible(page, 'Forgery')
})

test.describe('on a small screen, 320 pixels wide', () => {
  test.use({ viewport: { width: 320, height: 640 } })
  test('the proof fits', async ({ page, payment }) => {
    await page.goto(`/proof/${payment.transaction}`)
    await page.getByRole('button', { name: 'Change one byte and ask again' }).click()
    await expect(page.getByText('both contracts refused it')).toBeVisible()
    await expectAccessible(page, 'Proof')
  })
})

test('a fake event from an unknown contract proves nothing', async ({ page, payment }) => {
  const { account, address } = await deployFake(payment.vault.address)
  const operation = signWithNothing(firstPayment(address, newAddress()), payment.vault)

  await test.step('in an operation of its own, which the EntryPoint ran', async () => {
    const { transactionHash } = await network.send(account, handleOps([operation], account.address))
    await page.goto(`/proof/${transactionHash}`)
    expect(await problems(page)).toEqual(['4 fail', '5 fail', '6 fail', '7 fail', '8 fail'])
    await expect(main(page).getByRole('alert')).toContainText('3 of 8 checks passed, 5 failed and 0 did not run')
    await expect(page.getByText(PROVEN)).toBeHidden()
    await expect(page.getByRole('button', { name: 'Change one byte and ask again' })).toBeHidden()
    await expectAccessible(page, 'Proof that failed')
  })

  await test.step('in a transaction without any operation', async () => {
    const { abi } = readArtifact('FakeVault')
    const data = encodeFunctionData({ abi, functionName: 'pretend', args: [payment.hash, operation.signature] })
    const { transactionHash } = await network.send(account, { to: address, data })
    await page.goto(`/proof/${transactionHash}`)
    await expect(main(page).getByRole('alert')).toContainText(address)
    await expect(main(page).getByRole('alert')).toContainText('it counts for nothing')
    await expect(page.getByText('so there is nothing to prove')).toBeVisible()
    await expect(page.locator('.check')).toHaveCount(0)
  })
})

test('a payment with a changed signature fails', async ({ page, payment }) => {
  await changeAnswers(page, 'eth_getTransactionByHash', ({ result }) => {
    const transaction = result as { input: Hex }
    const { args } = decodeFunctionData({ abi: entryPoint09Abi, data: transaction.input })
    const [[packed], beneficiary] = args as unknown as [[{ signature: Hex }], Hex]
    const parts = decodeSignature(packed.signature)
    const signature = encodeSignature({ ...parts, mldsa: invertByte(parts.mldsa, 1000).changed })
    const input = encodeFunctionData({
      abi: entryPoint09Abi,
      functionName: 'handleOps',
      args: [[{ ...packed, signature }], beneficiary] as never,
    })
    return { jsonrpc: '2.0', id: 1, result: { ...transaction, input } }
  })
  await page.goto(`/proof/${payment.transaction}`)
  expect(await problems(page)).toEqual(['2 fail', '5 fail', '6 fail'])
  await expect(page.getByText(PROVEN)).toBeHidden()
})

test('a check that could not run is not a pass, and can run again', async ({ page, payment }) => {
  await changeAnswers(page, 'eth_getCode', () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'busy' } }))
  await page.goto(`/proof/${payment.transaction}`)
  await expect(main(page).getByText('7 of 8 checks passed, 0 failed and 1 did not run')).toBeVisible({
    timeout: 30_000,
  })
  expect(await problems(page)).toEqual(['8 not-run'])
  await expect(page.getByText(PROVEN)).toBeHidden()
  await expectAccessible(page, 'Proof with a check that did not run')

  await page.unrouteAll()
  await page.getByRole('button', { name: 'Run the checks again' }).click()
  await expect(page.getByText(PROVEN)).toBeVisible()
})

test('says when there is nothing to prove', async ({ page }) => {
  const { account } = await network.fundedAccount()
  const { transactionHash } = await network.send(account, { to: newAddress(), value: 1n })
  await page.goto(`/proof/${transactionHash}`)
  await expect(page.getByText('so there is nothing to prove')).toBeVisible()

  const unknown: Hash = `0x${'1'.repeat(64)}`
  await page.goto(`/proof/${unknown}`)
  await expect(main(page).getByRole('alert')).toBeVisible()
  await expectAccessible(page, 'Unknown transaction')

  await page.goto('/proof/0x1234')
  await expect(page.getByLabel('Transaction hash')).toHaveValue('0x1234')
  await expect(main(page).getByRole('alert')).toContainText('Enter a full transaction hash')
})
