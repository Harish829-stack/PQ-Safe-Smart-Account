// Read-only. Asks Pimlico's HOSTED Sepolia bundler to estimate a hybrid operation.
// Nothing is sent on-chain: contracts that do not exist yet are supplied as state overrides.
// Run fork-test.mjs first; it writes the runtime code used here.
import { readFileSync, writeFileSync } from 'node:fs'
import { createPublicClient, http, size, toHex, parseEther } from 'viem'
import { sepolia } from 'viem/chains'
import * as L from '../lib.mjs'

const RPC = process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com'
const BUNDLER = process.env.PIMLICO_API_KEY
  ? `https://api.pimlico.io/v2/${L.CHAIN_ID}/rpc?apikey=${process.env.PIMLICO_API_KEY}`
  : `https://public.pimlico.io/v2/${L.CHAIN_ID}/rpc`
const rpc = async (url, method, params) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const text = await r.text()
  try { return JSON.parse(text) } catch { return { error: { code: r.status, message: text.slice(0, 300) } } }
}
const { code, expandedKey, recipient } = JSON.parse(readFileSync(new URL('../cache/runtime.json', import.meta.url)))
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) })
const out = { ranAt: new Date().toISOString(), bundler: BUNDLER.split('?')[0] }

const block = await pub.getBlock()
out.sepolia = { block: Number(block.number), gasLimit: Number(block.gasLimit), baseFeeWei: Number(block.baseFeePerGas) }
out.supportsEntryPointV09 = (await rpc(BUNDLER, 'eth_supportedEntryPoints', [])).result?.includes(L.ENTRY_POINT) ?? false
const fees = (await rpc(BUNDLER, 'pimlico_getUserOperationGasPrice', [])).result.standard

const overrides = Object.fromEntries(Object.entries(code).map(([n, c]) => [c.address, { code: c.code, ...(n === 'vault' ? { balance: toHex(parseEther('1')) } : {}) }]))
const op = {
  sender: code.vault.address, nonce: 0n, callData: L.executeCall(recipient, 1n),
  callGasLimit: 0n, verificationGasLimit: 0n, preVerificationGas: 0n,
  maxFeePerGas: BigInt(fees.maxFeePerGas), maxPriorityFeePerGas: BigInt(fees.maxPriorityFeePerGas),
  signature: L.estimationSignature(expandedKey),
}
out.signatureBytes = size(op.signature)
const est = await rpc(BUNDLER, 'eth_estimateUserOperationGas', [L.rpcOp(op), L.ENTRY_POINT, overrides])
out.hostedEstimate = est.result ? Object.fromEntries(Object.entries(est.result).map(([k, v]) => [k, Number(v)])) : est
console.log(JSON.stringify(out, null, 2))
writeFileSync(new URL('../evidence/hosted-estimate.json', import.meta.url), JSON.stringify(out, null, 2) + '\n')
