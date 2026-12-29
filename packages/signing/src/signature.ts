import {
  type Address,
  decodeAbiParameters,
  encodeAbiParameters,
  type Hash,
  type Hex,
  hexToBigInt,
  hexToBytes,
  hexToNumber,
  isAddressEqual,
  isHex,
  keccak256,
  type PublicClient,
  recoverAddress,
  size,
  slice,
  toFunctionSelector,
} from 'viem'
import { verifierAbi } from './abi.ts'
import { ALGORITHMS, type AlgorithmName } from './algorithms.ts'
import { ECDSA_SIGNATURE_BYTES, MLDSA65_SIGNATURE_BYTES } from './constants.ts'
import { VaultError } from './errors.ts'
import { expandKey, type PqKey } from './keys.ts'

const SIGNATURE_PARAMETERS = [{ type: 'bytes' }, { type: 'bytes' }, { type: 'bytes' }] as const
const HYBRID_VERSION = '0x01'
/** Half the order of secp256k1. OpenZeppelin refuses a larger `s`. */
const MAX_S = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n
/** The on-chain verifier's answer to a valid signature. */
export const VERIFIER_ACCEPTS = toFunctionSelector(verifierAbi[0])

export interface SignatureParts {
  readonly ecdsa: Hex
  /** The post-quantum signature, of whichever algorithm the vault uses, as the on-chain verifier reads it. */
  readonly mldsa: Hex
  readonly expandedKey: Hex
}

/** `userOp.signature`, as the vault reads it. */
export const encodeSignature = ({ ecdsa, mldsa, expandedKey }: SignatureParts): Hex =>
  encodeAbiParameters(SIGNATURE_PARAMETERS, [ecdsa, mldsa, expandedKey])

export function decodeSignature(signature: Hex): SignatureParts {
  try {
    const [ecdsa, mldsa, expandedKey] = decodeAbiParameters(SIGNATURE_PARAMETERS, signature)
    return { ecdsa, mldsa, expandedKey }
  } catch (cause) {
    throw new VaultError('SIGNATURE_MALFORMED', 'The signature is not three ABI-encoded byte strings.', cause)
  }
}

/**
 * Takes the ML-DSA signature out of the Snap's `0x01 || ecdsa || mldsa`, after checking its version, its length and
 * that the Snap left the ECDSA signature alone.
 */
export function parseSnapSignature(result: unknown, sentEcdsa: Hex): Hex {
  const { signature, version } = (result ?? {}) as { signature?: unknown; version?: unknown }
  const bad = (reason: string) => new VaultError('SNAP_BAD_RESPONSE', `Unexpected answer from the Snap: ${reason}.`)
  if (!isHex(signature)) throw bad('no signature')
  if (version !== 1 || slice(signature, 0, 1) !== HYBRID_VERSION) throw bad('unknown format version')
  if (size(signature) !== 1 + ECDSA_SIGNATURE_BYTES + MLDSA65_SIGNATURE_BYTES) throw bad('wrong length')
  const mldsaStart = 1 + ECDSA_SIGNATURE_BYTES
  if (slice(signature, 1, mldsaStart).toLowerCase() !== sentEcdsa.toLowerCase()) throw bad('other ECDSA bytes')
  return slice(signature, mldsaStart)
}

/** The signer, by the same rules as the vault: 65 bytes, a low `s` and `v` of 27 or 28. Undefined if it breaks one. */
export async function recoverSigner(hash: Hash, signature: Hex): Promise<Address | undefined> {
  if (size(signature) !== ECDSA_SIGNATURE_BYTES) return undefined
  const v = hexToNumber(slice(signature, 64))
  if ((v !== 27 && v !== 28) || hexToBigInt(slice(signature, 32, 64)) > MAX_S) return undefined
  try {
    return await recoverAddress({ hash, signature })
  } catch {
    return undefined // not a point on the curve
  }
}

export async function verifyEcdsa(hash: Hash, signature: Hex, owner: Address): Promise<boolean> {
  const signer = await recoverSigner(hash, signature)
  return signer !== undefined && isAddressEqual(signer, owner)
}

/** Checks a signature in the on-chain form with `@noble/post-quantum`, which shares no code with the contracts. */
export function verifyPq(algorithm: AlgorithmName, hash: Hash, signature: Hex, rawPublicKey: Hex): boolean {
  const { signatureBytes, fromVerifierSignature, signer } = ALGORITHMS[algorithm]
  if (size(signature) !== signatureBytes) return false
  const standard = fromVerifierSignature(hexToBytes(signature))
  return standard !== undefined && signer.verify(standard, hexToBytes(hash), hexToBytes(rawPublicKey))
}

export const verifyMldsa = (hash: Hash, signature: Hex, rawPublicKey: Hex): boolean =>
  verifyPq('ML-DSA-65', hash, signature, rawPublicKey)

/** Asks the on-chain verifier, with an `eth_call`. Only {@link VERIFIER_ACCEPTS} means that the signature is valid. */
export const askVerifier = (
  client: PublicClient,
  verifier: Address,
  { hash, mldsa, expandedKey }: { hash: Hash; mldsa: Hex; expandedKey: Hex },
): Promise<Hex> =>
  client.readContract({
    address: verifier,
    abi: verifierAbi,
    functionName: 'verify',
    args: [expandedKey, hash, mldsa],
  })

export interface SignatureChecks {
  /** The key in the signature is the one that the vault committed to. */
  readonly key: boolean
  readonly ecdsa: boolean
  readonly mldsa: boolean
}

/** Who has to have signed. Without an algorithm it is ML-DSA-65, as in version 1. */
export interface Signers {
  readonly owner: Address
  readonly publicKey: Hex
  readonly algorithm?: AlgorithmName
}

/** Makes the vault's three checks here, each on its own, so that a caller can show which one failed. */
export async function checkSignature(
  hash: Hash,
  signature: Hex,
  { owner, publicKey, algorithm = 'ML-DSA-65' }: Signers,
): Promise<SignatureChecks> {
  const { ecdsa, mldsa, expandedKey } = decodeSignature(signature)
  const { raw, id }: PqKey = expandKey(publicKey, algorithm)
  return {
    key: keccak256(expandedKey) === id,
    ecdsa: await verifyEcdsa(hash, ecdsa, owner),
    mldsa: verifyPq(algorithm, hash, mldsa, raw),
  }
}

/** Throws unless the vault would accept this signature. */
export async function assertSignature(hash: Hash, signature: Hex, signers: Signers): Promise<void> {
  const checks = await checkSignature(hash, signature, signers)
  if (!checks.key)
    throw new VaultError('KEY_MISMATCH', 'The post-quantum key in the signature is not the key of this vault.')
  if (!checks.ecdsa) throw new VaultError('ECDSA_INVALID', 'The ECDSA signature is not a valid signature by the owner.')
  if (!checks.mldsa)
    throw new VaultError(
      'MLDSA_INVALID',
      `The ${signers.algorithm ?? 'ML-DSA-65'} signature is not valid for this operation.`,
    )
}
