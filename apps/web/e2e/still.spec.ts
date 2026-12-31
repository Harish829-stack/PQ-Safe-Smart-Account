import type { Page } from '@playwright/test'
import { parseEther } from 'viem'
import { env, expect, node, test } from './fixtures.ts'
import { MockBrowserFlask } from './mock-browser-wallet.ts'
import { whatMoves } from './still.ts'

// Nothing that is on the page may move or change its size because somebody clicked. Only new things may appear below.

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true })
/** Runs all actions, so that one report has everything that moves. */
const expectStill = async (page: Page, what: string, action: () => Promise<void>, within?: string) =>
  expect.soft(await whatMoves(page, action, within), what).toEqual([])
/** Answers from Sepolia take a moment, so the page shows how it waits. */
const slowNode = (page: Page) =>
  page.route('**/api/rpc', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 150))
    await route.fallback()
  })

for (const width of [1440, 1240, 390])
  test.describe(`${width} pixels wide`, () => {
    test.use({ viewport: { width, height: 850 } })

    test('the attack on the overview', async ({ page }) => {
      await slowNode(page)
      await page.goto('/')
      await expect(page.getByRole('link', { name: 'Get MetaMask Flask' })).toBeVisible()
      const answers = page.locator('.break-it').getByText('Refused', { exact: true })
      await expectStill(
        page,
        'first attack',
        async () => {
          await button(page, 'Run the attack').click()
          await expect(answers).toHaveCount(3)
        },
        ':is(.hero, .break-it)',
      )
      await expectStill(page, 'attack again', async () => {
        await button(page, 'Attack again').click()
        await expect(answers).toHaveCount(0)
        await expect(answers).toHaveCount(3)
      })
      await expectStill(page, 'another byte', async () => {
        await page.locator('.live-record canvas').click({ position: { x: 50, y: 50 } })
        await expect(answers).toHaveCount(0)
        await expect(answers).toHaveCount(3)
      })
    })

    test('the proof of a payment', async ({ page, payment }) => {
      await slowNode(page)
      await page.goto(`/proof/${payment.transaction}`)
      const forge = page.getByRole('region', { name: 'Try to forge it' })
      const answers = forge.getByText('Refused', { exact: true })
      await expectStill(page, 'first byte', async () => {
        await button(page, 'Change one byte and ask again').click()
        await expect(answers).toHaveCount(2)
        await expect(page.getByText('both contracts refused it')).toBeVisible()
      })
      await forge.getByText('Repeat it without this website').click()
      await expectStill(page, 'another byte', async () => {
        await button(page, 'Change another byte').click()
        await expect(answers).toHaveCount(0)
        await expect(page.getByText('both contracts refused it')).toBeVisible()
      })
      await expectStill(page, 'the checks again', async () => {
        await button(page, 'Run the checks again').click()
        await expect(button(page, 'Running the checks…')).toBeVisible()
        await expect(button(page, 'Run the checks again')).toBeVisible()
      })
      await expectStill(page, 'copy', async () => {
        await button(page, 'Copy vault address').first().click()
        await page.waitForTimeout(200)
      })
    })

    for (const algorithm of ['ML-DSA-65', 'Falcon-512', 'Falcon-1024'])
      test(`PQ Signer with ${algorithm}`, async ({ page }) => {
        await slowNode(page)
        await page.goto('/signer')
        await expect(page.getByRole('link', { name: 'Get MetaMask Flask' })).toBeVisible()
        await expectStill(page, 'another algorithm', async () => {
          await page.getByLabel('Algorithm', { exact: true }).selectOption(algorithm)
        })
        await expectStill(page, 'the first key', async () => {
          await button(page, 'Create the key').click()
          await expect(button(page, 'Sign the message')).toBeEnabled()
        })
        await expectStill(page, 'a second key', async () => {
          await button(page, 'Create another key').click()
          await expect(page.getByLabel('Key', { exact: true }).locator('option')).toHaveCount(2)
        })
        await expectStill(
          page,
          'signing',
          async () => {
            await button(page, 'Sign the message').click()
            await expect(page.locator('.notice.success')).toBeVisible()
          },
          '.hero',
        )
        const isAsked = algorithm !== 'Falcon-1024'
        if (isAsked) {
          await expect(page.locator('.checkers').getByText('Valid')).toHaveCount(2)
          await page.getByText('Repeat it without this website').click()
        }
        for (const [name, answer] of [
          ['Change one bit', 'Refused'],
          ['Undo the change', 'Valid'],
        ] as const)
          await expectStill(page, name, async () => {
            await button(page, name).click()
            await expect(page.locator('.checkers').getByText(answer)).toHaveCount(isAsked ? 2 : 1)
          })
        await expectStill(page, 'other squares', async () => {
          for (let i = 0; i < 8; i++) {
            await page.locator('.signature-panel canvas').click({ position: { x: 20 + 37 * i, y: 30 + 9 * i } })
            await page.waitForTimeout(80)
          }
          await page.waitForTimeout(700)
        })
      })

    test('a vault, from the first click to a payment', async ({ page }) => {
      const wallet = new MockBrowserFlask(env('E2E_RPC_URL'))
      await node.setBalance({ address: wallet.account.address, value: parseEther('10') })
      await wallet.install(page)
      await page.goto('/vault')
      await button(page, 'Connect MetaMask').click()
      await expect(page.getByRole('heading', { name: 'Create your vault' })).toBeVisible()
      await expectStill(page, 'a choice', async () => {
        await page.getByRole('radio', { name: /^Falcon-512/ }).check()
        await page.getByRole('radio', { name: '0.05 ETH' }).check()
        await page.getByRole('radio', { name: 'Later' }).check()
        await page.getByRole('radio', { name: '0.01 ETH' }).check()
      })
      const form = page.locator('.create')
      const isLeft = (move: string) => /: gone 1$/.test(move) // the form goes when the vault is there
      const moves = await whatMoves(
        page,
        async () => {
          await button(page, 'Create the vault with 0.01 ETH').click()
          await expect(form).toBeHidden({ timeout: 30_000 })
        },
        '.create',
      )
      expect
        .soft(
          moves.filter((move) => !isLeft(move)),
          'creating the vault',
        )
        .toEqual([])
      await expect(page.locator('.balance')).toHaveText('0.01 ETH')
      await expect(page.getByText('No payments yet.')).toBeVisible()
      const sending = await whatMoves(
        page,
        async () => {
          await button(page, 'Send 0.001 ETH').click()
          await expect(page.locator('.stages')).toBeVisible()
        },
        '.overview-cards',
      )
      expect
        .soft(
          sending.filter((move) => !isLeft(move)),
          'sending',
        )
        .toEqual([])
      const steps = await whatMoves(
        page,
        async () => {
          await expect(page.getByRole('heading', { name: '0.001 ETH sent' })).toBeVisible({ timeout: 40_000 })
        },
        ':is(.overview-cards, .operation)',
      )
      expect
        .soft(
          steps.filter((move) => !isLeft(move)),
          'the steps of a payment',
        )
        .toEqual([])
    })
  })
