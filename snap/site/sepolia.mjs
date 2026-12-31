// Asks the live verifiers on Sepolia about a signature. Every call only reads: it needs no wallet, costs nothing and leaves
// nothing on the chain. The node gets the public key, the hash and the signature, but not the message.

import { CONTRACTS } from './contracts.mjs'
import { expandFalconSignature } from './falcon.mjs'
import { toHex } from './signers.mjs'

const RPC = 'https://ethereum-sepolia-rpc.publicnode.com'
const VERIFY = '024ad318' // verify(bytes,bytes32,bytes). A verifier also gives it as the answer to a valid signature.
const VERIFIER_KEY = 'da9d3a5f' // verifierKey(uint8,bytes)

export const verifierOf = (algorithm) => CONTRACTS.verifiers[algorithm]

/** The signature as the verifier reads it. Undefined if there is no such form, which some changes to Falcon-512 cause. */
export function toVerifierForm(algorithm, signature) {
  if (algorithm !== 'Falcon-512') return toHex(signature)
  try {
    return toHex(expandFalconSignature(signature))
  } catch {
    return undefined
  }
}

const word = (value) => value.toString(16).padStart(64, '0')
/** Bytes in the ABI's encoding: the length, then the bytes, filled up to whole words. */
const encodeBytes = (hex) => {
  const digits = hex.slice(2)
  return word(digits.length / 2) + digits.padEnd(Math.ceil(digits.length / 64) * 64, '0')
}

async function ask(method, params) {
  const response = await fetch(RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(20_000),
  })
  const { result, error } = await response.json()
  if (typeof result !== 'string') throw new Error(error?.message ?? 'no result')
  return result
}

/** Our contract PQKeys makes the verifier's form of a key. It is always the same, so one question per key is enough. */
const keys = new Map()
async function verifierKey(id, publicKey, block) {
  const known = keys.get(publicKey)
  if (known) return known
  const data = `0x${VERIFIER_KEY}${word(id)}${word(64)}${encodeBytes(publicKey)}`
  const answer = await ask('eth_call', [{ to: CONTRACTS.pqKeys, data }, block])
  const length = Number.parseInt(answer.slice(66, 130), 16)
  const key = `0x${answer.slice(130, 130 + 2 * length)}`
  keys.set(publicKey, key)
  return key
}

/** `signature` is in the verifier's form. */
export async function askSepolia(algorithm, { signature, hash, publicKey }) {
  const { id, address } = verifierOf(algorithm)
  // Two blocks back, because the nodes behind one address are not always equally far.
  const blockNumber = Number(await ask('eth_blockNumber', [])) - 2
  const block = `0x${blockNumber.toString(16)}`
  const key = encodeBytes(await verifierKey(id, publicKey, block))
  const data = `0x${VERIFY}${word(96)}${hash.slice(2)}${word(96 + key.length / 2)}${key}${encodeBytes(signature)}`
  const start = performance.now()
  const raw = await ask('eth_call', [{ to: address, data }, block])
  return {
    address,
    blockNumber,
    raw,
    time: Math.round(performance.now() - start),
    isValid: raw === `0x${VERIFY.padEnd(64, '0')}`,
  }
}

/** The same questions for a terminal. */
export const command = (algorithm, { signature, hash, publicKey }) => {
  const { id, address } = verifierOf(algorithm)
  return `RPC=${RPC}
KEY=$(cast call ${CONTRACTS.pqKeys} "verifierKey(uint8,bytes)(bytes)" ${id} ${publicKey} --rpc-url $RPC)
cast call ${address} "verify(bytes,bytes32,bytes)(bytes4)" $KEY ${hash} ${signature} --rpc-url $RPC`
}
