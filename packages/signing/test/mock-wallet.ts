// TEST ONLY. A MOCK of MetaMask: it signs with a local test key and approves by itself. The Snap behind it is the real
// published bundle, so the ML-DSA-65 signatures are genuine.
import { hashTypedData } from 'viem'
import type { PrivateKeyAccount } from 'viem/accounts'
import { loadSnapWithMockServices, type SnapCall } from '../../../contracts/test/integration/snap-harness.ts'
import { CHAIN_ID, SNAP_ID, SNAP_VERSION } from '../src/constants.ts'
import type { WalletProvider } from '../src/wallet.ts'

type Params = readonly [string, string] & { snapId: string; request: { method: string; params?: unknown } }

export class MockMetaMask implements WalletProvider {
  chainId = CHAIN_ID
  snapVersion: string | undefined = SNAP_VERSION
  /** Methods, including the Snap's own, that the user refuses. */
  readonly refuse = new Set<string>()
  /** Every method that was called, in order. */
  readonly calls: string[] = []
  /** The content of every dialog that the Snap showed, as JSON. */
  readonly dialogs: string[] = []
  account: PrivateKeyAccount
  snap: SnapCall

  constructor(account: PrivateKeyAccount) {
    this.account = account
    this.snap = loadSnapWithMockServices({
      approve: (dialog) => {
        this.dialogs.push(dialog)
        return !this.refuse.has(this.calls.at(-1) ?? '')
      },
    })
  }

  async request({ method, params }: { method: string; params?: unknown }): Promise<unknown> {
    this.calls.push(method)
    if (this.refuse.has(method)) throw Object.assign(new Error('User denied the request.'), { code: 4001 })
    const args = params as Params
    switch (method) {
      case 'eth_chainId':
        return `0x${this.chainId.toString(16)}`
      case 'eth_accounts':
        return [this.account.address.toLowerCase()]
      case 'wallet_getSnaps':
        return this.snapVersion ? { [SNAP_ID]: { id: SNAP_ID, version: this.snapVersion } } : {}
      case 'wallet_requestSnaps':
        return this.snapVersion ? { [SNAP_ID]: { version: this.snapVersion } } : {}
      case 'eth_signTypedData_v4': {
        const typedData = JSON.parse(args[1])
        return this.account.sign({ hash: hashTypedData(typedData) })
      }
      case 'wallet_invokeSnap': {
        if (args.snapId !== SNAP_ID) throw new Error(`unknown Snap ${args.snapId}`)
        this.calls.push(args.request.method)
        return this.snap(args.request.method, args.request.params)
      }
      default:
        throw new Error(`unexpected request: ${method}`)
    }
  }
}
