// TEST ONLY. Makes real keys and signatures of the four algorithms of version 2 for the Foundry tests (called through
// vm.ffi). The seeds are public test values. Never use these keys for anything of value.
//
//   node pq.mjs key  <algorithm> <seed32>          -> abi.encode(bytes publicKey, bytes verifierKey)
//   node pq.mjs sign <algorithm> <seed32> <hash32> -> the signature in the verifier's form
//
// <algorithm> is the number of the Algorithm enum in contracts/src/v2/Algorithms.sol.

import { shake256 } from '@noble/hashes/sha3.js'
import { falcon512padded } from '@noble/post-quantum/falcon.js'
import { ml_dsa44, ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js'
import { bytesToHex, encodeAbiParameters, hexToBytes } from 'viem'
import { publicKeyToBlob44 } from '../../../vendor/ETHDILITHIUM/js/mldsa44.js'
import { publicKeyToBlob65 } from '../../../vendor/ETHDILITHIUM/js/mldsa65.js'
import { expandSignature } from '../../../vendor/solidity-pqc/js/falcon512.mjs'
import { falcon512VerifierKey } from './falcon512-key.mjs'

const same = (bytes) => bytes
const algorithms = [
  { signer: ml_dsa44, verifierKey: publicKeyToBlob44, verifierSignature: same },
  { signer: ml_dsa65, verifierKey: publicKeyToBlob65, verifierSignature: same },
  { signer: slh_dsa_sha2_128s, verifierKey: bytesToHex, verifierSignature: same },
  {
    signer: falcon512padded,
    verifierKey: (key) => bytesToHex(falcon512VerifierKey(key)),
    verifierSignature: expandSignature,
  },
]

const [command, number, seed, hash] = process.argv.slice(2)
const { signer, verifierKey, verifierSignature } = algorithms[Number(number)]
const { publicKey, secretKey } = signer.keygen(shake256(hexToBytes(seed), { dkLen: signer.lengths.seed }))
process.stdout.write(
  command === 'key'
    ? encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }], [bytesToHex(publicKey), verifierKey(publicKey)])
    : bytesToHex(verifierSignature(signer.sign(hexToBytes(hash), secretKey))),
)
