// Writes test-vectors/operations.json, which the library's tests and the contracts' tests both read.
// Run it again only when the contracts or the format change: pnpm --filter @pq-vault/signing vectors
//
// The keys are public TEST values from test/test-keys.ts. Never use them for anything else.
// One signature comes from the real Snap bundle, whose signatures are randomized, so that one changes with every run.
import { writeFileSync } from 'node:fs'
import {
  bytesToHex,
  concatHex,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  getContractAddress,
  type Hex,
  hexToBigInt,
  keccak256,
  maxUint128,
  parseSignature,
  serializeCompactSignature,
  signatureToCompactSignature,
  size,
  slice,
  toHex,
} from 'viem'
import { ENTRY_POINT, readArtifact, readJson, VERIFIER } from '../../../contracts/test/integration/local-network.ts'
import { loadSnapWithMockServices } from '../../../contracts/test/integration/snap-harness.ts'
import {
  type Call,
  CHAIN_ID,
  encodeCalls,
  encodeSignature,
  expandKey,
  hashOperation,
  type Operation,
  parseSnapSignature,
  type VaultErrorCode,
} from '../src/index.ts'
import { flipBit, owner, ownerPq, signMldsa, stranger, strangerPq } from '../test/test-keys.ts'

const key = expandKey(bytesToHex(ownerPq.publicKey))

// The address that the contracts' tests give to the factory. The vault's address follows from it, by CREATE2.
const factory = getAddress('0x00000000000000000000000000000000000fac70')
const vault = getContractAddress({
  opcode: 'CREATE2',
  from: factory,
  salt: keccak256(key.raw),
  bytecode: concatHex([
    readArtifact('PQVault').bytecode.object,
    encodeAbiParameters(
      [{ type: 'address' }, { type: 'address' }, { type: 'bytes32' }, { type: 'address' }],
      [ENTRY_POINT, owner.address, key.id, VERIFIER],
    ),
  ]),
})

// --- Valid operations ---

const RECIPIENT = '0x1111111111111111111111111111111111111111'
const TOKEN = '0x2222222222222222222222222222222222222222'
const operation = (calls: readonly [Call, ...Call[]], fields: Partial<Operation> = {}): Operation => ({
  sender: vault,
  nonce: 0n,
  callData: encodeCalls(calls),
  callGasLimit: 300_000n,
  verificationGasLimit: 1_700_000n,
  preVerificationGas: 800_000n,
  maxFeePerGas: 2_000_000_000n,
  maxPriorityFeePerGas: 1_000_000_000n,
  ...fields,
})
const transfer: [Call] = [{ to: RECIPIENT, value: 10n ** 15n }]
const tokenTransfer: Call = {
  to: TOKEN,
  data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [RECIPIENT, 5n * 10n ** 18n] }),
}
const cases: [string, readonly [Call, ...Call[]], Partial<Operation>?][] = [
  ['ETH transfer, signed by the Snap', transfer],
  ['ETH transfer', transfer, { nonce: 1n }],
  ['token transfer', [tokenTransfer], { nonce: 2n }],
  ['batch', [...transfer, tokenTransfer], { nonce: 3n }],
  ['nonce with a key', transfer, { nonce: (123456789n << 64n) | 7n }],
  [
    'largest gas values',
    transfer,
    {
      nonce: 2n ** 256n - 1n,
      callGasLimit: maxUint128,
      verificationGasLimit: maxUint128,
      preVerificationGas: 2n ** 256n - 1n,
      maxFeePerGas: maxUint128,
      maxPriorityFeePerGas: maxUint128,
    },
  ],
  [
    'gas values of zero',
    transfer,
    { callGasLimit: 0n, verificationGasLimit: 0n, preVerificationGas: 0n, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n },
  ],
]

const snap = loadSnapWithMockServices()
const { keyId } = (await snap('qs_importKeyPair', {
  publicKey: key.raw,
  secretKey: bytesToHex(ownerPq.secretKey),
  label: 'test vectors',
})) as { keyId: string }

const valid = []
for (const [name, calls, fields] of cases) {
  const op = operation(calls, fields)
  const hash = hashOperation(op)
  const ecdsa = await owner.sign({ hash })
  const mldsa = name.includes('Snap')
    ? parseSnapSignature(await snap('qs_signHybrid', { keyId, messageHash: hash, ecdsaSignature: ecdsa }), ecdsa)
    : signMldsa(hash, ownerPq)
  valid.push({
    name,
    calls: calls.map(({ to, value = 0n, data = '0x' }) => ({ to, value: `${value}`, data })),
    operation: Object.fromEntries(Object.entries(op).map(([k, v]) => [k, typeof v === 'bigint' ? `${v}` : v])),
    hash,
    ecdsa,
    mldsa,
    signatureHash: keccak256(encodeSignature({ ecdsa, mldsa, expandedKey: key.expanded })),
  })
}

// --- Signatures that must be refused for the second operation ---

const base = valid[1]
const other = valid[2]
if (!base || !other) throw new Error('missing base operation')
const { hash, ecdsa, mldsa } = base
const ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const highS = concatHex([
  slice(ecdsa, 0, 32),
  toHex(ORDER - hexToBigInt(slice(ecdsa, 32, 64)), { size: 32 }),
  slice(ecdsa, 64) === '0x1b' ? '0x1c' : '0x1b',
])
const zeroOrOneV = concatHex([slice(ecdsa, 0, 64), slice(ecdsa, 64) === '0x1b' ? '0x00' : '0x01'])
const invalid: { name: string; code: VaultErrorCode; ecdsa: Hex; mldsa: Hex; expandedKey?: Hex }[] = [
  { name: 'ECDSA by a stranger', code: 'ECDSA_INVALID', ecdsa: await stranger.sign({ hash }), mldsa },
  { name: 'ECDSA with one bit changed', code: 'ECDSA_INVALID', ecdsa: flipBit(ecdsa, 10), mldsa },
  { name: 'ECDSA with a high s', code: 'ECDSA_INVALID', ecdsa: highS, mldsa },
  { name: 'ECDSA with v of 0 or 1', code: 'ECDSA_INVALID', ecdsa: zeroOrOneV, mldsa },
  {
    name: 'ECDSA in the 64-byte form',
    code: 'ECDSA_INVALID',
    ecdsa: serializeCompactSignature(signatureToCompactSignature(parseSignature(ecdsa))),
    mldsa,
  },
  { name: 'ECDSA for another operation', code: 'ECDSA_INVALID', ecdsa: other.ecdsa, mldsa },
  { name: 'ECDSA missing', code: 'ECDSA_INVALID', ecdsa: '0x', mldsa },
  { name: 'ML-DSA by a stranger', code: 'MLDSA_INVALID', ecdsa, mldsa: signMldsa(hash, strangerPq) },
  { name: 'ML-DSA with one bit changed', code: 'MLDSA_INVALID', ecdsa, mldsa: flipBit(mldsa, 1000) },
  { name: 'ML-DSA one byte short', code: 'MLDSA_INVALID', ecdsa, mldsa: slice(mldsa, 0, size(mldsa) - 1) },
  { name: 'ML-DSA for another operation', code: 'MLDSA_INVALID', ecdsa, mldsa: other.mldsa },
  { name: 'ML-DSA missing', code: 'MLDSA_INVALID', ecdsa, mldsa: '0x' },
  {
    name: "a stranger's own ML-DSA key and signature",
    code: 'KEY_MISMATCH',
    ecdsa,
    mldsa: signMldsa(hash, strangerPq),
    expandedKey: expandKey(bytesToHex(strangerPq.publicKey)).expanded,
  },
]

const vectors = {
  about: 'Made by packages/signing/scripts/make-vectors.ts. Public TEST keys only.',
  chainId: CHAIN_ID,
  entryPoint: ENTRY_POINT,
  keccakHelper: readJson('deployments/sepolia.json').keccakHelper.address,
  verifier: VERIFIER,
  factory,
  vault,
  owner: owner.address,
  key,
  valid,
  /** Every one of these replaces the signatures of `valid[1]`. */
  invalid,
}
writeFileSync(
  new URL('../../../test-vectors/operations.json', import.meta.url),
  `${JSON.stringify(vectors, null, 2)}\n`,
)
console.log(`${valid.length} valid and ${invalid.length} invalid vectors for vault ${vault}`)
