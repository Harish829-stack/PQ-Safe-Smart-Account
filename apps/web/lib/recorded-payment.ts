import type { Address, Hash, Hex } from 'viem'
import recorded from './recorded-payment.json' with { type: 'json' }

/**
 * A real payment, copied from its transaction on Sepolia, so that the overview does not depend on how long a node keeps
 * old transactions. Its vault can't change its keys, so the live contracts give the same answers for as long as they
 * exist. test/recorded-payment.test.ts checks the copy.
 */
export const recordedPayment = {
  transaction: recorded.transaction as Hash,
  hash: recorded.hash as Hash,
  packed: {
    sender: recorded.packed.sender as Address,
    nonce: BigInt(recorded.packed.nonce),
    initCode: recorded.packed.initCode as Hex,
    callData: recorded.packed.callData as Hex,
    accountGasLimits: recorded.packed.accountGasLimits as Hex,
    preVerificationGas: BigInt(recorded.packed.preVerificationGas),
    gasFees: recorded.packed.gasFees as Hex,
    paymasterAndData: recorded.packed.paymasterAndData as Hex,
    signature: recorded.packed.signature as Hex,
  },
} as const
