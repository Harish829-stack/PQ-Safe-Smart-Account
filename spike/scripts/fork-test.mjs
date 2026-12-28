// Runs the whole flow on a local Anvil fork of Sepolia (Amsterdam rules, the real EntryPoint v0.9 code).
// SIMULATED here: the MetaMask account (an ephemeral key) and the Snap's dialogs and storage.
// REAL here: the published Snap bundle's cryptography, ZKNox's verifier, the EntryPoint, all gas numbers (local).
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import {
  createPublicClient, createTestClient, createWalletClient, decodeErrorResult, decodeEventLog, encodeDeployData, encodeFunctionData, http, keccak256,
  parseEther, recoverAddress, size, toHex,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import * as L from '../lib.mjs'
import { loadSnapWithMockServices } from '../test/snap-harness.mjs'

const root = new URL('../../', import.meta.url)
const read = (p) => readFileSync(new URL(p, root), 'utf8')
const artifact = (p) => JSON.parse(read(p))
const RPC = process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com'
const PORT = 8555
const results = { ranAt: new Date().toISOString(), environment: 'local Anvil fork of Sepolia, hardfork amsterdam', gas: {}, checks: {} }
const check = (name, ok, detail) => {
  results.checks[name] = { pass: Boolean(ok), ...(detail ? { detail } : {}) }
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`)
  if (!ok) process.exitCode = 1
}

const anvil = spawn('anvil', ['--fork-url', RPC, '--port', String(PORT), '--hardfork', 'amsterdam', '--silent'], { stdio: 'inherit' })
try {
  const transport = http(`http://127.0.0.1:${PORT}`, { timeout: 120_000 })
  const pub = createPublicClient({ chain: sepolia, transport, pollingInterval: 100 })
  const test = createTestClient({ chain: sepolia, transport, mode: 'anvil' })
  for (let i = 0; ; i++) { try { await pub.getChainId(); break } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 200)) } }

  const owner = privateKeyToAccount(generatePrivateKey()) // simulated MetaMask account
  const relayer = privateKeyToAccount(generatePrivateKey())
  for (const a of [owner, relayer]) await test.setBalance({ address: a.address, value: parseEther('10') })
  const ownerWallet = createWalletClient({ account: owner, chain: sepolia, transport })
  const relayWallet = createWalletClient({ account: relayer, chain: sepolia, transport })
  const send = async (label, wallet, tx) => {
    const gas = await pub.estimateGas({ account: wallet.account, ...tx })
    const hash = await wallet.sendTransaction({ ...tx, gas: (gas * 12n) / 10n })
    const receipt = await pub.waitForTransactionReceipt({ hash })
    if (receipt.status !== 'success') throw new Error(`${label} reverted`)
    results.gas[label] = Number(receipt.gasUsed)
    return receipt
  }

  // 1. Deploy helper, verifier, factory.
  const runtime = read('vendor/ETHDILITHIUM/test/f1600_170.hex').trim().replace(/^0x/, '')
  const helper = (await send('keccakHelper', relayWallet, { data: `0x61${(runtime.length / 2).toString(16).padStart(4, '0')}8061000b5f395ff3${runtime}` })).contractAddress
  const deploy = async (label, path, args) => {
    const a = artifact(path)
    return (await send(label, relayWallet, { data: encodeDeployData({ abi: a.abi, bytecode: a.bytecode.object, args }) })).contractAddress
  }
  const verifier = await deploy('mldsa65Verifier', 'vendor/ETHDILITHIUM/out/ZKNOX_dilithium65.sol/ZKNOX_dilithium65.json', [helper])
  const factory = await deploy('factory', 'spike/contracts/out/SpikeVault.sol/SpikeVaultFactory.json', [L.ENTRY_POINT, verifier])

  // 2. Load the published Snap bundle with simulated MetaMask services.
  const { dialogs, call: snapCall } = loadSnapWithMockServices()

  const key = await snapCall('qs_generateKeyPair', { label: 'fork test' })
  const { expandedKey, pqKeyId } = L.expandKey(key.publicKey)
  const canonical = await pub.readContract({ address: verifier, abi: L.verifierAbi, functionName: 'setKey', args: [expandedKey] })
  check('expanded key passes the verifier\'s own setKey validation', canonical === expandedKey, `${size(expandedKey)} bytes`)

  // 3. Create and fund the vault.
  const cargs = [owner.address, pqKeyId, key.publicKey]
  const vault = await pub.readContract({ address: factory, abi: L.factoryAbi, functionName: 'predictVault', args: cargs })
  await send('createVault', ownerWallet, { to: factory, data: encodeFunctionData({ abi: L.factoryAbi, functionName: 'createVault', args: cargs }) })
  check('vault is at the predicted address and commits to the key', (await pub.readContract({ address: vault, abi: L.vaultAbi, functionName: 'pqKeyId' })) === pqKeyId)
  await send('deposit', ownerWallet, { to: vault, value: parseEther('0.02') })

  // 4. Build, sign twice, execute.
  const recipient = privateKeyToAccount(generatePrivateKey()).address
  const amount = parseEther('0.0001')
  const base = {
    sender: vault, nonce: await pub.readContract({ address: L.ENTRY_POINT, abi: L.entryPoint09Abi, functionName: 'getNonce', args: [vault, 0n] }),
    callData: L.executeCall(recipient, amount), callGasLimit: 300_000n, verificationGasLimit: 2_500_000n, preVerificationGas: 1_500_000n,
    maxFeePerGas: 1_000_000_000n, maxPriorityFeePerGas: 1_000_000n, signature: '0x',
  }
  const hash = await L.checkedHash(pub, base)
  check('local typed-data hash equals EntryPoint.getUserOpHash', true, hash)
  const ecdsa = await owner.signTypedData(L.typedData(base))
  check('ECDSA signer recovered from the typed data is the owner', (await recoverAddress({ hash, signature: ecdsa })) === owner.address)
  const mldsa = L.parseHybrid(await snapCall('qs_signHybrid', { keyId: key.keyId, messageHash: hash, ecdsaSignature: ecdsa }), ecdsa)
  check('Snap signature verifies in noble', L.verifyLocally(mldsa, hash, key.publicKey))

  const handle = (op) => ({ to: L.ENTRY_POINT, data: encodeFunctionData({ abi: L.entryPoint09Abi, functionName: 'handleOps', args: [[L.toPackedUserOperation(op)], relayer.address] }) })
  const good = { ...base, signature: L.encodeSignature(ecdsa, mldsa, expandedKey) }
  const rejected = async (name, op, expected = 'AA24') => {
    try { await pub.call({ account: relayer, gas: 20_000_000n, ...handle(op) }); check(name, false, 'was accepted') }
    catch (e) {
      const raw = /0x220266b6[^0-9a-f]*([0-9a-f]+)/.exec(e.message) // FailedOp(uint256,string)
      const data = e.walk?.((x) => typeof x.data === 'string')?.data ?? (raw && `0x220266b6${raw[1]}`)
      if (!data) return check(name, false, e.shortMessage)
      const reason = String(decodeErrorResult({ abi: L.entryPoint09Abi, data }).args?.[1])
      check(name, reason.startsWith(expected), reason)
    }
  }
  const flip = (h, i) => { const n = 2 + i * 2; return h.slice(0, n) + (parseInt(h.slice(n, n + 2), 16) ^ 1).toString(16).padStart(2, '0') + h.slice(n + 2) }
  const stranger = privateKeyToAccount(generatePrivateKey())
  const wrongEcdsa = await stranger.signTypedData(L.typedData(base))
  const other = L.expandKey((await snapCall('qs_generateKeyPair', { label: 'other' })).publicKey).expandedKey
  await rejected('rejected: valid ECDSA, tampered ML-DSA', { ...base, signature: L.encodeSignature(ecdsa, flip(mldsa, 1000), expandedKey) })
  await rejected('rejected: valid ML-DSA, wrong ECDSA signer', { ...base, signature: L.encodeSignature(wrongEcdsa, mldsa, expandedKey) })
  await rejected('rejected: different PQ key', { ...base, signature: L.encodeSignature(ecdsa, mldsa, other) })
  await rejected('rejected: all-zero PQ key', { ...base, signature: L.encodeSignature(ecdsa, mldsa, toHex(new Uint8Array(L.EXPANDED_KEY_BYTES))) })
  await rejected('rejected: amount changed after signing', { ...good, callData: L.executeCall(recipient, amount * 2n) })

  const before = await pub.getBalance({ address: recipient })
  const receipt = await send('transferWholeTransaction', relayWallet, handle(good))
  const events = receipt.logs.filter((l) => l.address.toLowerCase() === vault.toLowerCase()).map((l) => decodeEventLog({ abi: L.vaultAbi, ...l }))
  check('exactly one HybridSignatureVerified event with matching hashes', events.length === 1 && events[0].args.userOpHash === hash
    && events[0].args.ecdsaSignatureHash === keccak256(ecdsa) && events[0].args.mldsaSignatureHash === keccak256(mldsa))
  check('recipient received the exact amount', (await pub.getBalance({ address: recipient })) - before === amount)
  await rejected('rejected: replay', good, 'AA25')

  results.dialogsShown = dialogs.length
  mkdirSync(new URL('spike/evidence/', root), { recursive: true })
  writeFileSync(new URL('spike/evidence/fork-test.json', root), JSON.stringify(results, null, 2) + '\n')
  // Runtime code for check-hosted.mjs. Public data, regenerated on every run.
  const code = {}
  for (const [n, a] of Object.entries({ helper, verifier, vault })) code[n] = { address: a, code: await pub.getCode({ address: a }) }
  mkdirSync(new URL('spike/cache/', root), { recursive: true })
  writeFileSync(new URL('spike/cache/runtime.json', root), JSON.stringify({ code, owner: owner.address, expandedKey, recipient }))
  console.table(results.gas)
} finally { anvil.kill() }
