// Serves the plain Phase 0 page on localhost, and proxies only the RPC and bundler methods it needs.
// Keys stay in this process: they are read from ../.env.local or ../.env and never sent to the browser or logged.
import { createServer } from 'node:http'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const dir = new URL('../', import.meta.url)
// .env.local wins over .env; loadEnvFile never overrides a value that is already set.
for (const name of ['../.env.local', '../.env']) {
  const file = fileURLToPath(new URL(name, dir))
  if (existsSync(file)) process.loadEnvFile(file)
}
const PORT = Number(process.env.PORT || 3000)
const ENTRY_POINT = '0x433709009B8330FDa32311DF1C2AFA402eD8D009'
const RPC = process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com'
const BUNDLER = process.env.BUNDLER_URL || (process.env.PIMLICO_API_KEY
  ? `https://api.pimlico.io/v2/11155111/rpc?apikey=${process.env.PIMLICO_API_KEY}` : 'https://public.pimlico.io/v2/11155111/rpc')
const DEPLOYMENT = process.env.DEPLOYMENT_FILE || fileURLToPath(new URL('deployment.json', dir))
const EVIDENCE = process.env.EVIDENCE_FILE || fileURLToPath(new URL('evidence/phase0.json', dir))
const MAX_BODY = 200_000

const RPC_METHODS = new Set(['eth_chainId', 'eth_call', 'eth_getCode', 'eth_getBalance', 'eth_blockNumber', 'eth_getBlockByNumber',
  'eth_getTransactionReceipt', 'eth_getTransactionByHash', 'eth_estimateGas', 'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_getLogs'])
const BUNDLER_METHODS = new Set(['eth_supportedEntryPoints', 'eth_estimateUserOperationGas', 'eth_sendUserOperation',
  'eth_getUserOperationReceipt', 'pimlico_getUserOperationStatus', 'pimlico_getUserOperationGasPrice'])
const NEEDS_ENTRY_POINT = new Set(['eth_estimateUserOperationGas', 'eth_sendUserOperation'])

await build({
  entryPoints: [fileURLToPath(new URL('web/app.src.mjs', dir))], outfile: fileURLToPath(new URL('web/app.js', dir)),
  bundle: true, format: 'esm', platform: 'browser', target: 'es2022', logLevel: 'warning',
  inject: [fileURLToPath(new URL('web/buffer-shim.mjs', dir))], // ZKNox's tool uses Node's Buffer
  nodePaths: [fileURLToPath(new URL('node_modules', dir))],
})

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const files = { '/': ['web/index.html', 'text/html'], '/app.js': ['web/app.js', 'text/javascript'], '/style.css': ['web/style.css', 'text/css'] }
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) }
const readBody = async (req) => {
  let n = 0; const parts = []
  for await (const c of req) { n += c.length; if (n > MAX_BODY) throw Object.assign(new Error('Request too large'), { status: 413 }); parts.push(c) }
  try { return JSON.parse(Buffer.concat(parts)) } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }) }
}

createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://localhost')
    if (req.method === 'GET' && files[pathname]) {
      const [f, type] = files[pathname]
      res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' })
      return res.end(readFileSync(new URL(f, dir)))
    }
    if (req.method === 'GET' && pathname === '/deployment') {
      return existsSync(DEPLOYMENT) ? json(res, 200, JSON.parse(readFileSync(DEPLOYMENT))) : json(res, 404, { error: 'deployment.json not found: run scripts/deploy.sh first' })
    }
    if (req.method !== 'POST') return json(res, 404, { error: 'Not found' })
    // Browsers always send Origin on POST: refuse other sites.
    if (req.headers.origin !== `http://localhost:${PORT}`) return json(res, 403, { error: 'Open the page at http://localhost' })
    const body = await readBody(req)
    if (pathname === '/evidence') {
      mkdirSync(new URL('evidence/', dir), { recursive: true })
      writeFileSync(EVIDENCE, JSON.stringify(body, null, 2) + '\n')
      return json(res, 200, { ok: true })
    }
    const target = { '/rpc': [RPC, RPC_METHODS], '/bundler': [BUNDLER, BUNDLER_METHODS] }[pathname]
    if (!target) return json(res, 404, { error: 'Not found' })
    const { id = 1, method, params = [] } = body
    if (typeof method !== 'string' || !target[1].has(method) || !Array.isArray(params)) return json(res, 400, { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not allowed' } })
    if (NEEDS_ENTRY_POINT.has(method) && String(params[1]).toLowerCase() !== ENTRY_POINT.toLowerCase()) return json(res, 400, { jsonrpc: '2.0', id, error: { code: -32602, message: 'Wrong EntryPoint' } })
    const r = await fetch(target[0], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }), signal: AbortSignal.timeout(60_000) })
    const text = await r.text()
    let parsed; try { parsed = JSON.parse(text) } catch { parsed = { jsonrpc: '2.0', id, error: { code: r.status, message: text.slice(0, 300) } } }
    return json(res, 200, parsed)
  } catch (e) { return json(res, e.status || 502, { jsonrpc: '2.0', id: 1, error: { code: -32000, message: e.status ? e.message : 'Upstream request failed' } }) }
}).listen(PORT, '127.0.0.1', () => {
  // Host names only: RPC URLs and bundler URLs can contain keys.
  console.log(`RPC host: ${new URL(RPC).host} | bundler host: ${new URL(BUNDLER).host} (${process.env.PIMLICO_API_KEY ? 'your key' : 'no key'})`)
  console.log(`Phase 0 page: http://localhost:${PORT}`)
})
