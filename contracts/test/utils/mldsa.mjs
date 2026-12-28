// TEST ONLY. Makes real ML-DSA-65 keys and signatures for the Foundry tests (called through vm.ffi).
// The seeds are public test values. Never use these keys for anything of value.
//
//   node mldsa.mjs key  <seed32>          -> abi.encode(bytes rawKey, bytes expandedKey)
//   node mldsa.mjs sign <seed32> <hash32> -> signature
//   node mldsa.mjs dishonest-key          -> a well-formed expanded key that belongs to nobody (A = 0, t1 = 0, tr = 0)
//   node mldsa.mjs forge <hash32>         -> a signature under that key, made without any secret

import { shake256 } from '@noble/hashes/sha3.js'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { bytesToHex, concatBytes, encodeAbiParameters, hexToBytes } from 'viem'
import { publicKeyToBlob65 } from '../../../vendor/ETHDILITHIUM/js/mldsa65.js'

const [command, ...args] = process.argv.slice(2)
const keys = (seed) => ml_dsa65.keygen(hexToBytes(seed))

const commands = {
  key(seed) {
    const { publicKey } = keys(seed)
    return encodeAbiParameters(
      [{ type: 'bytes' }, { type: 'bytes' }],
      [bytesToHex(publicKey), publicKeyToBlob65(publicKey)],
    )
  },
  // Deterministic signing (no extra entropy), so that gas figures are reproducible.
  sign(seed, hash) {
    return bytesToHex(ml_dsa65.sign(hexToBytes(hash), keys(seed).secretKey, { extraEntropy: false }))
  },
  // Keeps the length words of an honest key, so that the verifier accepts its shape, and clears all key material.
  'dishonest-key'() {
    const blob = hexToBytes(publicKeyToBlob65(keys(`0x${'00'.repeat(32)}`).publicKey))
    const POLYS = 36,
      POLY_BYTES = 32 + 32 * 32 // a length word, then 256 fields of 32 bits
    for (let i = 0; i < POLYS; i++) blob.fill(0, i * POLY_BYTES + 32, (i + 1) * POLY_BYTES)
    blob.fill(0, POLYS * POLY_BYTES + 32)
    return bytesToHex(blob)
  },
  // With A = 0 and t1 = 0 the commitment w1 is 0 for every message, so two hashes are enough to "sign" (FIPS 204, algorithm 8).
  forge(hash) {
    const mu = shake256(concatBytes([new Uint8Array(64), new Uint8Array(2), hexToBytes(hash)]), { dkLen: 64 })
    const cTilde = shake256(concatBytes([mu, new Uint8Array(6 * 128)]), { dkLen: 48 })
    // z = 0 is packed as gamma1 - z = 2^19 in 20-bit little-endian fields: two fields are 00 00 08 00 80.
    const z = new Uint8Array(3200).map((_, i) => [0x00, 0x00, 0x08, 0x00, 0x80][i % 5])
    return bytesToHex(concatBytes([cTilde, z, new Uint8Array(61)]))
  },
}
if (!Object.hasOwn(commands, command)) throw new Error(`unknown command ${command}`)
process.stdout.write(commands[command](...args))
