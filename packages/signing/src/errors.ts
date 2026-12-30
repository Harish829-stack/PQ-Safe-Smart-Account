/** Every way in which this library refuses to go on. The app turns each code into a message and a next step. */
export type VaultErrorCode =
  // Wallet and Snap
  | 'USER_REJECTED'
  | 'WRONG_NETWORK'
  | 'WRONG_ACCOUNT'
  | 'SNAP_MISSING'
  | 'SNAP_KEY_MISSING'
  | 'SNAP_BAD_RESPONSE'
  // Keys and vault
  | 'INVALID_PUBLIC_KEY'
  | 'VAULT_NOT_FOUND'
  | 'VAULT_MISMATCH'
  | 'SAME_KEY'
  // Operation and signatures
  | 'HASH_MISMATCH'
  | 'ECDSA_INVALID'
  | 'MLDSA_INVALID'
  | 'KEY_MISMATCH'
  | 'SIGNATURE_MALFORMED'
  | 'INSUFFICIENT_FUNDS'
  | 'STALE_NONCE'
  | 'SIMULATION_FAILED'
  | 'CALL_REVERTS'
  // Bundler
  | 'BUNDLER_REJECTED'
  /** It did not answer a question before anything was signed or sent. */
  | 'BUNDLER_OFFLINE'
  /** It did not answer after it got the operation, so it may still have it. */
  | 'BUNDLER_UNREACHABLE'
  | 'FEES_TOO_LOW'
  | 'INCLUSION_TIMEOUT'
  | 'OPERATION_FAILED'
  // Proof
  | 'TRANSACTION_NOT_FOUND'

export class VaultError extends Error {
  override readonly name = 'VaultError'
  readonly code: VaultErrorCode

  constructor(code: VaultErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause })
    this.code = code
  }
}

/**
 * Finds an error of viem by its name, in an error and its causes. Not with `instanceof`: the app can have its own copy
 * of viem, and its errors come from the clients that the app made.
 */
export function findError<T extends Error>(error: unknown, name: T['name']): T | undefined {
  for (let e = error; e instanceof Error; e = e.cause) if (e.name === name) return e as T
}
