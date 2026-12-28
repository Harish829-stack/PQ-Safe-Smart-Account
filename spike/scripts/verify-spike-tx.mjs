// Read-only. Checks one Phase 0 transaction using only chain data and the recorded deployment.
// Usage: node scripts/verify-spike-tx.mjs <txHash>   (Phase 4 replaces this with the full verifier.)
import { readFileSync, writeFileSync } from 'node:fs'
import { createPublicClient, decodeAbiParameters, decodeFunctionData, formatEther, http, keccak256, parseEventLogs, recoverAddress, size } from 'viem'
import { sepolia } from 'viem/chains'
import * as L from '../lib.mjs'

const txHash = process.argv[2]
if (!/^0x[0-9a-fA-F]{64}$/.test(txHash ?? '')) throw new Error('usage: verify-spike-tx.mjs <txHash>')
const d = JSON.parse(readFileSync(new URL('../deployment.json', import.meta.url)))
const pub = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com') })
const checks = {}
const check = (name, ok, detail) => { checks[name] = { pass: Boolean(ok), ...(detail === undefined ? {} : { detail }) }; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === undefined ? '' : `  (${detail})`}`); if (!ok) process.exitCode = 1 }

const [tx, receipt] = await Promise.all([pub.getTransaction({ hash: txHash }), pub.getTransactionReceipt({ hash: txHash })])
check('transaction succeeded and called EntryPoint v0.9 directly', receipt.status === 'success' && tx.to.toLowerCase() === L.ENTRY_POINT.toLowerCase())
const { functionName, args: [ops] } = decodeFunctionData({ abi: L.entryPoint09Abi, data: tx.input })
const uoes = parseEventLogs({ abi: L.entryPoint09Abi, eventName: 'UserOperationEvent', logs: receipt.logs.filter((l) => l.address.toLowerCase() === L.ENTRY_POINT.toLowerCase()) })
const hashOf = (op) => pub.readContract({ address: L.ENTRY_POINT, abi: L.entryPoint09Abi, functionName: 'getUserOpHash', args: [op] })
// Phase 0 handles exactly one vault operation per transaction.
const created = await pub.getLogs({ address: d.factory.address, event: L.factoryAbi.find((x) => x.name === 'VaultCreated'), fromBlock: BigInt(d.factory.block), toBlock: receipt.blockNumber })
const op = ops.find((o) => created.some((c) => c.args.vault.toLowerCase() === o.sender.toLowerCase()))
if (!op) throw new Error('No operation from a vault of the known factory in this transaction')
const creation = created.find((c) => c.args.vault.toLowerCase() === op.sender.toLowerCase()).args
const hash = await hashOf(op)
const uoe = uoes.find((e) => e.args.userOpHash === hash)
check('operation found in calldata, with a successful UserOperationEvent', functionName === 'handleOps' && uoe?.args.success, hash)
const [ecdsa, mldsa, key] = decodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }, { type: 'bytes' }], op.signature)
check('signature sizes are 65 and 3,309 bytes, key is 38,112 bytes', size(ecdsa) === 65 && size(mldsa) === 3309 && size(key) === 38112)
const ev = parseEventLogs({ abi: L.vaultAbi, eventName: 'HybridSignatureVerified', logs: receipt.logs.filter((l) => l.address.toLowerCase() === op.sender.toLowerCase()) })
check('exactly one HybridSignatureVerified event, matching both signatures', ev.length === 1 && ev[0].args.userOpHash === hash && ev[0].args.ecdsaSignatureHash === keccak256(ecdsa) && ev[0].args.mldsaSignatureHash === keccak256(mldsa))
const expanded = L.expandKey(creation.mldsaPublicKey)
const onchainKeyId = await pub.readContract({ address: op.sender, abi: L.vaultAbi, functionName: 'pqKeyId' })
check('raw key from VaultCreated expands to the calldata key and the vault commitment', expanded.expandedKey === key && expanded.pqKeyId === onchainKeyId, onchainKeyId)
check('ML-DSA-65 signature verifies in noble, independent of the contracts', L.verifyLocally(mldsa, hash, creation.mldsaPublicKey))
const verify = (s) => pub.readContract({ address: d.mldsa65Verifier.address, abi: L.verifierAbi, functionName: 'verify', args: [key, hash, s] })
const SELECTOR = '0x024ad318'
check('live on-chain verifier accepts the signature', (await verify(mldsa)) === SELECTOR)
const i = 2 + 2 * 1000
const tampered = mldsa.slice(0, i) + (parseInt(mldsa.slice(i, i + 2), 16) ^ 1).toString(16).padStart(2, '0') + mldsa.slice(i + 2)
check('live on-chain verifier rejects it with one bit flipped', (await verify(tampered)) === '0xffffffff')
const owner = await pub.readContract({ address: op.sender, abi: L.vaultAbi, functionName: 'ecdsaOwner' })
check('ECDSA signer is the vault owner', (await recoverAddress({ hash, signature: ecdsa })) === owner && ev[0]?.args.ecdsaSigner === owner, owner)
check('verifier code hash matches the deployment record', keccak256(await pub.getCode({ address: d.mldsa65Verifier.address })) === d.mldsa65Verifier.codeHash)
const call = decodeFunctionData({ abi: L.vaultAbi, data: op.callData })
const out = { txHash, block: Number(receipt.blockNumber), bundler: tx.from, vault: op.sender, recipient: call.args[0], amountEth: formatEther(call.args[1]), userOpHash: hash,
  calldataBytes: size(tx.input), transactionGasUsed: Number(receipt.gasUsed), gasChargedToVault: Number(uoe.args.actualGasUsed), chargedToVaultEth: formatEther(uoe.args.actualGasCost), paidByBundlerEth: formatEther(receipt.gasUsed * receipt.effectiveGasPrice) }
const [b0, b1] = await Promise.all([receipt.blockNumber - 1n, receipt.blockNumber].map((blockNumber) => pub.getBalance({ address: call.args[0], blockNumber }))).catch(() => [])
if (b1 !== undefined) check('recipient balance rose by the exact amount', b1 - b0 === call.args[1], `${out.amountEth} ETH`)
else console.log('SKIP  recipient balance (node has no historical state)')
console.log(JSON.stringify(out, null, 2))
writeFileSync(new URL(`../evidence/verified-${txHash.slice(0, 10)}.json`, import.meta.url), JSON.stringify({ verifiedAt: new Date().toISOString(), ...out, checks }, null, 2) + '\n')
