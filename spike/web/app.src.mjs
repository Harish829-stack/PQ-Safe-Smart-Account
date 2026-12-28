import { createPublicClient, encodeFunctionData, formatEther, getAddress, http, isAddress, parseEther, parseEventLogs, recoverAddress, size, zeroAddress } from 'viem'
import { sepolia } from 'viem/chains'
import * as L from '../lib.mjs'

const $ = (id) => document.getElementById(id)
const evidence = { startedAt: new Date().toISOString(), userAgent: navigator.userAgent, steps: {} }
const s = {} // in-memory session
const TX = 'https://sepolia.etherscan.io/tx/'
const MIN_VERIFICATION_GAS = 1_700_000n // tested floor: a low estimate must never reach signing
const AMOUNT = parseEther('0.0001')
const SIMULATION_SENDER = '0x000000000000000000000000000000000000dEaD' // no code, no known key

const post = async (path, body) => (await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
const bundler = async (method, params) => {
  const r = await post('/bundler', { jsonrpc: '2.0', id: 1, method, params })
  if (r.error) throw Object.assign(new Error(`Bundler: ${r.error.message}`), { bundlerError: r.error })
  return r.result
}
const pub = createPublicClient({ chain: sepolia, transport: http(`${location.origin}/rpc`), pollingInterval: 4000 })
const hex = (n) => `0x${BigInt(n).toString(16)}`

// EIP-6963 discovery, so another wallet cannot stand in for MetaMask.
const wallets = {}
addEventListener('eip6963:announceProvider', (e) => { wallets[e.detail.info.rdns] = e.detail })
dispatchEvent(new Event('eip6963:requestProvider'))
const eth = (method, params) => s.provider.request({ method, params })
const snap = (method, params) => eth('wallet_invokeSnap', { snapId: L.SNAP_ID, request: { method, ...(params ? { params } : {}) } })

async function requireWallet() {
  if (!s.owner) throw new Error('Connect MetaMask first (step 1).')
  if (Number(await eth('eth_chainId')) !== L.CHAIN_ID) throw new Error('MetaMask is on another network. Repeat step 1.')
  const [a] = await eth('eth_accounts')
  if (!a || getAddress(a) !== s.owner) throw new Error('MetaMask is on another account. Repeat step 1.')
}
const sendTx = async (tx) => {
  // Use the node's estimate, under Sepolia's live gas rules, instead of the wallet's guess.
  const gas = await pub.estimateGas({ account: s.owner, ...tx })
  const hash = await eth('eth_sendTransaction', [{ from: s.owner, to: tx.to, data: tx.data ?? '0x', value: hex(tx.value ?? 0n), gas: hex((gas * 12n) / 10n) }])
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 300_000 })
  if (receipt.status !== 'success') throw new Error(`Transaction reverted: ${TX}${hash}`)
  return { hash, estimate: Number(gas), gasUsed: Number(receipt.gasUsed) }
}

const steps = {
  async connect() {
    const found = wallets['io.metamask'] ?? wallets['io.metamask.flask']
    if (!found) throw new Error('MetaMask was not found in this browser.')
    s.provider = found.provider
    const [a] = await eth('eth_requestAccounts')
    await eth('wallet_switchEthereumChain', [{ chainId: hex(L.CHAIN_ID) }])
    s.owner = getAddress(a)
    s.op = s.sig = null
    const version = await eth('web3_clientVersion')
    return { owner: s.owner, metamask: version, flask: found.info.rdns.endsWith('flask'), balance: `${formatEther(await pub.getBalance({ address: s.owner }))} ETH` }
  },
  async snap() {
    await requireWallet()
    await eth('wallet_requestSnaps', { [L.SNAP_ID]: { version: L.SNAP_VERSION } })
    const installed = (await eth('wallet_getSnaps'))[L.SNAP_ID]
    if (installed?.version !== L.SNAP_VERSION) throw new Error(`Snap version is ${installed?.version ?? 'missing'}, expected ${L.SNAP_VERSION}.`)
    return { snap: L.SNAP_ID, version: installed.version }
  },
  async key() {
    await requireWallet()
    const keys = await snap('qs_listKeys')
    let k = keys[0] && { keyId: keys[0].keyId, publicKey: keys[0].publicKeyFull }
    const reused = Boolean(k)
    if (!k) k = await snap('qs_generateKeyPair', { label: 'Phase 0 vault' })
    s.key = { keyId: k.keyId, raw: k.publicKey, ...L.expandKey(k.publicKey) }
    // The verifier's own validation: exact shape and one canonical encoding.
    const echoed = await pub.readContract({ address: s.d.mldsa65Verifier.address, abi: L.verifierAbi, functionName: 'setKey', args: [s.key.expandedKey] })
    if (echoed !== s.key.expandedKey) throw new Error('The verifier did not accept the expanded key.')
    return { keyId: k.keyId, reused, rawKeyBytes: size(k.publicKey), expandedKeyBytes: size(s.key.expandedKey), pqKeyId: s.key.pqKeyId }
  },
  async create() {
    await requireWallet()
    if (!s.key) throw new Error('Load the ML-DSA-65 key first (step 3).')
    if (!$('ack').checked) throw new Error('Confirm the key-loss warning first.')
    const args = [s.owner, s.key.pqKeyId, s.key.raw]
    const vault = await pub.readContract({ address: s.d.factory.address, abi: L.factoryAbi, functionName: 'predictVault', args })
    let tx = null
    if (!(await pub.getCode({ address: vault }))) {
      tx = await sendTx({ to: s.d.factory.address, data: encodeFunctionData({ abi: L.factoryAbi, functionName: 'createVault', args }) })
    }
    const read = (functionName) => pub.readContract({ address: vault, abi: L.vaultAbi, functionName })
    if ((await read('pqKeyId')) !== s.key.pqKeyId || (await read('ecdsaOwner')) !== s.owner) throw new Error('The vault does not match your keys. Do not deposit.')
    s.vault = vault
    return { vault, keysMatch: true, ...(tx ? { tx: TX + tx.hash, gasUsed: tx.gasUsed, estimate: tx.estimate } : { note: 'already existed' }) }
  },
  async deposit() {
    await requireWallet()
    if (!s.vault) throw new Error('Create the vault first (step 4).')
    const tx = await sendTx({ to: s.vault, value: parseEther('0.005') })
    return { tx: TX + tx.hash, vaultBalance: `${formatEther(await pub.getBalance({ address: s.vault }))} ETH` }
  },
  async prepare() {
    await requireWallet()
    if (!s.vault) throw new Error('Create the vault first (step 4).')
    s.op = s.sig = null
    const input = $('recipient').value.trim()
    if (input && !isAddress(input)) throw new Error('The recipient is not a valid address.')
    const to = input ? getAddress(input) : s.owner
    if (to === zeroAddress) throw new Error('The recipient cannot be the zero address.')
    const { standard } = await bundler('pimlico_getUserOperationGasPrice', [])
    const op = {
      sender: s.vault, nonce: await pub.readContract({ address: L.ENTRY_POINT, abi: L.entryPoint09Abi, functionName: 'getNonce', args: [s.vault, 0n] }),
      callData: L.executeCall(to, AMOUNT), callGasLimit: 0n, verificationGasLimit: 0n, preVerificationGas: 0n,
      maxFeePerGas: BigInt(standard.maxFeePerGas), maxPriorityFeePerGas: BigInt(standard.maxPriorityFeePerGas), signature: L.estimationSignature(s.key.expandedKey),
    }
    const est = await bundler('eth_estimateUserOperationGas', [L.rpcOp(op), L.ENTRY_POINT])
    const margin = (v) => (BigInt(v) * 12n) / 10n
    op.callGasLimit = margin(est.callGasLimit)
    op.preVerificationGas = margin(est.preVerificationGas)
    op.verificationGasLimit = margin(est.verificationGasLimit)
    if (op.verificationGasLimit < MIN_VERIFICATION_GAS) op.verificationGasLimit = MIN_VERIFICATION_GAS
    op.signature = '0x'
    const maxFee = (op.callGasLimit + op.preVerificationGas + op.verificationGasLimit) * op.maxFeePerGas
    if ((await pub.getBalance({ address: s.vault })) < AMOUNT + maxFee) throw new Error(`The vault needs at least ${formatEther(AMOUNT + maxFee)} ETH. Deposit first.`)
    const hash = await L.checkedHash(pub, op)
    s.op = op; s.hash = hash
    return { network: 'Sepolia', recipient: to, amount: `${formatEther(AMOUNT)} ETH`, maximumFee: `${formatEther(maxFee)} ETH`, estimate: Object.fromEntries(Object.entries(est).map(([k, v]) => [k, Number(v ?? 0)])), userOpHash: hash, hashMatchesEntryPoint: true }
  },
  async sign() {
    await requireWallet()
    if (!s.op) throw new Error('Prepare the transfer first (step 6).')
    s.sig = null
    // JSON cannot carry bigints, so numbers go to the wallet as decimal strings.
    const data = JSON.stringify({ ...L.typedData(s.op), types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }], ...L.typedData(s.op).types } }, (_, v) => (typeof v === 'bigint' ? v.toString() : v))
    show('sign', '1 of 2: approve the typed data in MetaMask…')
    const ecdsa = await eth('eth_signTypedData_v4', [s.owner, data])
    const signer = await recoverAddress({ hash: s.hash, signature: ecdsa })
    if (signer !== s.owner) throw new Error(`Signature is from ${signer}, not the vault owner.`)
    show('sign', `1 of 2 done, signer ${signer}\n2 of 2: approve in the Snap. Check that it shows Hash: ${s.hash.slice(0, 18)}...`)
    const mldsa = L.parseHybrid(await snap('qs_signHybrid', { keyId: s.key.keyId, messageHash: s.hash, ecdsaSignature: ecdsa }), ecdsa)
    if (!L.verifyLocally(mldsa, s.hash, s.key.raw)) throw new Error('The ML-DSA signature did not verify locally.')
    s.sig = L.encodeSignature(ecdsa, mldsa, s.key.expandedKey)
    return { recoveredSigner: signer, matchesOwner: true, ecdsaBytes: size(ecdsa), mldsaBytes: size(mldsa), mldsaVerifiedByNoble: true }
  },
  async submit() {
    if (!s.sig) throw new Error('Sign first (step 7).')
    const op = { ...s.op, signature: s.sig }
    if ((await pub.readContract({ address: L.ENTRY_POINT, abi: L.entryPoint09Abi, functionName: 'getNonce', args: [s.vault, 0n] })) !== op.nonce) throw new Error('The nonce changed. Prepare and sign again.')
    // Simulate the exact signed operation before sending it. EntryPoint v0.9 only accepts handleOps from an account
    // without code, and a MetaMask smart account (EIP-7702) has code, so the simulation never uses the user's account.
    try {
      await pub.call({ account: SIMULATION_SENDER, to: L.ENTRY_POINT, data: encodeFunctionData({ abi: L.entryPoint09Abi, functionName: 'handleOps', args: [[L.toPackedUserOperation(op)], SIMULATION_SENDER] }) })
    } catch (e) { throw new Error(`Simulation failed, nothing was sent. ${L.explainRevert(e)}`) }
    const hash = await bundler('eth_sendUserOperation', [L.rpcOp(op), L.ENTRY_POINT])
    if (hash !== s.hash) throw new Error('The bundler returned a different operation hash.')
    s.sig = null; s.op = null
    for (let i = 0; i < 90; i++) {
      show('submit', `Accepted by the bundler. Waiting for inclusion… ${hash}`)
      const r = await bundler('eth_getUserOperationReceipt', [hash])
      if (r) {
        const tx = await pub.getTransactionReceipt({ hash: r.receipt.transactionHash })
        const ev = parseEventLogs({ abi: L.vaultAbi, eventName: 'HybridSignatureVerified', logs: tx.logs.filter((l) => getAddress(l.address) === s.vault) }).filter((e) => e.args.userOpHash === hash)
        if (!r.success || ev.length !== 1) throw new Error(`Operation failed or event missing: ${TX}${tx.transactionHash}`)
        return { userOpHash: hash, tx: TX + tx.transactionHash, transactionGasUsed: Number(tx.gasUsed), gasChargedToVault: Number(r.actualGasUsed), chargedWei: String(BigInt(r.actualGasCost)), hybridEvent: true }
      }
      await new Promise((ok) => setTimeout(ok, 2000))
    }
    throw new Error(`Not included after 3 minutes. Do not sign again yet; check status for ${hash}.`)
  },
}

function show(id, value, cls = '') { $(id).className = cls; $(id).textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2) }
function refresh() {
  document.querySelector('[data-step=sign]').disabled = !s.op
  document.querySelector('[data-step=submit]').disabled = !s.sig
}
for (const b of document.querySelectorAll('button[data-step]')) b.addEventListener('click', async () => {
  const id = b.dataset.step
  b.disabled = true; show(id, 'Working…')
  try {
    if (!s.d && !['connect', 'snap'].includes(id)) throw new Error('No deployment found. Run scripts/deploy.sh, then reload this page.')
    const r = await steps[id](); show(id, r, 'pass'); evidence.steps[id] = { ok: true, at: new Date().toISOString(), ...r }
  } catch (e) {
    const rejected = e.code === 4001 || e.cause?.code === 4001 || /User rejected/i.test(e.message)
    const message = rejected ? 'You rejected the request. Nothing was sent. You can try again.' : (e.shortMessage || e.message || String(e))
    show(id, message, 'fail'); evidence.steps[id] = { ok: false, at: new Date().toISOString(), message, ...(e.bundlerError ? { bundlerError: e.bundlerError } : {}) }
  }
  b.disabled = false; refresh()
  post('/evidence', evidence).catch(() => {})
})
const d = await fetch('/deployment')
if (d.ok) { s.d = await d.json(); $('deployment').textContent = `Factory ${s.d.factory.address} · verifier ${s.d.mldsa65Verifier.address}` } else $('deployment').textContent = (await d.json()).error
