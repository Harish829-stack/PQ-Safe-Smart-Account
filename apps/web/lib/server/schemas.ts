import { ALGORITHM_NAMES, ENTRY_POINT, operationSignatureBytes } from '@pq-vault/signing'
import { z } from 'zod'
import type { RpcRequest } from './json-rpc.ts'

const hex = (maxBytes: number) =>
  z
    .string()
    .max(2 + 2 * maxBytes)
    .regex(/^0x(?:[0-9a-f]{2})*$/i)
const fixed = (bytes: number) => z.string().regex(new RegExp(`^0x[0-9a-f]{${2 * bytes}}$`, 'i'))
const address = fixed(20)
const hash = fixed(32)
const quantity = z.string().regex(/^0x[0-9a-f]{1,64}$/i)
const block = z.union([z.enum(['latest', 'pending', 'safe', 'finalized', 'earliest']), quantity])
const entryPoint = z.string().refine((value) => value.toLowerCase() === ENTRY_POINT.toLowerCase())

const call = <M extends string, P extends z.ZodType<readonly unknown[]>>(method: M, params: P) =>
  z.object({ method: z.literal(method), params })
const optionalParams = z
  .tuple([])
  .optional()
  .transform(() => [] as const)

// --- Bundler ---

/** abi.encode(65-byte ECDSA signature, post-quantum signature, key). Each algorithm has one size: 41,728 for ML-DSA-65. */
const signature = z.union(ALGORITHM_NAMES.map((algorithm) => fixed(operationSignatureBytes(algorithm))))
/** A change to ML-DSA-65 carries both forms of the new key and a signature, about 43,700 bytes. */
const MAX_CALL_DATA_BYTES = 44 * 1024
/** Strict: a vault never has a factory or a paymaster in its operation. */
const operation = z.strictObject({
  sender: address,
  nonce: quantity,
  callData: hex(MAX_CALL_DATA_BYTES),
  signature,
  maxFeePerGas: quantity,
  maxPriorityFeePerGas: quantity,
})
const gasLimits = { callGasLimit: quantity, verificationGasLimit: quantity, preVerificationGas: quantity }

export const MAX_BUNDLER_REQUEST_BYTES = 192 * 1024
export const bundlerRequest: z.ZodType<RpcRequest> = z.discriminatedUnion('method', [
  call('pimlico_getUserOperationGasPrice', optionalParams),
  call('eth_estimateUserOperationGas', z.tuple([operation, entryPoint])),
  call('eth_sendUserOperation', z.tuple([operation.extend(gasLimits), entryPoint])),
  call('eth_getUserOperationReceipt', z.tuple([hash])),
])

// --- Chain, read-only ---

/** Room for a simulated operation in one call. */
const MAX_CALL_BYTES = 96 * 1024
const transaction = z.strictObject({
  from: address.optional(),
  to: address,
  data: hex(MAX_CALL_BYTES).optional(),
  value: quantity.optional(),
})
/** One contract at a time, so that a search can't cover the whole chain. */
const filter = z.strictObject({
  address,
  topics: z
    .array(z.union([hash, z.null(), z.array(hash).max(4)]))
    .max(4)
    .optional(),
  fromBlock: quantity,
  toBlock: block,
})

export const MAX_CHAIN_REQUEST_BYTES = 224 * 1024
export const chainRequest: z.ZodType<RpcRequest> = z.discriminatedUnion('method', [
  call('eth_chainId', optionalParams),
  call('eth_blockNumber', optionalParams),
  call('eth_maxPriorityFeePerGas', optionalParams),
  call('eth_getBlockByNumber', z.tuple([block, z.boolean()])), // with transactions, to find one that was sped up
  call('eth_getBalance', z.tuple([address, block])),
  call('eth_getCode', z.tuple([address, block])),
  call('eth_call', z.tuple([transaction, block])),
  call('eth_estimateGas', z.union([z.tuple([transaction]), z.tuple([transaction, block])])),
  call('eth_getLogs', z.tuple([filter])),
  call('eth_getTransactionByHash', z.tuple([hash])),
  call('eth_getTransactionReceipt', z.tuple([hash])),
])
