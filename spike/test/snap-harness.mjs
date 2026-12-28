// TEST ONLY. Runs the REAL published Snap bundle with MOCK MetaMask services (dialogs auto-approve, state in memory).
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { webcrypto } from 'node:crypto'
export function loadSnapWithMockServices() {
  let state = null
  const dialogs = []
  const mockSnap = { request: async ({ method, params }) => {
    if (method === 'snap_dialog') { dialogs.push(params); return true }
    if (method === 'snap_manageState') { if (params.operation === 'update') state = params.newState; return params.operation === 'get' ? state : null }
    if (method === 'snap_notify') return null
    throw new Error(`unexpected ${method}`)
  } }
  const module = { exports: {} }
  const bundle = readFileSync(new URL('../node_modules/@quantumshield-js/snap/dist/bundle.js', import.meta.url), 'utf8')
  vm.runInThisContext(`(function(module,exports,snap,crypto){${bundle}\n})`)(module, module.exports, mockSnap, webcrypto)
  return { dialogs, call: (method, params) => module.exports.onRpcRequest({ origin: 'http://localhost', request: { method, params } }) }
}
