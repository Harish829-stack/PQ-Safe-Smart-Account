// TEST ONLY. A MOCK of the Sepolia node and the bundler: every answer is made up by the test that uses it.
// test/integration has the tests against real ones.
import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  type Hex,
  isAddressEqual,
  RpcRequestError,
} from 'viem'
import { createBundlerClient, entryPoint09Abi } from 'viem/account-abstraction'
import { sepolia } from 'viem/chains'
import { ENTRY_POINT, factoryAbi, vaultAbi, verifierAbi } from '../src/index.ts'

type Answer = (params: readonly unknown[]) => unknown

function mockTransport(answers: Record<string, Answer>) {
  const requests: string[] = []
  const request = async ({ method, params = [] }: { method: string; params?: readonly unknown[] }) => {
    requests.push(method)
    const answer = answers[method]
    if (!answer) throw new Error(`the mock has no answer for ${method}`)
    return answer(params)
  }
  return { requests, transport: custom({ request }, { retryCount: 0 }) }
}

/**
 * `calls` answers contract functions by name: the EntryPoint's as `getNonce`, all others as `vault.pqKeyId`.
 * `answers` answers other RPC methods.
 */
export function mockNode(calls: Record<string, unknown> = {}, answers: Record<string, Answer> = {}) {
  const abi = [...entryPoint09Abi, ...vaultAbi, ...factoryAbi, ...verifierAbi]
  const { requests, transport } = mockTransport({
    eth_call: ([call]) => {
      const { to, data } = call as { to: Hex; data: Hex }
      const { functionName, args = [] } = decodeFunctionData({ abi, data })
      const name = isAddressEqual(to, ENTRY_POINT) ? functionName : `vault.${functionName}`
      if (!(name in calls)) throw new Error(`the mock has no answer for ${name}`)
      const answer = calls[name]
      const result = typeof answer === 'function' ? answer(...args) : answer
      return encodeFunctionResult({ abi, functionName, result } as never)
    },
    ...answers,
  })
  return { requests, client: createPublicClient({ chain: sepolia, transport }) }
}

export function mockBundler(answers: Record<string, Answer>) {
  const { requests, transport } = mockTransport(answers)
  return { requests, bundler: createBundlerClient({ chain: sepolia, transport, pollingInterval: 5 }) }
}

export const rpcError = (method: string, message: string, code = -32500) =>
  new RpcRequestError({ body: { method }, error: { code, message }, url: 'mock' })
