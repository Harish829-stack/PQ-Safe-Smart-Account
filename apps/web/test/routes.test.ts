// The two server routes. The upstream servers are MOCKS here: no request leaves this process.
import { ENTRY_POINT } from '@pq-vault/signing'
import { createPublicClient, http, parseAbi } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SECRET = 'mock-key-that-must-not-leak'
const VAULT = `0x${'11'.repeat(20)}` as const
const HASH = `0x${'22'.repeat(32)}`

const mockUpstream = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const upstreamCalls = () => mockUpstream.mock.calls.map(([url, init]) => ({ url, body: JSON.parse(String(init.body)) }))

beforeEach(() => {
  vi.resetModules() // new rate limits for every test
  vi.unstubAllEnvs()
  mockUpstream.mockReset().mockImplementation(async () => Response.json({ jsonrpc: '2.0', id: 1, result: '0x1' }))
  vi.stubGlobal('fetch', mockUpstream)
})

async function post(route: 'bundler' | 'rpc', body: unknown, headers: Record<string, string> = {}) {
  const { POST } =
    route === 'bundler' ? await import('../app/api/bundler/route.ts') : await import('../app/api/rpc/route.ts')
  const response = await POST(
    new Request(`http://localhost/api/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
  const text = await response.text()
  return { status: response.status, text, json: JSON.parse(text) }
}
const rpc = (method: string, params?: unknown) => ({ jsonrpc: '2.0', id: 7, method, ...(params ? { params } : {}) })

const operation = {
  sender: VAULT,
  nonce: '0x0',
  callData: '0x1234',
  signature: `0x${'ab'.repeat(41_728)}`,
  maxFeePerGas: '0x1',
  maxPriorityFeePerGas: '0x1',
}
const signed = { ...operation, callGasLimit: '0x1', verificationGasLimit: '0x1', preVerificationGas: '0x1' }

describe('bundler route', () => {
  it('passes on a full-size operation, with the key on the server side only', async () => {
    vi.stubEnv('PIMLICO_API_KEY', SECRET)
    const { status, json, text } = await post('bundler', rpc('eth_sendUserOperation', [signed, ENTRY_POINT]))
    expect([status, json]).toEqual([200, { jsonrpc: '2.0', id: 7, result: '0x1' }])
    expect(text).not.toContain(SECRET)
    expect(upstreamCalls()).toEqual([
      {
        url: `https://api.pimlico.io/v2/11155111/rpc?apikey=${SECRET}`,
        body: { jsonrpc: '2.0', id: 1, method: 'eth_sendUserOperation', params: [signed, ENTRY_POINT] },
      },
    ])
  })

  it('has room for a change of the key from ML-DSA-65 to ML-DSA-65, and for smaller signatures', async () => {
    const change = { ...signed, callData: `0x${'ab'.repeat(43_748)}` }
    const falcon = { ...signed, signature: `0x${'ab'.repeat(2_400)}` }
    for (const request of [change, falcon])
      expect((await post('bundler', rpc('eth_sendUserOperation', [request, ENTRY_POINT]))).status).toBe(200)
  })

  it('uses the public bundler without a key', async () => {
    await post('bundler', rpc('pimlico_getUserOperationGasPrice', []))
    expect(upstreamCalls()[0]?.url).toBe('https://public.pimlico.io/v2/11155111/rpc')
  })

  it.each([
    ['another method', rpc('pimlico_sponsorUserOperation', [signed, ENTRY_POINT])],
    ['a debug method', rpc('debug_bundler_sendBundleNow', [])],
    ['another EntryPoint', rpc('eth_sendUserOperation', [signed, VAULT])],
    ['a paymaster', rpc('eth_sendUserOperation', [{ ...signed, paymaster: VAULT }, ENTRY_POINT])],
    ['a factory', rpc('eth_sendUserOperation', [{ ...signed, factory: VAULT, factoryData: '0x' }, ENTRY_POINT])],
    ['an EIP-7702 authorization', rpc('eth_sendUserOperation', [{ ...signed, eip7702Auth: {} }, ENTRY_POINT])],
    ['a shorter signature', rpc('eth_sendUserOperation', [{ ...signed, signature: '0x1234' }, ENTRY_POINT])],
    ['missing gas limits', rpc('eth_sendUserOperation', [operation, ENTRY_POINT])],
    ['state overrides', rpc('eth_estimateUserOperationGas', [operation, ENTRY_POINT, {}])],
    ['a batch', [rpc('pimlico_getUserOperationGasPrice', [])]],
    ['broken JSON', '{'],
  ])('refuses %s', async (_, body) => {
    const { status, json } = await post('bundler', body)
    expect(status).toBe(400)
    expect(json.error.message).toMatch(/not allowed here|not a JSON-RPC|not valid JSON/)
    expect(mockUpstream).not.toHaveBeenCalled()
  })

  it('refuses more than 192 KB, whatever the headers say', async () => {
    const callData = `0x${'00'.repeat(100_000)}`
    const { status } = await post('bundler', rpc('eth_sendUserOperation', [{ ...signed, callData }, ENTRY_POINT]))
    expect(status).toBe(413)
    expect(mockUpstream).not.toHaveBeenCalled()
  })

  it('refuses requests from other sites and other content types', async () => {
    const body = rpc('pimlico_getUserOperationGasPrice', [])
    expect((await post('bundler', body, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await post('bundler', body, { 'sec-fetch-site': 'same-site' })).status).toBe(403)
    expect((await post('bundler', body, { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await post('bundler', body, { 'sec-fetch-site': 'same-origin' })).status).toBe(200)
  })

  it('limits each client to 90 requests a minute, and does not believe the first address in the header', async () => {
    const send = (i: number, client: string) =>
      post('bundler', rpc('pimlico_getUserOperationGasPrice', []), { 'x-forwarded-for': `10.0.0.${i}, ${client}` })
    for (let i = 0; i < 90; i++) expect((await send(i, '1.1.1.1')).status).toBe(200)
    const refused = await send(91, '1.1.1.1')
    expect([refused.status, refused.json.error.message]).toEqual([
      429,
      'Too many requests. Wait a minute and try again.',
    ])
    expect((await send(1, '2.2.2.2')).status).toBe(200)
  })

  it('believes Netlify’s address header on Netlify, and nowhere else', async () => {
    const send = (client: string) =>
      post('bundler', rpc('pimlico_getUserOperationGasPrice', []), {
        'x-nf-client-connection-ip': client,
        'x-forwarded-for': '9.9.9.9',
      })
    vi.stubEnv('SITE_ID', 'mock-site')
    for (let i = 0; i < 90; i++) expect((await send('1.1.1.1')).status).toBe(200)
    expect((await send('1.1.1.1')).status).toBe(429)
    expect((await send('2.2.2.2')).status).toBe(200)

    vi.stubEnv('SITE_ID', undefined)
    for (let i = 0; i < 90; i++) expect((await send(`3.3.3.${i}`)).status).toBe(200)
    expect((await send('4.4.4.4')).status).toBe(429) // all of them came from 9.9.9.9
  })

  it('returns the bundler’s reason but never the key', async () => {
    vi.stubEnv('PIMLICO_API_KEY', SECRET)
    const reason = { code: -32500, message: 'AA24 signature error', data: 'internal' }
    mockUpstream.mockResolvedValueOnce(Response.json({ jsonrpc: '2.0', id: 1, error: reason }))
    const refused = await post('bundler', rpc('eth_sendUserOperation', [signed, ENTRY_POINT]))
    expect(refused.json.error).toEqual({ code: -32500, message: 'AA24 signature error' })

    mockUpstream.mockRejectedValueOnce(new TypeError(`fetch failed: https://api.pimlico.io?apikey=${SECRET}`))
    const failed = await post('bundler', rpc('eth_sendUserOperation', [signed, ENTRY_POINT]))
    expect(failed.status).toBe(502)
    expect(failed.text).not.toContain(SECRET)
  })

  it('logs nothing', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level))
    mockUpstream.mockRejectedValueOnce(new Error('down'))
    await post('bundler', rpc('eth_sendUserOperation', [signed, ENTRY_POINT]))
    for (const log of logs) expect(log).not.toHaveBeenCalled()
  })
})

describe('chain route', () => {
  it.each([
    ['eth_sendRawTransaction', ['0x00']],
    ['eth_accounts', []],
    ['debug_traceTransaction', [HASH]],
    ['eth_getLogs', [{ fromBlock: '0x1', toBlock: 'latest' }]], // every contract at once
    ['eth_call', [{ to: VAULT, data: '0x' }, 'latest', { [VAULT]: { balance: '0x1' } }]],
  ])('refuses %s', async (method, params) => {
    expect((await post('rpc', rpc(method, params))).status).toBe(400)
    expect(mockUpstream).not.toHaveBeenCalled()
  })

  it('has room for a simulated operation', async () => {
    const data = `0x${'ab'.repeat(86_500)}`
    expect((await post('rpc', rpc('eth_call', [{ to: ENTRY_POINT, data }, 'latest']))).status).toBe(200)
  })

  it('asks the public node when ours fails or refuses', async () => {
    vi.stubEnv('SEPOLIA_RPC_URL', `https://node.example/${SECRET}`)
    mockUpstream.mockResolvedValueOnce(Response.json({ error: { code: -32600, message: 'block range too large' } }))
    const filter = { address: VAULT, fromBlock: '0x1', toBlock: 'latest' }
    const { status, text } = await post('rpc', rpc('eth_getLogs', [filter]))
    expect(status).toBe(200)
    expect(text).not.toContain(SECRET)
    expect(upstreamCalls().map(({ url }) => url)).toEqual([
      `https://node.example/${SECRET}`,
      'https://ethereum-sepolia-rpc.publicnode.com',
    ])
  })

  it('returns a revert at once, with its data', async () => {
    vi.stubEnv('SEPOLIA_RPC_URL', 'https://node.example')
    const error = { code: 3, message: 'execution reverted', data: '0x65c8fd4d' }
    mockUpstream.mockResolvedValueOnce(Response.json({ error }))
    const { json } = await post('rpc', rpc('eth_call', [{ to: VAULT, data: '0x' }, 'latest']))
    expect(json.error).toEqual(error)
    expect(mockUpstream).toHaveBeenCalledTimes(1)
  })

  // Read as "0x", they would look like a contract without code, or a vault that doesn't exist.
  const EMPTY = [
    ['no result', {}],
    ['null', { jsonrpc: '2.0', id: 1, result: null }],
  ] as const

  it.each(EMPTY)('never passes on an answer with %s', async (_, answer) => {
    vi.stubEnv('SEPOLIA_RPC_URL', 'https://node.example')
    const call = rpc('eth_call', [{ to: VAULT, data: '0x' }, 'latest'])
    mockUpstream.mockResolvedValueOnce(Response.json(answer))
    expect((await post('rpc', call)).json.result).toBe('0x1') // from the second node
    expect(mockUpstream).toHaveBeenCalledTimes(2)

    mockUpstream.mockImplementation(async () => Response.json(answer))
    const { status, json } = await post('rpc', call)
    expect([status, json.result]).toEqual([502, undefined])
  })

  it.each(EMPTY)('lets the page read a contract although every node first answers with %s', async (_, answer) => {
    vi.stubEnv('SEPOLIA_RPC_URL', 'https://node.example')
    const word = `0x${'00'.repeat(12)}${'11'.repeat(20)}`
    mockUpstream
      .mockImplementation(async () => Response.json({ jsonrpc: '2.0', id: 1, result: word }))
      .mockResolvedValueOnce(Response.json(answer))
      .mockResolvedValueOnce(Response.json(answer))
    const { POST } = await import('../app/api/rpc/route.ts')
    const transport = http('http://localhost/api/rpc', { fetchFn: (url, init) => POST(new Request(url, init)) })
    const owner = await createPublicClient({ transport }).readContract({
      address: VAULT,
      abi: parseAbi(['function ecdsaOwner() view returns (address)']),
      functionName: 'ecdsaOwner',
    })
    expect(owner).toBe(VAULT)
  })

  it('passes on null for a transaction that is not in a block yet', async () => {
    mockUpstream.mockResolvedValueOnce(Response.json({ jsonrpc: '2.0', id: 1, result: null }))
    const { status, json } = await post('rpc', rpc('eth_getTransactionReceipt', [HASH]))
    expect([status, json.result]).toEqual([200, null])
  })
})
