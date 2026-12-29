import {
  type Address,
  bytesToHex,
  type Hash,
  type Hex,
  hexToBytes,
  isAddress,
  isAddressEqual,
  isHex,
  numberToHex,
} from 'viem'
import { ALGORITHMS, type AlgorithmName, isAlgorithmName } from './algorithms.ts'
import { CHAIN_ID, PQ_SIGNER_ID, PQ_SIGNER_VERSION, SNAP_ID, SNAP_VERSION } from './constants.ts'
import { VaultError } from './errors.ts'
import type { PqKey } from './keys.ts'
import { type Operation, operationTypedData } from './operation.ts'
import { parseSnapSignature } from './signature.ts'

/** MetaMask's provider (EIP-1193). */
export interface WalletProvider {
  request(args: { method: string; params?: unknown }): Promise<unknown>
}

/** The Snap methods that we use. It also has one that exports the secret key, which this library must never call. */
type SnapMethod = 'qs_generateKeyPair' | 'qs_listKeys' | 'qs_signHybrid'

export interface SnapKey {
  readonly keyId: string
  readonly publicKey: Hex
  readonly label: string
}

/** MetaMask reports a refusal as code 4001. The Snap throws an error with its own text. */
function isRejection(error: unknown): boolean {
  for (let e = error; e && typeof e === 'object'; e = 'cause' in e ? e.cause : undefined) {
    if ('code' in e && e.code === 4001) return true
    if ('message' in e && /user (rejected|denied)/i.test(String(e.message))) return true
  }
  return false
}

async function request(provider: WalletProvider, method: string, params?: unknown): Promise<unknown> {
  try {
    return await provider.request(params === undefined ? { method } : { method, params })
  } catch (cause) {
    if (isRejection(cause)) throw new VaultError('USER_REJECTED', 'The request was rejected in MetaMask.', cause)
    throw cause
  }
}

const invokeSnap = (provider: WalletProvider, method: SnapMethod, params?: Record<string, string>) =>
  request(provider, 'wallet_invokeSnap', {
    snapId: SNAP_ID,
    request: params ? { method, params } : { method },
  })

/** Refuses to go on when MetaMask is on another chain, or can't sign for the vault's owner. */
export async function assertWallet(provider: WalletProvider, owner: Address): Promise<void> {
  const [chainId, accounts] = await Promise.all([
    request(provider, 'eth_chainId'),
    request(provider, 'eth_accounts') as Promise<unknown[]>,
  ])
  if (Number(chainId) !== CHAIN_ID) throw new VaultError('WRONG_NETWORK', 'MetaMask is not on Sepolia.')
  if (!accounts.some((a) => typeof a === 'string' && isAddress(a) && isAddressEqual(a, owner)))
    throw new VaultError('WRONG_ACCOUNT', `MetaMask is not connected with the owner of the vault, ${owner}.`)
}

/** Asks MetaMask to send an ordinary transaction, such as creating a vault or a deposit. MetaMask sets its gas. */
export async function sendTransaction(
  provider: WalletProvider,
  from: Address,
  { to, data, value }: { to: Address; data?: Hex; value?: bigint },
): Promise<Hash> {
  await assertWallet(provider, from)
  const transaction = { from, to, ...(data && { data }), ...(value !== undefined && { value: numberToHex(value) }) }
  return (await request(provider, 'eth_sendTransaction', [transaction])) as Hash
}

/** Refuses to go on unless exactly the pinned version of the Snap is installed and connected. */
export async function assertSnap(provider: WalletProvider): Promise<void> {
  const snaps = (await request(provider, 'wallet_getSnaps')) as Record<string, { version?: string }> | null
  const version = snaps?.[SNAP_ID]?.version
  if (version !== SNAP_VERSION)
    throw new VaultError('SNAP_MISSING', `QuantumShield Snap ${SNAP_VERSION} is needed. Found: ${version ?? 'none'}.`)
}

/** Asks the user to install and connect the pinned version of the Snap. */
export async function connectSnap(provider: WalletProvider): Promise<void> {
  await request(provider, 'wallet_requestSnaps', { [SNAP_ID]: { version: SNAP_VERSION } })
  await assertSnap(provider)
}

const badKey = () => new VaultError('SNAP_BAD_RESPONSE', 'Unexpected answer from the Snap: not a key.')

export async function listSnapKeys(provider: WalletProvider): Promise<SnapKey[]> {
  const keys = await invokeSnap(provider, 'qs_listKeys')
  if (!Array.isArray(keys)) throw badKey()
  return keys.map(({ keyId, publicKeyFull, label }) => {
    if (typeof keyId !== 'string' || !isHex(publicKeyFull)) throw badKey()
    return { keyId, publicKey: publicKeyFull, label: String(label ?? '') }
  })
}

/** Creates a key inside the Snap. MetaMask's recovery phrase does not restore it. */
export async function createSnapKey(provider: WalletProvider, label: string): Promise<SnapKey> {
  const key = (await invokeSnap(provider, 'qs_generateKeyPair', { label })) as { keyId?: unknown; publicKey?: unknown }
  if (typeof key?.keyId !== 'string' || !isHex(key.publicKey)) throw badKey()
  return { keyId: key.keyId, publicKey: key.publicKey, label }
}

/** The ECDSA signature. MetaMask shows the operation as typed data and signs its EIP-712 digest. */
export async function signWithMetaMask(provider: WalletProvider, owner: Address, operation: Operation): Promise<Hex> {
  const { domain, types, primaryType, message } = operationTypedData(operation)
  const typedData = {
    domain,
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      ...types,
    },
    primaryType,
    message,
  }
  // JSON has no big integers. MetaMask reads decimal strings.
  const json = JSON.stringify(typedData, (_, value) => (typeof value === 'bigint' ? value.toString() : value))
  const signature = await request(provider, 'eth_signTypedData_v4', [owner, json])
  if (!isHex(signature)) throw new VaultError('ECDSA_INVALID', 'MetaMask did not return a signature.')
  return signature
}

/** The part of the hash that the Snap's dialog shows. Show the same text next to it, for the user to compare. */
export const snapHashPrefix = (hash: Hash): string => hash.slice(0, 18)

/** The ML-DSA-65 signature. Finds the Snap key by the vault's public key, so that no other key can be used. */
export async function signWithSnap(
  provider: WalletProvider,
  { hash, ecdsa, publicKey }: { hash: Hash; ecdsa: Hex; publicKey: Hex },
): Promise<Hex> {
  const keys = await listSnapKeys(provider)
  const key = keys.find((k) => k.publicKey.toLowerCase() === publicKey.toLowerCase())
  if (!key) throw new VaultError('SNAP_KEY_MISSING', 'The Snap does not have the ML-DSA key of this vault.')
  const result = await invokeSnap(provider, 'qs_signHybrid', {
    keyId: key.keyId,
    messageHash: hash,
    ecdsaSignature: ecdsa,
  })
  return parseSnapSignature(result, ecdsa)
}

// --- PQ Signer, our own Snap for MetaMask Flask, which version 2 uses ---

type PqSignerMethod = 'pq_listKeys' | 'pq_createKey' | 'pq_signHash'

export interface PqSignerKey extends SnapKey {
  readonly algorithm: AlgorithmName
}

const invokePqSigner = (provider: WalletProvider, method: PqSignerMethod, params?: Record<string, string>) =>
  request(provider, 'wallet_invokeSnap', {
    snapId: PQ_SIGNER_ID,
    request: params ? { method, params } : { method },
  })

/** Refuses to go on unless exactly the expected version of PQ Signer is installed and connected. */
export async function assertPqSigner(provider: WalletProvider): Promise<void> {
  const snaps = (await request(provider, 'wallet_getSnaps')) as Record<string, { version?: string }> | null
  const version = snaps?.[PQ_SIGNER_ID]?.version
  if (version !== PQ_SIGNER_VERSION)
    throw new VaultError('SNAP_MISSING', `PQ Signer ${PQ_SIGNER_VERSION} is needed. Found: ${version ?? 'none'}.`)
}

/**
 * Asks the user to install and connect PQ Signer. Flask installs a local Snap anew on each request, and refusing that
 * removes the Snap with its list of keys. So this asks only when the right version isn't there.
 */
export async function connectPqSigner(provider: WalletProvider): Promise<void> {
  if (
    await assertPqSigner(provider).then(
      () => true,
      () => false,
    )
  )
    return
  await request(provider, 'wallet_requestSnaps', { [PQ_SIGNER_ID]: {} })
  await assertPqSigner(provider)
}

function readPqSignerKey(key: unknown): PqSignerKey {
  const { keyId, publicKey, algorithm, label } = (key ?? {}) as Record<string, unknown>
  if (typeof keyId !== 'string' || !isHex(publicKey) || typeof algorithm !== 'string') throw badKey()
  return { keyId, publicKey, algorithm: algorithm as AlgorithmName, label: String(label ?? '') }
}

/** The keys that a vault can use. The Snap also has Falcon-1024 keys, which no vault accepts. */
export async function listPqSignerKeys(provider: WalletProvider): Promise<PqSignerKey[]> {
  const keys = await invokePqSigner(provider, 'pq_listKeys')
  if (!Array.isArray(keys)) throw badKey()
  return keys.map(readPqSignerKey).filter(({ algorithm }) => isAlgorithmName(algorithm))
}

/** Creates a key inside the Snap. The recovery phrase restores it, if the keys are created again in the same order. */
export async function createPqSignerKey(
  provider: WalletProvider,
  algorithm: AlgorithmName,
  label: string,
): Promise<PqSignerKey> {
  const key = readPqSignerKey(await invokePqSigner(provider, 'pq_createKey', { algorithm, label }))
  if (key.algorithm !== algorithm) throw badKey()
  return key
}

/** The post-quantum signature, in the form that the on-chain verifier reads. Finds the Snap's key by its public half. */
export async function signWithPqSigner(
  provider: WalletProvider,
  { hash, key }: { hash: Hash; key: PqKey },
): Promise<Hex> {
  const keys = await listPqSignerKeys(provider)
  const own = keys.find((k) => k.algorithm === key.algorithm && k.publicKey.toLowerCase() === key.raw)
  if (!own) throw new VaultError('SNAP_KEY_MISSING', `PQ Signer does not have this ${key.algorithm} key.`)
  const answer = (await invokePqSigner(provider, 'pq_signHash', { keyId: own.keyId, hash })) as { signature?: unknown }
  if (!isHex(answer?.signature))
    throw new VaultError('SNAP_BAD_RESPONSE', 'Unexpected answer from the Snap: no signature.')
  try {
    return bytesToHex(ALGORITHMS[key.algorithm].toVerifierSignature(hexToBytes(answer.signature)))
  } catch (cause) {
    throw new VaultError('SNAP_BAD_RESPONSE', 'Unexpected answer from the Snap: a malformed signature.', cause)
  }
}
