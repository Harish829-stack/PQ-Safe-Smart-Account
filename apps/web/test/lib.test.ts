import { createRequire } from 'node:module'
import { VaultError } from '@pq-vault/signing'
import { AbiDecodingZeroDataError, ContractFunctionExecutionError, HttpRequestError, parseEther } from 'viem'
import { describe, expect, it } from 'vitest'
import { canResubmit, explain, isNodeTrouble, readAgain } from '../lib/errors.ts'
import { formatEth, formatExactEth, parseAmount, parseRecipient } from '../lib/format.ts'
import { rateLimiter } from '../lib/server/rate-limit.ts'

describe('amounts', () => {
  it('never shows a balance as higher, or a maximum as lower, than it is', () => {
    const wei = parseEther('1234.5678999')
    expect(formatEth(wei)).toBe('1,234.567899 ETH')
    expect(formatEth(wei, 'up')).toBe('1,234.5679 ETH')
    expect(formatExactEth(wei)).toBe('1,234.5678999 ETH')
    expect(formatEth(0n)).toBe('0 ETH')
    expect(formatEth(1n)).toBe('under 0.000001 ETH')
  })

  it('reads plain decimal amounts only', () => {
    expect(parseAmount(' 0.01 ')).toEqual({ value: parseEther('0.01') })
    for (const text of ['', '0', '0.0', '-1', '1e3', '1,5', '.5', '0x1', `0.${'0'.repeat(18)}1`])
      expect(parseAmount(text), text).toHaveProperty('error')
  })
})

it('refuses addresses with a typing error, and the zero address', () => {
  const address = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
  expect(parseRecipient(address)).toEqual({ address })
  expect(parseRecipient(address.toLowerCase())).toHaveProperty('address')
  for (const text of ['', 'vitalik.eth', address.slice(0, -1), address.replace('dA6', 'da6'), `0x${'0'.repeat(40)}`])
    expect(parseRecipient(text), text).toHaveProperty('error')
})

describe('errors', () => {
  it('explains MetaMask’s own errors', () => {
    expect(explain({ code: 4001, message: 'User rejected' }).title).toMatch(/You declined/)
    expect(explain(new Error('outer', { cause: { code: 4001 } })).title).toMatch(/You declined/)
    expect(explain({ code: -32002, message: 'pending' }).title).toMatch(/still waiting/)
    expect(explain({ code: -32603, message: 'Something else' })).toMatchObject({ detail: 'Something else' })
    expect(explain(undefined)).toEqual({ title: 'This did not work.', help: 'You can try again.' })
    const message = 'Failed to fetch snap "npm:pq-signer-snap": Failed to fetch.'
    expect(explain({ code: -32603, message }).title).toMatch(/couldn’t get the Snap from npm/)
    expect(explain({ code: -32000, message: 'insufficient funds for gas * price + value' }).title).toMatch(/MetaMask/)
  })

  it('blames the node, not the visitor, for an answer that nobody can decode', () => {
    const inner = new AbiDecodingZeroDataError()
    const error = new ContractFunctionExecutionError(inner, { abi: [], functionName: 'isVault' })
    for (const e of [inner, error]) {
      const { title, help, detail } = explain(e)
      expect(title).toBe('Sepolia’s node gave no complete answer.')
      expect(help).toMatch(/not affected/)
      expect(`${title} ${help}`).not.toMatch(/0x|decode|ABI/)
      expect(detail).toMatch(/0x/)
    }
  })

  it('never says that the vault is short of ETH when the bundler is the problem', () => {
    for (const code of ['BUNDLER_REJECTED', 'BUNDLER_OFFLINE'] as const) {
      const { title, help, detail } = explain(new VaultError(code, 'The bundler refused: 0x'))
      expect(title).toMatch(/^The bundler/)
      expect(help).toMatch(/Nothing (left the vault|was sent)/)
      expect(detail).toBe('The bundler refused: 0x')
    }
  })

  it('reads again when the node hiccups, but asks nobody twice after a refusal', async () => {
    const hiccup = new HttpRequestError({ url: 'http://localhost' })
    let attempts = 0
    const read = () => (++attempts < 3 ? Promise.reject(hiccup) : Promise.resolve('read'))
    expect(await readAgain(read, 0)).toBe('read')
    attempts = 0
    const refusal = () => {
      attempts++
      return Promise.reject(new VaultError('USER_REJECTED', ''))
    }
    await expect(readAgain(refusal, 0)).rejects.toThrow()
    expect(attempts).toBe(1)
    expect(isNodeTrouble({ code: 4001 })).toBe(false)
  })

  it('keeps the signatures only when the operation may still be fine', () => {
    expect(canResubmit(new VaultError('BUNDLER_UNREACHABLE', ''))).toBe(true)
    expect(canResubmit(new TypeError('fetch failed'))).toBe(true)
    for (const code of ['STALE_NONCE', 'FEES_TOO_LOW', 'BUNDLER_REJECTED', 'SIMULATION_FAILED'] as const)
      expect(canResubmit(new VaultError(code, ''))).toBe(false)
  })
})

it('limits all clients together, and starts again after a minute', () => {
  const allow = rateLimiter({ perClient: 2, total: 3 })
  const at = 1_000_000
  expect([allow('a', at), allow('a', at), allow('a', at), allow('b', at), allow('c', at)]).toEqual([
    true,
    true,
    false,
    true,
    false,
  ])
  expect(allow('a', at + 60_000)).toBe(true)
})

it('shares one copy of viem with the signing library', () => {
  const from = (path: string) => createRequire(new URL(path, import.meta.url)).resolve('viem')
  expect(from('../../../packages/signing/package.json')).toBe(from('../package.json'))
})
