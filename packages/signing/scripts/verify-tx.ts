// Proves from Sepolia's data that a vault checked both signatures of a payment. Same checks as the proof page.
//
//   pnpm verify:tx <transaction hash>            the eight checks, then an attempt to forge the post-quantum signature
//   pnpm verify:tx <transaction hash> --tamper   changes one byte of the downloaded post-quantum signature before the checks,
//                                                to show that they notice it
//
// Exit code 0 means proven, 1 not proven, 2 that the transaction could not be read. It sends no transaction.
// Uses SEPOLIA_RPC_URL from .env.local, .env or the shell, and a public node when that one fails.
import { existsSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { type Address, type BaseError, createPublicClient, fallback, formatEther, http, isHash } from 'viem'
import { sepolia } from 'viem/chains'
import {
  decodeCalls,
  decodeSignature,
  encodeSignature,
  hasAlgorithm,
  invertByte,
  proveOperation,
  proveOperationV2,
  type ReportedOperation,
  type ReportedTransaction,
  readTransaction,
  tryToForge,
  VaultError,
} from '../src/index.ts'
import { readContracts, readContractsV2 } from './deployments.ts'

const ROOT = new URL('../../../', import.meta.url)
const PUBLIC_RPC = 'https://ethereum-sepolia-rpc.publicnode.com'
const TAMPERED_BYTE = 1000

for (const file of ['.env.local', '.env']) if (existsSync(new URL(file, ROOT))) process.loadEnvFile(new URL(file, ROOT))

const LABELS = { pass: 'PASS', fail: 'FAIL', 'not-run': 'NOT RUN' }
const line = (label: string, text: string) => console.log(`${label.padEnd(8)} ${text}`)

function tamper(operation: ReportedOperation): ReportedOperation {
  const parts = decodeSignature(operation.packed.signature)
  const { changed, before, after } = invertByte(parts.mldsa, TAMPERED_BYTE)
  console.log(
    `\nTAMPERED INPUT: byte ${TAMPERED_BYTE + 1} of the post-quantum signature changed from ${before} to ${after}`,
  )
  return { ...operation, packed: { ...operation.packed, signature: encodeSignature({ ...parts, mldsa: changed }) } }
}

/** Returns the verifier that the vault used if every check passed. */
async function prove(transaction: ReportedTransaction, operation: ReportedOperation): Promise<Address | undefined> {
  console.log(`\nOperation ${operation.hash}`)
  console.log(`Vault     ${operation.packed.sender}`)
  for (const { to, value } of decodeCalls(operation.packed.callData) ?? [])
    console.log(`Payment   ${formatEther(value)} ETH to ${to}`)
  if (operation.entryPointReport)
    console.log(`Gas       ${operation.entryPointReport.actualGasUsed} charged to the vault`)

  const isV2 = await hasAlgorithm(client, operation.packed.sender)
  const contractsV2 = readContractsV2()
  const { checks, isProven, key } = isV2
    ? await proveOperationV2(client, contractsV2, transaction, operation)
    : await proveOperation(client, contracts, transaction, operation)
  if (key) console.log(`Algorithm ${key.algorithm}, vault version ${isV2 ? 2 : 1}`)
  for (const [index, { title, status, values, reason }] of checks.entries()) {
    console.log()
    line(LABELS[status], `${index + 1}. ${title}`)
    const width = Math.max(...values.map(([source]) => source.length))
    for (const [source, value] of values) line('', `${source.padEnd(width)}  ${value}`)
    if (reason) line('', reason)
  }
  if (!isProven || !key) return undefined
  return isV2 ? contractsV2.verifiers[key.algorithm].address : contracts.verifier
}

async function forge(verifier: Address, operation: ReportedOperation): Promise<boolean> {
  const { position, before, after, attempts, hasNewKey, isAsExpected } = await tryToForge(
    client,
    { verifier },
    operation,
  )
  console.log(
    `\nTry to forge it: byte ${position + 1} of the post-quantum signature changed from ${before} to ${after}`,
  )
  for (const { askedContract, isForged, isAccepted, answer } of attempts) {
    const signature = isForged ? 'the forged post-quantum signature' : 'the real post-quantum signature'
    const sent = askedContract === 'vault' ? `the valid ECDSA signature with ${signature}` : signature
    line(
      isForged === isAccepted ? 'FAIL' : 'PASS',
      `The ${askedContract} ${isAccepted ? 'accepts' : 'refuses'} ${sent} (${answer})`,
    )
  }
  if (hasNewKey) line('', 'The vault has another key now, so only the verifier was asked.')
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
    const verifier = await prove(transaction, operation)
    if (!verifier || !(await forge(verifier, operation))) isProven = false
  }
  console.log(isProven ? '\nPROVEN: the vault checked both signatures on-chain.' : '\nNOT PROVEN')
  process.exitCode = isProven ? 0 : 1
} catch (error) {
  // Not viem's `message`: it holds the node's URL, which can hold a key.
  const { details, shortMessage, message } = error as BaseError
  console.error(error instanceof VaultError ? message : `Could not finish: ${details || shortMessage || message}`)
  process.exitCode = 2
}
