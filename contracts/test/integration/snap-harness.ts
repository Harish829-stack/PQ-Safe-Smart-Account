// TEST ONLY. Runs the REAL published Snap bundle with MOCK MetaMask services (dialogs, notifications and storage).
import { webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

export type SnapCall = (method: string, params?: unknown) => Promise<unknown>

interface SnapRequest {
  method: string
  params: { operation?: string; newState?: unknown }
}

/** `approve` gets the content of each dialog as JSON and answers it. It approves everything unless told otherwise. */
export function loadSnapWithMockServices({
  approve = () => true,
}: {
  approve?: (dialog: string) => boolean
} = {}): SnapCall {
  let state: unknown = null
  const mockSnap = {
    request: async ({ method, params }: SnapRequest) => {
      if (method === 'snap_dialog') return approve(JSON.stringify(params))
      if (method === 'snap_notify') return null
      if (method === 'snap_manageState') {
        if (params.operation === 'update') state = params.newState
        return params.operation === 'get' ? state : null
      }
      throw new Error(`unexpected Snap request: ${method}`)
    },
  }
  type Handler = (args: { origin: string; request: { method: string; params?: unknown } }) => Promise<unknown>
  const module = { exports: {} as { onRpcRequest: Handler } }
  const bundle = readFileSync(
    new URL('../../node_modules/@quantumshield-js/snap/dist/bundle.js', import.meta.url),
    'utf8',
  )
  vm.runInThisContext(`(function(module,exports,snap,crypto){${bundle}\n})`)(
    module,
    module.exports,
    mockSnap,
    webcrypto,
  )
  return (method, params) =>
    module.exports.onRpcRequest({
      origin: 'http://localhost',
      request: params === undefined ? { method } : { method, params },
    })
}
