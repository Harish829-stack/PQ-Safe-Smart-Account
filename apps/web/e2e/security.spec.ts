import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures.ts'

test('every page has a strict policy with a new nonce', async ({ request }) => {
  const policies = await Promise.all(
    ['/', '/vault', '/signer', '/v2', '/v1', '/proof', `/proof/0x${'1'.repeat(64)}`, '/nowhere'].map(async (path) => {
      const headers = (await request.get(path)).headers()
      expect(headers['x-content-type-options']).toBe('nosniff')
      expect(headers['x-frame-options']).toBe('DENY')
      expect(headers['referrer-policy']).toBe('no-referrer')
      expect(headers['strict-transport-security']).toContain('max-age=')
      expect(headers['x-powered-by']).toBeUndefined()
      return headers['content-security-policy'] ?? ''
    }),
  )
  for (const policy of policies) {
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("connect-src 'self'")
    expect(policy).toContain("frame-ancestors 'none'")
    expect(policy).not.toMatch(/unsafe|https?:|\*/)
  }
  expect(new Set(policies).size).toBe(policies.length)
})

test('the browser gets no server addresses or key names', () => {
  const folder = join(import.meta.dirname, '../.next/static')
  const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.js'))
  expect(files.length).toBeGreaterThan(5)
  for (const file of files)
    expect(readFileSync(join(folder, file), 'utf8'), file).not.toMatch(
      /pimlico\.io|publicnode|apikey|PIMLICO_API_KEY|SEPOLIA_RPC|BUNDLER_URL|DEPLOYMENT_FILE/,
    )
})

test('the bundler route refuses requests from other sites and other methods', async ({ page, request }) => {
  await page.goto('/')
  const post = (headers: Record<string, string>, method: string) =>
    request.post('/api/bundler', { headers, data: { jsonrpc: '2.0', id: 1, method, params: [] } })
  expect((await post({ 'sec-fetch-site': 'cross-site' }, 'pimlico_getUserOperationGasPrice')).status()).toBe(403)
  expect((await post({}, 'eth_supportedEntryPoints')).status()).toBe(400)
  expect((await request.get('/api/bundler')).status()).toBe(405)
})
