import { createRequire } from 'node:module'
import { VaultError } from '@pq-vault/signing'
import { parseEther } from 'viem'
import { describe, expect, it } from 'vitest'
import { canResubmit, messageOf } from '../lib/errors.ts'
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
    expect(messageOf({ code: 4001, message: 'User rejected' })).toMatch(/You declined/)
    expect(messageOf(new Error('outer', { cause: { code: 4001 } }))).toMatch(/You declined/)
    expect(messageOf({ code: -32002, message: 'pending' })).toMatch(/still waiting/)
    expect(messageOf({ code: -32603, message: 'Something else' })).toBe('This did not work: Something else')
    expect(messageOf(undefined)).toBe('This did not work. Try again.')
    const message = 'Failed to fetch snap "local:http://localhost:8317": Failed to fetch (localhost:8317).'
    expect(messageOf({ code: -32603, message })).toMatch(/Run “pnpm start”/)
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
