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
  | 'BUNDLER_UNREACHABLE'
  | 'FEES_TOO_LOW'
  | 'INCLUSION_TIMEOUT'
  | 'OPERATION_FAILED'

export class VaultError extends Error {
  override readonly name = 'VaultError'
  readonly code: VaultErrorCode

  constructor(code: VaultErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause })
    this.code = code
  }
}
