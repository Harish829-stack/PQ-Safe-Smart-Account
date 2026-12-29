// test-vectors/operations.json with its numbers as bigints. contracts/test/PQVault.vectors.t.sol reads the same file.
import type { Address, Hash, Hex } from 'viem'
import json from '../../../test-vectors/operations.json' with { type: 'json' }
import type { Call, Operation, PqKey, VaultErrorCode } from '../src/index.ts'

interface ValidVector {
  name: string
  calls: [Call, ...Call[]]
  operation: Operation
  hash: Hash
  ecdsa: Hex
  mldsa: Hex
  signatureHash: Hash
}

export const vectors = {
  owner: json.owner as Address,
  vault: json.vault as Address,
  factory: json.factory as Address,
  verifier: json.verifier as Address,
  key: { algorithm: 'ML-DSA-65', ...json.key } as PqKey,
  valid: json.valid.map((v) => {
    const { sender, callData, ...numbers } = v.operation
    return {
      ...v,
      calls: v.calls.map((call) => ({ ...call, value: BigInt(call.value) })),
      operation: {
        sender,
        callData,
        ...Object.fromEntries(Object.entries(numbers).map(([name, value]) => [name, BigInt(value)])),
      },
    }
  }) as unknown as [ValidVector, ValidVector, ...ValidVector[]],
  /** Each replaces the signatures of `valid[1]`. */
  invalid: json.invalid as { name: string; code: VaultErrorCode; ecdsa: Hex; mldsa: Hex; expandedKey?: Hex }[],
}
