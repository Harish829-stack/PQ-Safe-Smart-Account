// The two places where a key can live: the Snap in MetaMask Flask, or this page.

import { sha256 } from '@noble/hashes/sha2.js'
import { falcon512padded, falcon1024padded } from '@noble/post-quantum/falcon.js'
import { ml_dsa44, ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js'
import { SNAP_VERSION } from './version.mjs'

/** On your own computer, the page tests the Snap that "pnpm start" serves. Everywhere else it takes the one from npm. */
export const isLocal = location.hostname === 'localhost'
const SNAP_ID = isLocal ? 'local:http://localhost:8317' : 'npm:pq-signer-snap'

export const SCHEMES = {
  'ML-DSA-44': ml_dsa44,
  'ML-DSA-65': ml_dsa65,
  'SLH-DSA-SHA2-128s': slh_dsa_sha2_128s,
  'Falcon-512': falcon512padded,
  'Falcon-1024': falcon1024padded,
}

export const fromHex = (hex) => Uint8Array.from(hex.slice(2).match(/../g), (byte) => Number.parseInt(byte, 16))
export const toHex = (bytes) => `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
export const hashOf = (message) => toHex(sha256(new TextEncoder().encode(message)))

/** Checks a signature here, without the Snap. noble throws on some broken signatures, which is a refusal too. */
export function verify(algorithm, signature, hash, publicKey) {
  try {
    return SCHEMES[algorithm].verify(signature, fromHex(hash), fromHex(publicKey))
  } catch {
    return false
  }
}

// MetaMask and MetaMask Flask can both be installed, so ask every wallet to announce itself and take Flask (EIP-6963).
let flask
export function findFlask(onFound) {
  addEventListener('eip6963:announceProvider', ({ detail }) => {
    if (detail.info.rdns !== 'io.metamask.flask') return
    flask = detail.provider
    onFound()
  })
  dispatchEvent(new Event('eip6963:requestProvider'))
}

/** The version from npm has to be exactly the one that this page was made for. */
export async function isSnapInstalled() {
  const version = (await flask.request({ method: 'wallet_getSnaps' }))[SNAP_ID]?.version
  return isLocal ? Boolean(version) : version === SNAP_VERSION
}

const callSnap = (method, params) =>
  flask.request({
    method: 'wallet_invokeSnap',
    params: { snapId: SNAP_ID, request: params ? { method, params } : { method } },
  })

/** MetaMask installs a local Snap anew on every request, and refusing that removes the Snap. So ask only when needed. */
export async function connectSnap(installAgain = false) {
  if (installAgain || !(await isSnapInstalled())) {
    await flask.request({
      method: 'wallet_requestSnaps',
      params: { [SNAP_ID]: isLocal ? {} : { version: SNAP_VERSION } },
    })
  }
  return {
    inSnap: true,
    waiting: 'Waiting for MetaMask…',
    listKeys: () => callSnap('pq_listKeys'),
    createKey: (algorithm, label) => callSnap('pq_createKey', { algorithm, label }),
    signHash: async (keyId, hash) => (await callSnap('pq_signHash', { keyId, hash })).signature,
  }
}

/** For visitors without Flask. The keys and signatures are real, but nothing is stored, and MetaMask isn't involved. */
export function temporarySigner() {
  const keys = []
  const secrets = new Map()
  return {
    inSnap: false,
    waiting: 'Working…',
    listKeys: async () => [...keys],
    async createKey(algorithm, label) {
      const { publicKey, secretKey } = SCHEMES[algorithm].keygen()
      const key = { keyId: toHex(sha256(publicKey).slice(0, 16)), algorithm, label, publicKey: toHex(publicKey) }
      keys.push(key)
      secrets.set(key.keyId, secretKey)
      return key
    },
    async signHash(keyId, hash) {
      const { algorithm } = keys.find((key) => key.keyId === keyId)
      return toHex(SCHEMES[algorithm].sign(fromHex(hash), secrets.get(keyId)))
    },
  }
}
