// TEST ONLY. Operations that go straight to the EntryPoint, without a bundler. Anyone can send these, so an attacker
// can too.
import { type Address, encodeFunctionData, type Hex, parseGwei } from 'viem'
import { entryPoint09Abi } from 'viem/account-abstraction'
import { ENTRY_POINT } from '../src/constants.ts'
import { encodeCalls, hashOperation, packOperation, type SignedOperation } from '../src/operation.ts'
import type { PreparedOperation } from '../src/prepare.ts'
import { encodeSignature } from '../src/signature.ts'
import type { Vault } from '../src/vault.ts'

/** The first operation of `sender`. It pays 1 wei to `to`. */
export function firstPayment(sender: Address, to: Address): PreparedOperation {
  const operation = {
    sender,
    nonce: 0n,
    callData: encodeCalls([{ to, value: 1n }]),
    callGasLimit: 500_000n,
    verificationGasLimit: 3_000_000n,
    preVerificationGas: 0n,
    maxFeePerGas: parseGwei('20'),
    maxPriorityFeePerGas: 1n,
  }
  return { operation, hash: hashOperation(operation), maxFee: 0n }
}

/** Two signatures of the right length that nobody has made, with the real key of `victim`. */
export function signWithNothing({ operation, hash }: PreparedOperation, victim: Vault): SignedOperation {
  const ecdsa: Hex = `0x${'11'.repeat(65)}`
  const mldsa: Hex = `0x${'22'.repeat(3309)}`
  return { operation, hash, signature: encodeSignature({ ecdsa, mldsa, expandedKey: victim.key.expanded }) }
}

export const handleOps = (operations: readonly SignedOperation[], beneficiary: Address) => ({
  to: ENTRY_POINT,
  data: encodeFunctionData({
    abi: entryPoint09Abi,
    functionName: 'handleOps',
    args: [operations.map(({ operation, signature }) => packOperation(operation, signature)), beneficiary],
  }),
})
