// TEST ONLY. A MOCK of MetaMask in the browser. The page talks to it like to the real one (EIP-1193 and EIP-6963), and
// it answers from this Node process with a local test key. The Snap behind it is the real published bundle, so the
// ML-DSA-65 signatures are genuine. It approves everything unless a test says otherwise.

import type { Page } from '@playwright/test'
import { listSnapKeys, PQ_SIGNER_VERSION } from '@pq-vault/signing'
import { type Address, createWalletClient, type Hex, hexToBigInt, http } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { MockFlask } from '../../../packages/signing/test/mock-flask.ts'
import { MockMetaMask } from '../../../packages/signing/test/mock-wallet.ts'

interface Transaction {
  to: Address
  data?: Hex
  value?: Hex
}

export class MockBrowserWallet extends MockMetaMask {
  readonly rpcUrl: string
  /** How the wallet announces itself. */
  protected readonly rdns: string = 'io.metamask'
  isConnected = false
  /** The accounts that the page may use once it is connected. The first one is selected. */
  allowed = () => [this.account]
  /** What wallet_requestSnaps installs. */
  snapToInstall: string | undefined = this.snapVersion
  private page: Page | undefined

  constructor(rpcUrl: string) {
    super(privateKeyToAccount(generatePrivateKey()))
    this.rpcUrl = rpcUrl
  }

  override async request(request: { method: string; params?: unknown }): Promise<unknown> {
    const { method, params } = request
    const own: Record<string, () => unknown> = {
      eth_accounts: () => (this.isConnected ? this.allowed().map(({ address }) => address.toLowerCase()) : []),
      wallet_requestPermissions: async () => {
        const wasConnected = this.isConnected
        this.isConnected = true
        const value = this.allowed().map(({ address }) => address)
        if (wasConnected) await this.emit('accountsChanged', value)
        return [{ caveats: [{ type: 'restrictReturnedAccounts', value }] }]
      },
      wallet_revokePermissions: () => {
        this.isConnected = false
        return null
      },
      wallet_switchEthereumChain: async () => {
        await this.changeNetwork(Number((params as [{ chainId: Hex }])[0].chainId))
        return null
      },
      wallet_requestSnaps: () => {
        this.snapVersion = this.snapToInstall
        return {}
      },
      eth_sendTransaction: () => {
        const [{ to, data, value }] = params as [Transaction]
        const wallet = createWalletClient({ account: this.account, chain: sepolia, transport: http(this.rpcUrl) })
        return wallet.sendTransaction({ to, ...(data && { data }), ...(value && { value: hexToBigInt(value) }) })
      },
    }
    const answer = own[method]
    if (!answer) return super.request(request)
    this.calls.push(method)
    if (this.refuse.has(method)) throw { code: 4001, message: 'User rejected the request.' }
    return answer()
  }

  anotherAccount = () => privateKeyToAccount(generatePrivateKey())
  snapKeys = () => listSnapKeys(this)
  /** As if the user had removed the Snap and installed it again. */
  forgetSnapKeys() {
    this.snap = new MockMetaMask(this.account).snap
  }

  /** As if the user picked another network in MetaMask. */
  async changeNetwork(chainId: number) {
    this.chainId = chainId
    await this.emit('chainChanged', `0x${chainId.toString(16)}`)
  }

  private emit(event: string, value: unknown) {
    return this.page?.evaluate(
      ([name, data]) => window.dispatchEvent(new CustomEvent(`mock-wallet:${name}`, { detail: data })),
      [event, value] as const,
    )
  }

  /** Puts the wallet into the page, before the app's own scripts run. */
  async install(page: Page) {
    this.page = page
    await page.exposeFunction('mockWalletRequest', async (request: { method: string; params?: unknown }) => {
      try {
        return { result: await this.request(request) }
      } catch (error) {
        const { code, message } = error as { code?: number; message: string }
        return { error: { code: code ?? -32603, message } }
      }
    })
    await page.addInitScript((rdns) => {
      type Listener = (value: unknown) => void
      const listeners = new Map<Listener, EventListener>()
      const provider = {
        async request(request: unknown) {
          const { mockWalletRequest } = window as unknown as {
            mockWalletRequest: (request: unknown) => Promise<{ result?: unknown; error?: unknown }>
          }
          const { result, error } = await mockWalletRequest(request)
          if (error) throw error
          return result
        },
        on(event: string, listener: Listener) {
          const wrapped = (e: Event) => listener((e as CustomEvent).detail)
          listeners.set(listener, wrapped)
          window.addEventListener(`mock-wallet:${event}`, wrapped)
        },
        removeListener(event: string, listener: Listener) {
          const wrapped = listeners.get(listener)
          if (wrapped) window.removeEventListener(`mock-wallet:${event}`, wrapped)
        },
      }
      const info = { uuid: 'mock-wallet', name: 'Mock MetaMask', icon: 'data:,', rdns }
      const announce = () =>
        window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }))
      window.addEventListener('eip6963:requestProvider', announce)
      announce()
    }, this.rdns)
  }
}

/** A MOCK of MetaMask Flask without PQ Signer, until the page installs it. */
export class MockBrowserFlask extends MockBrowserWallet {
  protected override readonly rdns = 'io.metamask.flask'
  readonly flask = new MockFlask(this.account)
  override allowed = () => this.flask.accounts

  constructor(rpcUrl: string) {
    super(rpcUrl)
    this.flask.snapVersion = undefined
  }

  override async request(request: { method: string; params?: unknown }): Promise<unknown> {
    const isOfFlask = /^(?:wallet_(?:getSnaps|requestSnaps|invokeSnap)|eth_signTypedData_v4)$/.test(request.method)
    if (!isOfFlask) return super.request(request)
    if (request.method === 'wallet_requestSnaps') this.flask.snapVersion = PQ_SIGNER_VERSION
    return this.flask.request(request)
  }
}
