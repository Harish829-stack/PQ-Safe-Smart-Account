import { VaultError, type VaultErrorCode } from '@pq-vault/signing'
import type { BaseError } from 'viem'

/** Plain words for the errors that need more than the library's own message. */
const MESSAGES: Partial<Record<VaultErrorCode, string>> = {
  USER_REJECTED: 'You declined the request in MetaMask, so nothing was sent. You can try again.',
  WRONG_NETWORK: 'MetaMask is on another network. Switch it to Sepolia, then try again.',
  SNAP_MISSING: 'MetaMask does not have version 0.1.5 of the QuantumShield Snap. Install it on the Setup page.',
  SNAP_KEY_MISSING:
    'The Snap in this browser does not have this vault’s ML-DSA key. Use the browser where you created the vault.',
  CALL_REVERTS: 'The recipient does not accept this payment, so nothing was signed. Check the address.',
  STALE_NONCE:
    'The vault sent another payment after you prepared this one. Check its payments first. To send this one too, review and sign it again.',
  FEES_TOO_LOW: 'Network fees went up while you were signing. Review the new maximum fee and sign again.',
  BUNDLER_UNREACHABLE:
    'The bundler did not answer. The payment may still go through. If you try again, it can’t be paid twice.',
  INCLUSION_TIMEOUT: 'The payment is not in a block yet. It can still go through, so do not send it again.',
  TRANSACTION_NOT_FOUND:
    'Sepolia has no finished transaction with this hash. If you just sent it, wait a moment. If it is old, this site’s node may no longer have it.',
  OPERATION_FAILED: 'Both signatures were accepted, but the payment itself failed. The vault paid the network fee.',
}

export const codeOf = (error: unknown): VaultErrorCode | undefined =>
  error instanceof VaultError ? error.code : undefined

/** MetaMask throws plain objects with a code and a message, and viem and wagmi wrap them. */
function walletCode(error: unknown): unknown {
  for (let e = error; e && typeof e === 'object'; e = 'cause' in e ? e.cause : undefined)
    if ('code' in e && typeof e.code === 'number') return e.code
}

export function messageOf(error: unknown): string {
  // Version 2 has another Snap, and its own messages say what to do.
  if (error instanceof VaultError && error.message.startsWith('PQ Signer')) return error.message
  if (error instanceof VaultError) return MESSAGES[error.code] ?? error.message
  const code = walletCode(error)
  if (code === 4001) return MESSAGES.USER_REJECTED as string
  if (code === -32002) return 'MetaMask is still waiting for an earlier request. Open MetaMask and answer it first.'
  const { details, shortMessage, message } = (error ?? {}) as Partial<BaseError>
  const reason = details || shortMessage || message
  if (reason?.startsWith('Failed to fetch snap "local:'))
    return 'MetaMask couldn’t load PQ Signer from this computer. Run “pnpm start” in the project’s snap folder and keep it running, then try again.'
  return reason ? `This did not work: ${reason}` : 'This did not work. Try again.'
}

/** Whether the same signed operation can be handed over again. If not, it has to be reviewed and signed anew. */
export const canResubmit = (error: unknown) => {
  const code = codeOf(error)
  return code === undefined || code === 'BUNDLER_UNREACHABLE'
}
