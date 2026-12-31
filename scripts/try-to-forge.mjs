// Repeats the forgery test of the web app without the web app: no wallet, no packages and nothing to install except
// Node.js 18 or newer. It reads a real payment from a Sepolia node, changes one byte of its post-quantum signature, and
// asks the vault about both versions with `eth_call`, exactly as the EntryPoint asks before it pays. Nothing is sent.
//
//   node try-to-forge.mjs <transaction hash> [--byte <number, from 1>]
//
// It uses a public node. For your own one, set SEPOLIA_RPC_URL.
// Exit code 0: the vault accepts the real signature and refuses the changed one. 1: it does not. 2: could not ask.

const RPC = process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com'
const ENTRY_POINT = '0x433709009b8330fda32311df1c2afa402ed8d009' // ERC-4337 v0.9, the same on every chain
// The first four bytes of keccak256 of each signature. To check one: cast sig "<signature>"
const HANDLE_OPS =
  '765e827f' /* handleOps((address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes)[],address) */
const GET_USER_OP_HASH =
  '22cdde4c' /* getUserOpHash((address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes)) */
const VALIDATE_USER_OP =
  '19822f7c' /* validateUserOp((address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes),bytes32,uint256) */

class Problem extends Error {}

async function ask(method, params) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(RPC, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(20_000),
      })
      const { result, error } = await response.json()
      if (error) throw new Problem(`${method}: ${error.message}`)
      return result
    } catch (error) {
      if (attempt === 3) throw error
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt))
    }
  }
}

/** A number in the calldata, from its byte position. */
const number = (bytes, at) => Number(BigInt(`0x${bytes.subarray(at, at + 32).toString('hex')}`))
const word = (value) => BigInt(value).toString(16).padStart(64, '0')

/** Every operation in a call of handleOps, still encoded. The encoding of a tuple does not depend on what is around it. */
function operationsIn(input) {
  const call = Buffer.from(input.slice(2), 'hex')
  if (call.subarray(0, 4).toString('hex') !== HANDLE_OPS)
    throw new Problem('This transaction carries no payment by a vault.')
  const data = call.subarray(4)
  const list = number(data, 0)
  return Array.from({ length: number(data, list) }, (_, index) => {
    const start = list + 32
    return data.subarray(start + number(data, start + 32 * index))
  })
}

/** Where the post-quantum signature is: the second of three byte strings in the operation's last field, `signature`. */
function findSignature(operation) {
  const field = number(operation, 8 * 32) + 32
  const start = field + number(operation, field + 32)
  return { start: start + 32, size: number(operation, start) }
}

async function askTheVault(operation, hash, block) {
  const vault = `0x${operation.subarray(12, 32).toString('hex')}`
  const data = `0x${VALIDATE_USER_OP}${word(0x60)}${hash.slice(2)}${word(0)}${operation.toString('hex')}`
  return ask('eth_call', [{ from: ENTRY_POINT, to: vault, data }, block])
}

async function main() {
  const [transaction, option, value] = process.argv.slice(2)
  if (!/^0x[0-9a-f]{64}$/i.test(transaction ?? '') || (option !== undefined && option !== '--byte'))
    throw new Problem('Usage: node try-to-forge.mjs <transaction hash> [--byte <number, from 1>]')

  const found = await ask('eth_getTransactionByHash', [transaction])
  if (!found) throw new Problem('The node does not have this transaction. Try another one with SEPOLIA_RPC_URL.')
  if (found.to?.toLowerCase() !== ENTRY_POINT) throw new Problem('This transaction carries no payment by a vault.')
  // One named block for every question. A node that does not have it yet refuses, and `ask` tries again.
  const block = await ask('eth_blockNumber', [])
  console.log(`Node        ${new URL(RPC).host}, block ${Number(block)}`)
  console.log(`Payment     ${transaction}`)

  let isAsExpected = true
  for (const operation of operationsIn(found.input)) {
    const { start, size } = findSignature(operation)
    const byte = option ? Number(value) : 1 + Math.floor(Math.random() * size)
    if (!Number.isInteger(byte) || byte < 1 || byte > size) throw new Problem(`--byte has to be from 1 to ${size}.`)
    const forged = Buffer.from(operation)
    const at = start + byte - 1
    forged[at] ^= 0xff
    const hex = (bytes) => bytes.subarray(at, at + 1).toString('hex')

    // The EntryPoint computes the hash that belongs to the operation. The signature is not part of it.
    const hash = await ask('eth_call', [
      { to: ENTRY_POINT, data: `0x${GET_USER_OP_HASH}${word(0x20)}${operation.toString('hex')}` },
      block,
    ])
    const [real, changed] = await Promise.all([askTheVault(operation, hash, block), askTheVault(forged, hash, block)])
    console.log(`Vault       0x${operation.subarray(12, 32).toString('hex')}`)
    console.log(
      `Changed     byte ${byte} of ${size} in the post-quantum signature, from 0x${hex(operation)} to 0x${hex(forged)}`,
    )
    console.log(
      '\nThe vault’s answers (0 means accepted, 1 means refused). The ECDSA signature is the valid one both times.',
    )
    console.log(`  real signature     ${real}`)
    console.log(`  changed signature  ${changed}`)
    if (BigInt(real) !== 0n)
      console.log(
        '\nThe vault refuses the real signature too. That is right if it has changed a key since this payment.',
      )
    isAsExpected &&= BigInt(real) === 0n && BigInt(changed) === 1n
  }
  console.log(isAsExpected ? '\nREFUSED: one changed byte, and the vault does not pay.' : '\nNOT THE EXPECTED ANSWERS')
  process.exitCode = isAsExpected ? 0 : 1
}

main().catch((error) => {
  // Not the whole error of a failed request: it can hold the node's address, which can hold a key.
  console.error(error instanceof Problem ? error.message : `Could not ask the node: ${error.cause?.code ?? error.name}`)
  process.exitCode = 2
})
