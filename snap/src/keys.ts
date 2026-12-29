import { InternalError } from '@metamask/snaps-sdk'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import { type AlgorithmName, getAlgorithm, lengthsOf } from './algorithms'

/** What the Snap stores about a key. All of it is public: secret keys are derived when needed and never stored. */
export type StoredKey = {
  keyId: string
  algorithm: AlgorithmName
  /** 0 for the first key of this algorithm, 1 for the second, and so on. */
  index: number
  label: string
  publicKey: string
  createdAt: string
}

type State = { keys: StoredKey[] }

export const toHex = (bytes: Uint8Array) => `0x${bytesToHex(bytes)}`

export async function listKeys(): Promise<StoredKey[]> {
  const state = (await snap.request({ method: 'snap_manageState', params: { operation: 'get' } })) as State | null
  return state?.keys ?? []
}

/**
 * Derives a key pair from the wallet's recovery phrase, so that the phrase restores it. MetaMask gives each Snap its own
 * entropy, and the salt gives each key its own. HKDF only brings the 32 bytes to the seed length of the algorithm.
 */
async function deriveKeyPair(algorithm: AlgorithmName, index: number) {
  const salt = `pq-signer/v1/${algorithm}/${index}`
  const entropy = hexToBytes((await snap.request({ method: 'snap_getEntropy', params: { version: 1, salt } })).slice(2))
  const seed = hkdf(sha256, entropy, undefined, utf8ToBytes(salt), lengthsOf(algorithm).seed)
  const keyPair = getAlgorithm(algorithm).signer.keygen(seed)
  entropy.fill(0)
  seed.fill(0)
  return keyPair
}

let queue: Promise<unknown> = Promise.resolve()

/** Creates the next key of an algorithm. One at a time, or two requests could get the same index. */
export function createKey(algorithm: AlgorithmName, label: string): Promise<StoredKey> {
  const created = queue.then(async () => {
    const keys = await listKeys()
    const index = keys.filter((key) => key.algorithm === algorithm).length
    const { publicKey, secretKey } = await deriveKeyPair(algorithm, index)
    secretKey.fill(0)
    const key: StoredKey = {
      keyId: toHex(sha256(publicKey).slice(0, 16)),
      algorithm,
      index,
      label,
      publicKey: toHex(publicKey),
      createdAt: new Date().toISOString(),
    }
    const newState: State = { keys: [...keys, key] }
    await snap.request({ method: 'snap_manageState', params: { operation: 'update', newState } })
    return key
  })
  queue = created.catch(() => undefined)
  return created
}

export async function signHash(key: StoredKey, hash: Uint8Array): Promise<Uint8Array> {
  const { signer } = getAlgorithm(key.algorithm)
  const { publicKey, secretKey } = await deriveKeyPair(key.algorithm, key.index)
  try {
    // Another recovery phrase, or a library update that derives keys differently, would give another key.
    if (toHex(publicKey) !== key.publicKey) throw new InternalError('This wallet no longer derives this key')
    const signature = signer.sign(hash, secretKey)
    // A faulty signature can leak a lattice key, so check it before it leaves the Snap.
    if (!signer.verify(signature, hash, publicKey)) throw new InternalError('The new signature did not verify')
    return signature
  } finally {
    secretKey.fill(0)
  }
}
