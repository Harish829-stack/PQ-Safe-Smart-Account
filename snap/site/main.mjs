import { falcon512padded, falcon1024padded } from '@noble/post-quantum/falcon.js'
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js'
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js'

// GitHub Pages can't forbid other websites to show this page in a frame, so a framed page stops here, with dead buttons.
if (window.top !== window) throw new Error('This page does not work in a frame')

const SNAP_ID = 'local:http://localhost:8317'

const VERIFIERS = {
  'ML-DSA-44': ml_dsa44,
  'SLH-DSA-SHA2-128s': slh_dsa_sha2_128s,
  'Falcon-512': falcon512padded,
  'Falcon-1024': falcon1024padded,
}

const $ = (id) => document.getElementById(id)
const fromHex = (hex) => Uint8Array.from(hex.slice(2).match(/../g), (byte) => Number.parseInt(byte, 16))
const toHex = (bytes) => `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
const shorten = (hex) => (hex.length > 100 ? `${hex.slice(0, 66)}… (${hex.length / 2 - 1} bytes)` : hex)

// MetaMask and MetaMask Flask can both be installed, so ask every wallet to announce itself and take Flask (EIP-6963).
let flask
addEventListener('eip6963:announceProvider', ({ detail }) => {
  if (detail.info.rdns === 'io.metamask.flask') flask = detail.provider
})
dispatchEvent(new Event('eip6963:requestProvider'))

const callSnap = (method, params) =>
  flask.request({
    method: 'wallet_invokeSnap',
    params: { snapId: SNAP_ID, request: params ? { method, params } : { method } },
  })

function showResult(rows) {
  $('result').replaceChildren(
    ...Object.entries(rows).flatMap(([name, value]) => {
      const term = document.createElement('dt')
      const description = document.createElement('dd')
      term.textContent = name
      description.textContent = shorten(String(value))
      return [term, description]
    }),
  )
}

function fill(select, options) {
  select.replaceChildren(...options.map(([value, text]) => new Option(text, value)))
}

let keys = []

async function refreshKeys(selected) {
  keys = await callSnap('pq_listKeys')
  fill(
    $('key'),
    keys.map(({ keyId, algorithm, label }) => [keyId, `${label}, ${algorithm}, ${keyId.slice(0, 10)}…`]),
  )
  if (selected) $('key').value = selected
  $('label').value = `key ${keys.length + 1}` // each key needs its own label
  $('sign').querySelector('button:not([type])').disabled = keys.length === 0
}

/** Runs an action with its button disabled, and shows what went wrong if it fails. */
async function run(button, waiting, action) {
  button.disabled = true
  showResult({})
  $('status').textContent = waiting
  try {
    $('status').textContent = await action()
  } catch (error) {
    $('status').textContent = error.code === 4001 ? 'You refused the request in MetaMask.' : `Failed: ${error.message}`
  } finally {
    button.disabled = false
  }
}

/** MetaMask installs a local Snap anew on every request, and refusing that removes the Snap. So ask only when needed. */
const connect = (button, installAgain) =>
  run(button, 'Approve the Snap in MetaMask Flask.', async () => {
    if (!flask)
      throw new Error('no MetaMask Flask in this browser profile. Install or enable it, then reload the page.')
    // Until the Snap answers below, nothing here can be used: a refused installation leaves no Snap and no keys.
    fill($('key'), [])
    for (const form of ['create', 'sign']) $(form).querySelector('button:not([type])').disabled = true
    let installed = await flask.request({ method: 'wallet_getSnaps' })
    if (installAgain || !installed[SNAP_ID]) {
      installed = await flask.request({ method: 'wallet_requestSnaps', params: { [SNAP_ID]: {} } })
    }
    const algorithms = await callSnap('pq_getAlgorithms')
    fill(
      $('algorithm'),
      algorithms.map(({ algorithm, standard, category }) => [
        algorithm,
        `${algorithm} (${standard}, category ${category})`,
      ]),
    )
    $('create').querySelector('button:not([type])').disabled = false
    await refreshKeys()
    return `PQ Signer ${installed[SNAP_ID].version} is ready.`
  })

$('connect').addEventListener('click', ({ target }) => connect(target, false))
$('install-again').addEventListener('click', ({ target }) => connect(target, true))

$('create').addEventListener('submit', (event) => {
  event.preventDefault()
  run(event.submitter, 'Approve the new key in MetaMask Flask.', async () => {
    const key = await callSnap('pq_createKey', { algorithm: $('algorithm').value, label: $('label').value })
    await refreshKeys(key.keyId)
    showResult({ Algorithm: key.algorithm, 'Key ID': key.keyId, 'Public key': key.publicKey })
    return 'Key created.'
  })
})

$('sign').addEventListener('submit', (event) => {
  event.preventDefault()
  run(event.submitter, 'Compare the hash in MetaMask Flask with the one here, then approve.', async () => {
    const { keyId, algorithm, publicKey } = keys.find((key) => key.keyId === $('key').value)
    const hash = $('hash').value
    const { signature } = await callSnap('pq_signHash', { keyId, hash })
    // Never trust the Snap's answer: check the signature here, and check that a changed one fails.
    const [signatureBytes, hashBytes, keyBytes] = [signature, hash, publicKey].map(fromHex)
    const valid = VERIFIERS[algorithm].verify(signatureBytes, hashBytes, keyBytes)
    signatureBytes[signatureBytes.length >> 1] ^= 1
    const changedValid = VERIFIERS[algorithm].verify(signatureBytes, hashBytes, keyBytes)
    showResult({
      Algorithm: algorithm,
      Hash: hash,
      Signature: signature,
      'Signature is valid': valid ? 'yes' : 'NO',
      'Same signature with one bit changed': changedValid ? 'ACCEPTED' : 'refused',
    })
    return valid && !changedValid ? 'Signed and checked.' : 'The signature check failed.'
  })
})

const newHash = () => {
  $('hash').value = toHex(crypto.getRandomValues(new Uint8Array(32)))
}
$('new-hash').addEventListener('click', newHash)
newHash()
