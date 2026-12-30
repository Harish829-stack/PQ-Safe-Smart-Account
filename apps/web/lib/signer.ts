import { assertPqSigner, connectPqSigner, PQ_SIGNER_ID, VaultError, type WalletProvider } from '@pq-vault/signing'
import { falcon512padded, falcon1024padded } from '@noble/post-quantum/falcon.js'
import { ml_dsa44, ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js'
import { bytesToHex, type Hash, type Hex, hexToBytes, sha256, slice, stringToBytes } from 'viem'

/** Every algorithm of PQ Signer. A vault takes all of them except Falcon-1024. */
export const SCHEMES = {
  'ML-DSA-44': ml_dsa44,
  'ML-DSA-65': ml_dsa65,
  'SLH-DSA-SHA2-128s': slh_dsa_sha2_128s,
  'Falcon-512': falcon512padded,
  'Falcon-1024': falcon1024padded,
} as const
export type SchemeName = keyof typeof SCHEMES

export interface SignerKey {
  readonly keyId: Hex
  readonly algorithm: SchemeName
  readonly label: string
  readonly publicKey: Hex
}

/** A place where keys live. The secret half never leaves it. */
export interface Signer {
  readonly isInSnap: boolean
  listKeys(): Promise<readonly SignerKey[]>
  createKey(algorithm: SchemeName, label: string): Promise<SignerKey>
  signHash(keyId: Hex, hash: Hash): Promise<Hex>
}

export const hashOf = (message: string): Hash => sha256(stringToBytes(message))

/** Checks a signature in this page, without the Snap. noble throws on some broken signatures, which is a refusal too. */
export function isValid(algorithm: SchemeName, signature: Uint8Array, hash: Hash, publicKey: Hex): boolean {
  try {
    return SCHEMES[algorithm].verify(signature, hexToBytes(hash), hexToBytes(publicKey))
  } catch {
    return false
  }
}

/** PQ Signer in MetaMask Flask. Installs it first if it is missing. */
export async function snapSigner(provider: WalletProvider): Promise<Signer> {
  try {
    await assertPqSigner(provider)
  } catch (error) {
    if (!(error instanceof VaultError && error.code === 'SNAP_MISSING')) throw error
    await connectPqSigner(provider)
  }
  const call = (method: string, params?: object) =>
    provider.request({
      method: 'wallet_invokeSnap',
      params: { snapId: PQ_SIGNER_ID, request: params ? { method, params } : { method } },
    })
  return {
    isInSnap: true,
    listKeys: async () => (await call('pq_listKeys')) as SignerKey[],
    createKey: async (algorithm, label) => (await call('pq_createKey', { algorithm, label })) as SignerKey,
    signHash: async (keyId, hash) => ((await call('pq_signHash', { keyId, hash })) as { signature: Hex }).signature,
  }
}

/** For visitors without Flask. The keys and signatures are real, but nothing is stored, and MetaMask isn't involved. */
export function temporarySigner(): Signer {
  const keys: (SignerKey & { secretKey: Uint8Array })[] = []
  return {
    isInSnap: false,
    listKeys: async () => [...keys],
    createKey: async (algorithm, label) => {
      const { publicKey, secretKey } = SCHEMES[algorithm].keygen()
      const key = {
        keyId: slice(sha256(publicKey), 0, 16),
        algorithm,
        label,
        publicKey: bytesToHex(publicKey),
        secretKey,
      }
      keys.push(key)
      return key
    },
    signHash: async (keyId, hash) => {
      const key = keys.find((candidate) => candidate.keyId === keyId)
      if (!key) throw new Error('this page no longer has the key.')
      return bytesToHex(SCHEMES[key.algorithm].sign(hexToBytes(hash), key.secretKey))
    },
  }
}
