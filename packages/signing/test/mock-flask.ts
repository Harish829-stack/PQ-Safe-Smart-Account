// TEST ONLY. A MOCK of MetaMask Flask with PQ Signer. It approves by itself and keeps its keys in memory. The keys and
// signatures are genuine: they come from @noble/post-quantum, as in the real Snap. snap/test covers the Snap itself.
import { bytesToHex, type Hex, hashTypedData, hexToBytes, sha256, slice } from 'viem'
import type { PrivateKeyAccount } from 'viem/accounts'
import { ALGORITHMS, type AlgorithmName } from '../src/algorithms.ts'
import { CHAIN_ID, PQ_SIGNER_ID, PQ_SIGNER_VERSION } from '../src/constants.ts'
import type { PqSignerKey, WalletProvider } from '../src/wallet.ts'

type StoredKey = PqSignerKey & { secretKey: Uint8Array }

export class MockFlask implements WalletProvider {
  chainId = CHAIN_ID
  snapVersion: string | undefined = PQ_SIGNER_VERSION
  /** Methods, including the Snap's own, that the user refuses. */
  readonly refuse = new Set<string>()
  /** Every method that was called, in order. */
  readonly calls: string[] = []
  readonly keys: StoredKey[] = []
  readonly account: PrivateKeyAccount

  constructor(account: PrivateKeyAccount) {
    this.account = account
  }

  async request({ method, params }: { method: string; params?: unknown }): Promise<unknown> {
    this.note(method)
    switch (method) {
      case 'eth_chainId':
        return `0x${this.chainId.toString(16)}`
      case 'eth_accounts':
        return [this.account.address.toLowerCase()]
      case 'wallet_getSnaps':
      case 'wallet_requestSnaps':
        return this.snapVersion ? { [PQ_SIGNER_ID]: { version: this.snapVersion } } : {}
      case 'eth_signTypedData_v4':
        return this.account.sign({ hash: hashTypedData(JSON.parse((params as [string, string])[1])) })
      case 'wallet_invokeSnap': {
        const { snapId, request } = params as { snapId: string; request: { method: string; params?: unknown } }
        if (snapId !== PQ_SIGNER_ID) throw new Error(`unknown Snap ${snapId}`)
        this.note(request.method)
        return this.snap(request.method, request.params as Record<string, string>)
      }
      default:
        throw new Error(`unexpected request: ${method}`)
    }
  }

  private note(method: string) {
    this.calls.push(method)
    if (this.refuse.has(method)) throw Object.assign(new Error('User denied the request.'), { code: 4001 })
  }

  private snap(method: string, params: Record<string, string>): unknown {
    const show = ({ secretKey: _, ...key }: StoredKey) => key
    if (method === 'pq_listKeys') return this.keys.map(show)
    if (method === 'pq_createKey') {
      const algorithm = params.algorithm as AlgorithmName
      const { publicKey, secretKey } = ALGORITHMS[algorithm].signer.keygen()
      const key = {
        keyId: slice(sha256(publicKey), 0, 16),
        algorithm,
        label: params.label ?? '',
        publicKey: bytesToHex(publicKey),
        secretKey,
      }
      this.keys.push(key)
      return show(key)
    }
    if (method === 'pq_signHash') {
      const key = this.keys.find(({ keyId }) => keyId === params.keyId)
      if (!key) throw new Error('unknown key')
      const signature = ALGORITHMS[key.algorithm].signer.sign(hexToBytes(params.hash as Hex), key.secretKey)
      return { keyId: key.keyId, algorithm: key.algorithm, hash: params.hash, signature: bytesToHex(signature) }
    }
    throw new Error(`unknown Snap method ${method}`)
  }
}
