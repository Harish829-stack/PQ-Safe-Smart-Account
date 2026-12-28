// Shared by the Node scripts and the plain test page. No cryptography is implemented here.
import {
  concatHex, decodeErrorResult, encodeAbiParameters, encodeFunctionData, hashTypedData, isHex, keccak256, parseAbi, size, slice,
} from 'viem'
import {
  entryPoint09Abi, entryPoint09Address, getUserOperationTypedData, toPackedUserOperation,
} from 'viem/account-abstraction'
import { hexToBytes } from 'viem'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { publicKeyToBlob65 } from '../vendor/ETHDILITHIUM/js/mldsa65.js'

export const CHAIN_ID = 11155111
export const ENTRY_POINT = entryPoint09Address
export const SNAP_ID = 'npm:@quantumshield-js/snap'
export const SNAP_VERSION = '0.1.5'
export const RAW_KEY_BYTES = 1952
export const EXPANDED_KEY_BYTES = 38112
export const MLDSA_SIG_BYTES = 3309
export { entryPoint09Abi }

export const factoryAbi = parseAbi([
  'function createVault(address owner, bytes32 pqKeyId, bytes mldsaPublicKey) returns (address vault)',
  'function predictVault(address owner, bytes32 pqKeyId, bytes mldsaPublicKey) view returns (address)',
  'function pqVerifier() view returns (address)',
  'function entryPoint() view returns (address)',
  'event VaultCreated(address indexed vault, address indexed ecdsaOwner, bytes32 indexed pqKeyId, bytes mldsaPublicKey)',
])
export const vaultAbi = parseAbi([
  'function execute(address target, uint256 value, bytes data)',
  'function ecdsaOwner() view returns (address)',
  'function pqKeyId() view returns (bytes32)',
  'function pqVerifier() view returns (address)',
  'event HybridSignatureVerified(bytes32 indexed userOpHash, bytes32 indexed pqKeyId, address indexed ecdsaSigner, address pqVerifier, bytes32 ecdsaSignatureHash, bytes32 mldsaSignatureHash)',
])
export const verifierAbi = parseAbi([
  'function verify(bytes pk, bytes32 m, bytes signature) view returns (bytes4)',
  'function setKey(bytes pubkey) pure returns (bytes)',
])

/** Expand the Snap's raw FIPS 204 key with ZKNox's tool, and derive the vault's commitment. */
export function expandKey(rawKey) {
  if (!isHex(rawKey) || size(rawKey) !== RAW_KEY_BYTES) throw new Error(`Raw ML-DSA-65 key must be ${RAW_KEY_BYTES} bytes`)
  const expandedKey = publicKeyToBlob65(hexToBytes(rawKey))
  if (size(expandedKey) !== EXPANDED_KEY_BYTES) throw new Error('Unexpected expanded key size')
  return { expandedKey, pqKeyId: keccak256(expandedKey) }
}

export const encodeSignature = (ecdsa, mldsa, expandedKey) =>
  encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }, { type: 'bytes' }], [ecdsa, mldsa, expandedKey])

/** A genuine ML-DSA-65 signature from a throwaway key, for gas estimation only. It can never authorize anything. */
export function estimationSignature(expandedKey) {
  const { secretKey } = ml_dsa65.keygen()
  const mldsa = `0x${Array.from(ml_dsa65.sign(new Uint8Array(32), secretKey), (b) => b.toString(16).padStart(2, '0')).join('')}`
  // Well-formed, low-s ECDSA bytes that recover to an unrelated address.
  const ecdsa = concatHex([`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`, '0x1b'])
  return encodeSignature(ecdsa, mldsa, expandedKey)
}

export const executeCall = (to, value) =>
  encodeFunctionData({ abi: vaultAbi, functionName: 'execute', args: [to, value, '0x'] })

export const typedData = (op) =>
  getUserOperationTypedData({ chainId: CHAIN_ID, entryPointAddress: ENTRY_POINT, userOperation: op })
export const localHash = (op) => hashTypedData(typedData(op))

/** Local hash, checked against the EntryPoint. Throws if they differ. */
export async function checkedHash(publicClient, op) {
  const local = localHash(op)
  const onchain = await publicClient.readContract({
    address: ENTRY_POINT, abi: entryPoint09Abi, functionName: 'getUserOpHash',
    args: [toPackedUserOperation({ ...op, signature: '0x' })],
  })
  if (local !== onchain) throw new Error(`userOpHash mismatch: local ${local}, EntryPoint ${onchain}`)
  return local
}

/** Split and check the Snap's 0x01 || ecdsa(65) || mldsa(3309) result. */
export function parseHybrid(result, expectedEcdsa) {
  const { signature, version } = result
  if (version !== 1 || size(signature) !== 1 + 65 + MLDSA_SIG_BYTES || slice(signature, 0, 1) !== '0x01')
    throw new Error('Unexpected hybrid signature format from the Snap')
  if (slice(signature, 1, 66).toLowerCase() !== expectedEcdsa.toLowerCase())
    throw new Error('The Snap returned different ECDSA bytes')
  return slice(signature, 66)
}

/** Independent check with noble, which shares no code with the contracts. */
export const verifyLocally = (mldsa, hash, rawKey) =>
  ml_dsa65.verify(hexToBytes(mldsa), hexToBytes(hash), hexToBytes(rawKey))

/** Name the EntryPoint error behind a failed call, or show the raw data. */
export function explainRevert(e) {
  const data = e.walk?.((x) => typeof x.data === 'string' && x.data.startsWith('0x'))?.data
  if (!data) return e.shortMessage || e.message
  try {
    const { errorName, args } = decodeErrorResult({ abi: entryPoint09Abi, data })
    return `EntryPoint error: ${errorName}(${(args ?? []).map(String).join(', ')})`
  } catch { return `Unknown revert data: ${data.slice(0, 74)}` }
}

/** Hex-encode an operation for bundler JSON-RPC. */
export const rpcOp = (op) => {
  const out = { sender: op.sender, callData: op.callData, signature: op.signature }
  for (const k of ['nonce', 'callGasLimit', 'verificationGasLimit', 'preVerificationGas', 'maxFeePerGas', 'maxPriorityFeePerGas'])
    out[k] = `0x${BigInt(op[k]).toString(16)}`
  return out
}
export { toPackedUserOperation }
