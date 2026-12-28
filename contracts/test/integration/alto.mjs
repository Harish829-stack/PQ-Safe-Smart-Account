// Integration test: our factory and vault, Pimlico's open-source bundler (Alto) and the published Snap bundle, on an
// Anvil fork of Sepolia with amsterdam rules. Nothing is sent to Sepolia.
// REAL: the live EntryPoint, helper and verifier code, Alto, the Snap's cryptography, all gas figures (local).
// MOCKED: the MetaMask account (a key made for this run) and the Snap's dialogs and storage.
import { mkdirSync, writeFileSync } from 'node:fs'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import {
  concatHex,
  decodeEventLog,
  encodeAbiParameters,
  encodeFunctionData,
  hashTypedData,
  hexToBytes,
  keccak256,
  parseEther,
  recoverAddress,
  size,
  slice,
  toHex,
} from 'viem'
import { entryPoint09Abi, getUserOperationTypedData, toPackedUserOperation } from 'viem/account-abstraction'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { publicKeyToBlob65 } from '../../../vendor/ETHDILITHIUM/js/mldsa65.js'
import { ENTRY_POINT, readArtifact, startLocalNetwork, VERIFIER } from './local-network.ts'
import { loadSnapWithMockServices } from './snap-harness.ts'

const root = new URL('../../../', import.meta.url)
const MIN_CALL_GAS = 300_000n

const results = {
  ranAt: new Date().toISOString(),
  environment: 'local Anvil fork of Sepolia, amsterdam rules, Alto 0.0.21',
  gas: {},
  checks: {},
}
const check = (name, pass, detail) => {
  results.checks[name] = { pass: Boolean(pass), ...(detail !== undefined && { detail }) }
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  (${detail})` : ''}`)
  if (!pass) process.exitCode = 1
}

let network
try {
  network = await startLocalNetwork()
  const { client } = network
  const { account: owner } = await network.fundedAccount() // MOCK of the MetaMask account
  const send = async (label, tx) => {
    const receipt = await network.send(owner, tx)
    results.gas[label] = Number(receipt.gasUsed)
  }
  const bundler = async (method, params) => {
    const response = await fetch(network.bundlerUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    const { result, error } = await response.json()
    if (error) throw new Error(error.message)
    return result
  }

  // --- Factory, keys and vault ---
  const { abi: factoryAbi } = readArtifact('PQVaultFactory')
  const { abi: vaultAbi } = readArtifact('PQVault')
  const { address: factory, gasUsed } = await network.deployFactory(owner)
  results.gas.deployFactory = Number(gasUsed)

  const snap = loadSnapWithMockServices()
  const { keyId, publicKey } = await snap('qs_generateKeyPair', { label: 'integration test' })
  const expandedKey = publicKeyToBlob65(hexToBytes(publicKey))
  const pqKeyId = keccak256(expandedKey)
  const args = [owner.address, pqKeyId, publicKey]
  const vault = await client.readContract({ address: factory, abi: factoryAbi, functionName: 'predictVault', args })
  await send('createVault', {
    to: factory,
    data: encodeFunctionData({ abi: factoryAbi, functionName: 'createVault', args }),
  })
  await send('deposit', { to: vault, value: parseEther('0.1') })
  const profile = await client.readContract({ address: vault, abi: vaultAbi, functionName: 'securityProfile' })
  check(
    'the vault reports its security profile',
    profile[0] === 'ECDSA-secp256k1' && profile[1] === 'ML-DSA-65' && profile[5] === pqKeyId,
  )

  // --- Estimate with a sample signature ---
  const recipient = privateKeyToAccount(generatePrivateKey()).address
  const amount = parseEther('0.001')
  const encode = (...parts) => encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }, { type: 'bytes' }], parts)
  const execute = (to, value) => encodeFunctionData({ abi: vaultAbi, functionName: 'execute', args: [to, value, '0x'] })
  const throwaway = ml_dsa65.keygen()
  const sample = encode(
    concatHex([toHex(1n, { size: 32 }), toHex(1n, { size: 32 }), '0x1b']), // well-formed, recovers to nobody we know
    toHex(ml_dsa65.sign(new Uint8Array(32), throwaway.secretKey)),
    expandedKey,
  )
  const rpcOp = (op) =>
    Object.fromEntries(Object.entries(op).map(([k, v]) => [k, typeof v === 'bigint' ? toHex(v) : v]))
  const { fast } = await bundler('pimlico_getUserOperationGasPrice', [])
  const draft = {
    sender: vault,
    nonce: 0n,
    callData: execute(recipient, amount),
    signature: sample,
    maxFeePerGas: BigInt(fast.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(fast.maxPriorityFeePerGas),
  }
  const estimate = await bundler('eth_estimateUserOperationGas', [rpcOp(draft), ENTRY_POINT])
  results.estimate = Object.fromEntries(Object.entries(estimate).map(([k, v]) => [k, Number(v)]))
  check(
    'the estimate with a sample signature includes the ML-DSA verification',
    Number(estimate.verificationGasLimit) > 1_000_000,
    `verificationGasLimit ${Number(estimate.verificationGasLimit)}`,
  )

  // --- Sign twice and submit ---
  // Alto 0.0.21 estimates 16,323 gas for the call, but paying a new address costs about 190,000 more under amsterdam rules
  // (EIP-8037), so the operation would be charged and its transfer would fail. Clients need this minimum.
  // The other two figures are used as they come, without a margin.
  const unsigned = {
    ...draft,
    signature: '0x',
    callGasLimit: MIN_CALL_GAS,
    verificationGasLimit: BigInt(estimate.verificationGasLimit),
    preVerificationGas: BigInt(estimate.preVerificationGas),
  }
  const typedData = getUserOperationTypedData({
    chainId: sepolia.id,
    entryPointAddress: ENTRY_POINT,
    userOperation: unsigned,
  })
  const hash = hashTypedData(typedData)
  check(
    'the typed-data hash equals EntryPoint.getUserOpHash',
    hash ===
      (await client.readContract({
        address: ENTRY_POINT,
        abi: entryPoint09Abi,
        functionName: 'getUserOpHash',
        args: [toPackedUserOperation(unsigned)],
      })),
  )
  const ecdsa = await owner.signTypedData(typedData)
  check('the ECDSA signer is the owner', (await recoverAddress({ hash, signature: ecdsa })) === owner.address)
  const hybrid = (await snap('qs_signHybrid', { keyId, messageHash: hash, ecdsaSignature: ecdsa })).signature
  const mldsa = slice(hybrid, 66)
  check(
    'the Snap returned 0x01 || ecdsa || mldsa',
    size(hybrid) === 3375 && slice(hybrid, 0, 66) === concatHex(['0x01', ecdsa]),
  )
  check(
    "noble accepts the Snap's signature",
    ml_dsa65.verify(hexToBytes(mldsa), hexToBytes(hash), hexToBytes(publicKey)),
  )
  const signed = { ...unsigned, signature: encode(ecdsa, mldsa, expandedKey) }

  const refused = async (name, op, reason) => {
    try {
      await bundler('eth_sendUserOperation', [rpcOp(op), ENTRY_POINT])
      check(name, false, 'accepted')
    } catch (e) {
      check(name, e.message.includes(reason), e.message.slice(0, 120))
    }
  }
  const flip = (hex, byte) =>
    concatHex([slice(hex, 0, byte), toHex(Number(slice(hex, byte, byte + 1)) ^ 1, { size: 1 }), slice(hex, byte + 1)])
  const stranger = privateKeyToAccount(generatePrivateKey())
  await refused(
    'refused: valid ECDSA, tampered ML-DSA',
    { ...signed, signature: encode(ecdsa, flip(mldsa, 1000), expandedKey) },
    'signature',
  )
  await refused(
    'refused: valid ML-DSA, another ECDSA signer',
    { ...signed, signature: encode(await stranger.signTypedData(typedData), mldsa, expandedKey) },
    'signature',
  )
  await refused('refused: another amount', { ...signed, callData: execute(recipient, amount * 2n) }, 'signature')

  // --- ERC-7562: what the validation touches ---
  const handleOps = encodeFunctionData({
    abi: entryPoint09Abi,
    functionName: 'handleOps',
    args: [[toPackedUserOperation(signed)], stranger.address],
  })
  // Plain fetch, because the trace is larger than viem's response limit.
  const trace = await (
    await fetch(network.rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'debug_traceCall',
        params: [
          { from: network.executor, to: ENTRY_POINT, data: handleOps, gas: toHex(20_000_000) },
          'latest',
          { disableMemory: true, disableStack: true, disableStorage: true },
        ],
      }),
    })
  ).json()
  if (trace.error || trace.result.failed)
    throw new Error(`trace failed: ${JSON.stringify(trace.error ?? trace.result.returnValue)}`)
  const { structLogs } = trace.result
  // Anvil numbers the outer call's depth 1. The first call into the vault is its validation.
  const first = structLogs.findIndex((s) => s.depth === 2)
  const end = structLogs.findIndex((s, i) => i > first && s.depth === 1)
  // Its only plain CALL pays the prefund to the EntryPoint, whose own storage writes are not the vault's.
  let inEntryPoint = false
  const validation = structLogs.slice(first, end).filter((step) => {
    if (step.depth === 2) {
      inEntryPoint = step.op === 'CALL'
      return true
    }
    return !inEntryPoint
  })
  const FORBIDDEN = [
    'ORIGIN',
    'GASPRICE',
    'BLOCKHASH',
    'COINBASE',
    'TIMESTAMP',
    'NUMBER',
    'DIFFICULTY',
    'PREVRANDAO',
    'GASLIMIT',
    'BASEFEE',
    'BLOBHASH',
    'BLOBBASEFEE',
    'SELFBALANCE',
    'BALANCE',
    'CREATE',
    'CREATE2',
    'SELFDESTRUCT',
    'INVALID',
  ]
  const used = [...new Set(validation.map((s) => s.op))]
  const gasMisuse = validation.some((s, i) => s.op === 'GAS' && !/CALL/.test(validation[i + 1]?.op))
  const badOps = used.filter((op) => FORBIDDEN.includes(op))
  check(
    'validation uses no opcode that ERC-7562 forbids',
    validation.length > 10_000 && !badOps.length && !gasMisuse,
    `${validation.length} steps${badOps.length ? `, found ${badOps}` : ''}${gasMisuse ? ', GAS not followed by a call' : ''}`,
  )
  check('validation reads and writes no storage', !used.some((op) => /^(SLOAD|SSTORE|TLOAD|TSTORE)$/.test(op)))
  results.gas.validateUserOpFrame = validation[0].gas - validation.at(-1).gas

  // --- Execute ---
  const submitted = await bundler('eth_sendUserOperation', [rpcOp(signed), ENTRY_POINT])
  check('Alto accepts the operation under the same hash', submitted === hash)
  let receipt = null
  for (let i = 0; !receipt; i++) {
    if (i === 100) throw new Error('not included after 20 seconds')
    await new Promise((resolve) => setTimeout(resolve, 200))
    receipt = await bundler('eth_getUserOperationReceipt', [hash])
  }
  const onchain = await client.getTransactionReceipt({ hash: receipt.receipt.transactionHash })
  results.gas.transferWholeTransaction = Number(onchain.gasUsed)
  results.gas.transferChargedToVault = Number(receipt.actualGasUsed)
  check('the operation succeeded', receipt.success && onchain.status === 'success')
  const events = onchain.logs
    .filter((l) => l.address.toLowerCase() === vault.toLowerCase())
    .map((l) => decodeEventLog({ abi: vaultAbi, ...l }))
  check(
    'exactly one HybridSignatureVerified event, with matching hashes',
    events.length === 1 &&
      events[0].args.userOpHash === hash &&
      events[0].args.pqKeyId === pqKeyId &&
      events[0].args.ecdsaSigner === owner.address &&
      events[0].args.pqVerifier === VERIFIER &&
      events[0].args.ecdsaSignatureHash === keccak256(ecdsa) &&
      events[0].args.mldsaSignatureHash === keccak256(mldsa),
  )
  check('the recipient received the exact amount', (await client.getBalance({ address: recipient })) === amount)
  await refused('refused: replay', signed, 'nonce')

  // Only a complete run is kept as evidence.
  if (!process.exitCode) {
    mkdirSync(new URL('docs/evidence/', root), { recursive: true })
    writeFileSync(new URL('docs/evidence/phase1-bundler.json', root), `${JSON.stringify(results, null, 2)}\n`)
  }
  console.table(results.gas)
  console.log('estimate', results.estimate)
} catch (e) {
  console.error('FAIL ', e.message)
  process.exitCode = 1
} finally {
  network?.stop()
}
