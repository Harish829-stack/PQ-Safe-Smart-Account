import { VaultError, type VaultErrorCode } from '@pq-vault/signing'
import type { BaseError } from 'viem'

/** What a visitor needs to know about an error: what happened, what to do now, and the exact reason one click away. */
export interface Explanation {
  title: string
  help?: string | undefined
  detail?: string | undefined
}

const TRY_AGAIN = 'You can try again.'
const NOT_AFFECTED = 'Your vault and its ETH are not affected. Try again in a moment.'

/** Plain words for the errors that need more than the library's own message. */
const MESSAGES: Partial<Record<VaultErrorCode, readonly [title: string, help?: string]>> = {
  USER_REJECTED: ['You declined the request in MetaMask, so nothing was sent.', TRY_AGAIN],
  WRONG_NETWORK: ['MetaMask is on another network.', 'Switch it to Sepolia, then try again.'],
  SNAP_MISSING: [
    'MetaMask does not have version 0.1.5 of the QuantumShield Snap.',
    'Load this page again to install it.',
  ],
  SNAP_KEY_MISSING: [
    'The Snap in this browser does not have this vault’s ML-DSA key.',
    'Use the browser where you created the vault.',
  ],
  CALL_REVERTS: ['The recipient does not accept this payment, so nothing was signed.', 'Check the address.'],
  STALE_NONCE: [
    'The vault sent another payment after you prepared this one.',
    'Check its payments first. To send this one too, approve it again.',
  ],
  FEES_TOO_LOW: ['Network fees went up while you were signing.', 'Approve the payment again with the new maximum fee.'],
  BUNDLER_REJECTED: [
    'The bundler, which carries payments to Sepolia, refused this one.',
    'Nothing left the vault, and its balance is not the reason. Prepare it again, or wait a few minutes.',
  ],
  BUNDLER_OFFLINE: [
    'The bundler, which carries payments to Sepolia, is not answering.',
    'Nothing was sent. Your vault and its ETH are not affected. Try again in a minute.',
  ],
  BUNDLER_UNREACHABLE: [
    'The bundler did not answer. The payment may still go through.',
    'If you try again, it can’t be paid twice.',
  ],
  INCLUSION_TIMEOUT: ['The payment is not in a block yet.', 'It can still go through, so do not send it again.'],
  TRANSACTION_NOT_FOUND: [
    'Sepolia has no finished transaction with this hash.',
    'If you just sent it, wait a moment. If it is old, this site’s node may no longer have it.',
  ],
  OPERATION_FAILED: [
    'Both signatures were accepted, but the payment itself failed.',
    'The vault paid the network fee.',
  ],
}
/** These carry a reason from somebody else, which belongs under the details. */
const HAS_DETAIL: readonly VaultErrorCode[] = ['BUNDLER_REJECTED', 'BUNDLER_OFFLINE', 'BUNDLER_UNREACHABLE']

export const codeOf = (error: unknown): VaultErrorCode | undefined =>
  error instanceof VaultError ? error.code : undefined

function* causes(error: unknown): Generator<object> {
  for (let e = error; e && typeof e === 'object'; e = 'cause' in e ? e.cause : undefined) yield e
}

/** MetaMask throws plain objects with a code and a message, and viem and wagmi wrap them. */
function walletCode(error: unknown): unknown {
  for (const e of causes(error)) if ('code' in e && typeof e.code === 'number') return e.code
}

/** viem's names for a node that did not answer, or answered without a result: the "0x" that nobody can decode. */
const NODE_ERRORS = [
  'AbiDecodingZeroDataError',
  'ContractFunctionZeroDataError',
  'HttpRequestError',
  'RpcRequestError',
  'TimeoutError',
]

/** Whether the node behind this site is the problem. Reading again often works, and is always safe. */
export function isNodeTrouble(error: unknown): boolean {
  if (error instanceof VaultError) return false
  for (const e of causes(error)) if ('name' in e && NODE_ERRORS.includes(String(e.name))) return true
  return false
}

/** Runs something that only reads. If the node hiccups, it tries twice more before anybody has to see an error. */
export async function readAgain<T>(read: () => Promise<T>, waitMs = 700): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read()
    } catch (error) {
      if (attempt === 3 || !(isNodeTrouble(error) || codeOf(error) === 'BUNDLER_OFFLINE')) throw error
      await new Promise((resolve) => setTimeout(resolve, attempt * waitMs))
    }
  }
}

/** Nobody reads a signature of 41,728 bytes in an error. */
const shorten = (text: string) => text.replace(/0x[0-9a-f]{80,}/gi, (hex) => `${hex.slice(0, 18)}…`).slice(0, 600)

export function explain(error: unknown): Explanation {
  if (error instanceof VaultError) {
    // The later versions have another Snap, and its own messages say what to do.
    const known = error.message.startsWith('PQ Signer') ? undefined : MESSAGES[error.code]
    if (!known) return { title: error.message }
    const [title, help] = known
    return { title, help, ...(HAS_DETAIL.includes(error.code) && { detail: shorten(error.message) }) }
  }
  const code = walletCode(error)
  if (code === 4001) return explain(new VaultError('USER_REJECTED', ''))
  if (code === -32002)
    return { title: 'MetaMask is still waiting for an earlier request.', help: 'Open MetaMask and answer it first.' }
  const { details, shortMessage, message } = (error ?? {}) as Partial<BaseError>
  const reason = details || shortMessage || message
  if (reason?.startsWith('Failed to fetch snap'))
    return {
      title: 'MetaMask couldn’t get the Snap from npm.',
      help: 'Check your internet connection, then try again.',
    }
  if (/insufficient funds/i.test(reason ?? ''))
    return {
      title: 'Your MetaMask account does not have enough test ETH for this.',
      help: 'Get some from a faucet, then try again.',
    }
  if (isNodeTrouble(error))
    return { title: 'Sepolia’s node gave no complete answer.', help: NOT_AFFECTED, detail: shorten(reason ?? '') }
  // Our own errors are written for people. Everything else is not.
  if (error instanceof Error && !shortMessage) return { title: `This did not work: ${error.message}` }
  return { title: 'This did not work.', help: TRY_AGAIN, ...(reason && { detail: shorten(reason) }) }
}

/** Whether the same signed operation can be handed over again. If not, it has to be reviewed and signed anew. */
export const canResubmit = (error: unknown) => {
  const code = codeOf(error)
  return code === undefined || code === 'BUNDLER_UNREACHABLE'
}
