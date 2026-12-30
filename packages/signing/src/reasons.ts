import type { BaseError, RpcRequestError } from 'viem'
import { findError, VaultError, type VaultErrorCode } from './errors.ts'

/** Reasons from the EntryPoint and the bundler that have an obvious next step. */
const KNOWN: readonly [text: string, code: VaultErrorCode, message: string][] = [
  ['AA21', 'INSUFFICIENT_FUNDS', 'The vault cannot pay the maximum fee.'],
  ['AA24', 'SIMULATION_FAILED', 'The vault refused the signatures.'],
  ['AA25', 'STALE_NONCE', 'The vault has executed another operation since. Prepare and sign this one again.'],
  // Alto's words for both maxFeePerGas and maxPriorityFeePerGas.
  ['FeePerGas must be at least', 'FEES_TOO_LOW', 'Network fees went up. Prepare and sign this operation again.'],
]

/** Turns a reason such as "AA25 invalid account nonce" into an error with a code. */
export function reasonError(reason: string, fallback: VaultErrorCode, cause: unknown): VaultError {
  const known = KNOWN.find(([text]) => reason.includes(text))
  return known ? new VaultError(known[1], known[2], cause) : new VaultError(fallback, reason, cause)
}

/**
 * Tells a bundler that said no from one that did not answer. One that already got the operation may still have accepted
 * it. Before that, nothing can have happened.
 */
export function bundlerError(error: unknown, hasOperation = true): unknown {
  const refusal = findError<RpcRequestError>(error, 'RpcRequestError')
  if (refusal) return reasonError(`The bundler refused: ${refusal.details}`, 'BUNDLER_REJECTED', error)
  if (!(error instanceof Error && 'shortMessage' in error)) return error // not from the request
  const { details, shortMessage } = error as BaseError
  const code = hasOperation ? 'BUNDLER_UNREACHABLE' : 'BUNDLER_OFFLINE'
  return new VaultError(code, `The bundler did not answer: ${details || shortMessage}`, error)
}
