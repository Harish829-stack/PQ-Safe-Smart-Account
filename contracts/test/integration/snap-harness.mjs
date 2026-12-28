// TEST ONLY. Runs the REAL published Snap bundle with MOCK MetaMask services (dialogs auto-approve, state in memory).
import { readFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'
import vm from 'node:vm'

export function loadSnapWithMockServices() {
  let state = null
  const mockSnap = {
    request: async ({ method, params }) => {
      if (method === 'snap_dialog') return true
      if (method === 'snap_notify') return null
      if (method === 'snap_manageState') {
        if (params.operation === 'update') state = params.newState
        return params.operation === 'get' ? state : null
      }
      throw new Error(`unexpected Snap request: ${method}`)
    },
  }
  const module = { exports: {} }
  const bundle = readFileSync(new URL('../../node_modules/@quantumshield-js/snap/dist/bundle.js', import.meta.url), 'utf8')
  vm.runInThisContext(`(function(module,exports,snap,crypto){${bundle}\n})`)(module, module.exports, mockSnap, webcrypto)
  return (method, params) => module.exports.onRpcRequest({ origin: 'http://localhost', request: { method, params } })
}
