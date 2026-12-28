// Proves from Sepolia's data that a vault checked both signatures of a payment. Same checks as the proof page.
//
//   pnpm verify:tx <transaction hash>            the eight checks, then an attempt to forge the ML-DSA signature
//   pnpm verify:tx <transaction hash> --tamper   changes one byte of the downloaded ML-DSA signature before the checks,
//                                                to show that they notice it
//
// Exit code 0 means proven, 1 not proven, 2 that the transaction could not be read. It sends no transaction.
// Uses SEPOLIA_RPC_URL from .env.local, .env or the shell, and a public node when that one fails.
import { existsSync, readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { type BaseError, createPublicClient, fallback, formatEther, http, isHash } from 'viem'
import { sepolia } from 'viem/chains'
import {
  decodeCalls,
  decodeSignature,
  encodeSignature,
  invertByte,
  type KnownContracts,
  proveOperation,
  type ReportedOperation,
  type ReportedTransaction,
  readTransaction,
  tryToForge,
  VaultError,
} from '../src/index.ts'

const ROOT = new URL('../../../', import.meta.url)
const PUBLIC_RPC = 'https://ethereum-sepolia-rpc.publicnode.com'
const TAMPERED_BYTE = 1000

for (const file of ['.env.local', '.env']) if (existsSync(new URL(file, ROOT))) process.loadEnvFile(new URL(file, ROOT))

function readContracts(): KnownContracts {
  const file = process.env.DEPLOYMENT_FILE ?? new URL('deployments/sepolia.json', ROOT)
  const { factory, mldsa65Verifier } = JSON.parse(readFileSync(file, 'utf8'))
  return {
    factory: factory.address,
    fromBlock: BigInt(factory.block),
    verifier: mldsa65Verifier.address,
    verifierCodeHash: mldsa65Verifier.codeHash,
  }
}

const LABELS = { pass: 'PASS', fail: 'FAIL', 'not-run': 'NOT RUN' }
const line = (label: string, text: string) => console.log(`${label.padEnd(8)} ${text}`)

function tamper(operation: ReportedOperation): ReportedOperation {
  const parts = decodeSignature(operation.packed.signature)
  const { changed, before, after } = invertByte(parts.mldsa, TAMPERED_BYTE)
  console.log(`\nTAMPERED INPUT: byte ${TAMPERED_BYTE + 1} of the ML-DSA signature changed from ${before} to ${after}`)
  return { ...operation, packed: { ...operation.packed, signature: encodeSignature({ ...parts, mldsa: changed }) } }
}

async function prove(transaction: ReportedTransaction, operation: ReportedOperation): Promise<boolean> {
  console.log(`\nOperation ${operation.hash}`)
  console.log(`Vault     ${operation.packed.sender}`)
  for (const { to, value } of decodeCalls(operation.packed.callData) ?? [])
    console.log(`Payment   ${formatEther(value)} ETH to ${to}`)
  if (operation.entryPointReport)
    console.log(`Gas       ${operation.entryPointReport.actualGasUsed} charged to the vault`)

  const { checks, isProven } = await proveOperation(client, contracts, transaction, operation)
  for (const [index, { title, status, values, reason }] of checks.entries()) {
    console.log()
    line(LABELS[status], `${index + 1}. ${title}`)
    const width = Math.max(...values.map(([source]) => source.length))
    for (const [source, value] of values) line('', `${source.padEnd(width)}  ${value}`)
    if (reason) line('', reason)
  }
  return isProven
}

async function forge(operation: ReportedOperation): Promise<boolean> {
  const { position, before, after, attempts, isAsExpected } = await tryToForge(client, contracts, operation)
  console.log(`\nTry to forge it: byte ${position + 1} of the ML-DSA signature changed from ${before} to ${after}`)
  for (const { askedContract, isForged, isAccepted, answer } of attempts) {
    const signature = isForged ? 'the forged ML-DSA signature' : 'the real ML-DSA signature'
    const sent = askedContract === 'vault' ? `the valid ECDSA signature with ${signature}` : signature
    line(
      isForged === isAccepted ? 'FAIL' : 'PASS',
      `The ${askedContract} ${isAccepted ? 'accepts' : 'refuses'} ${sent} (${answer})`,
    )
  }
  return isAsExpected
}

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { tamper: { type: 'boolean', default: false } },
})
const [hash] = positionals
if (!hash || !isHash(hash) || positionals.length > 1) {
  console.error('Usage: pnpm verify:tx <transaction hash> [--tamper]')
  process.exit(2)
}

const nodes = [process.env.SEPOLIA_RPC_URL, process.env.SEPOLIA_RPC_FALLBACK_URL || PUBLIC_RPC].filter((url) => url)
const client = createPublicClient({ chain: sepolia, transport: fallback(nodes.map((url) => http(url))) })
const contracts = readContracts()

try {
  const transaction = await readTransaction(client, hash)
  console.log(`Transaction ${hash}`)
  console.log(`Block ${transaction.blockNumber}, ${transaction.gasUsed} gas in total`)
  for (const address of transaction.impostors)
    console.log(`\nIgnored: ${address} emitted the vault's event, but sent no operation in this transaction.`)

  let isProven = transaction.operations.length > 0
  if (!isProven) console.log('\nNo vault operation in this transaction, so there is nothing to prove.')
  for (const original of transaction.operations) {
    const operation = options.tamper ? tamper(original) : original
    if (!(await prove(transaction, operation))) isProven = false
    else if (!(await forge(operation))) isProven = false
  }
  console.log(isProven ? '\nPROVEN: the vault checked both signatures on-chain.' : '\nNOT PROVEN')
  process.exitCode = isProven ? 0 : 1
} catch (error) {
  // Not viem's `message`: it holds the node's URL, which can hold a key.
  const { details, shortMessage, message } = error as BaseError
  console.error(error instanceof VaultError ? message : `Could not finish: ${details || shortMessage || message}`)
  process.exitCode = 2
}
