'use client'
import type { ForgeryAttempt, ForgeryTest, LiveAnswer } from '@pq-vault/signing'
import { type FormEvent, type ReactNode, useMemo, useState } from 'react'
import { type Address, type Hash, type Hex, hexToBytes, size } from 'viem'
import { forgeCommand } from '@/lib/commands.ts'
import { explorer, formatBytes, short } from '@/lib/format.ts'
import { SignatureBytes } from './signer/signature-bytes.tsx'
import { AddressValue, Button, Steady, Technical } from './ui.tsx'

const count = (value: number) => value.toLocaleString('en-US')

export const randomByte = (signature: Hex) => Math.floor(Math.random() * size(signature))

/** An answer of a contract as the node gave it. The full value is in the title and in the raw request below. */
export const RawAnswer = ({ raw }: Pick<LiveAnswer, 'raw'>) => (
  <span className="mono" title={raw}>
    {raw === undefined ? 'reverted' : raw.length > 20 ? short(raw, 8, 4) : raw}
  </span>
)

export const BlockLink = ({ blockNumber }: Pick<LiveAnswer, 'blockNumber'>) => (
  <a href={explorer.block(blockNumber)} target="_blank" rel="noreferrer">
    {blockNumber.toLocaleString('en-US')}
    <span className="visually-hidden"> on Etherscan</span>
  </a>
)

/** Text for a terminal, with a button that copies all of it. */
export function Command({ children, label }: { children: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="command">
      <pre>
        <code>{children.replace(/0x[0-9a-f]{80,}/gi, (hex) => short(hex, 12, 6))}</code>
      </pre>
      <button
        type="button"
        className="link-button"
        aria-label={`Copy ${label}`}
        onClick={async () => {
          await navigator.clipboard.writeText(children)
          setCopied(true)
          setTimeout(() => setCopied(false), 2_000)
        }}
      >
        <Steady others={['Copied']}>{copied ? 'Copied' : 'Copy'}</Steady>
      </button>
    </div>
  )
}

/** The request itself, as the node got it. Only long values are cut. */
export function RawRequest({ answer: { call, blockNumber, raw } }: { answer: LiveAnswer }) {
  const { to, from, data } = call
  const cut = data.length > 60 ? `${data.slice(0, 26)}… (${formatBytes(data)})` : data
  const request = {
    method: 'eth_call',
    params: [{ ...(from && { from }), to, data: cut }, `0x${blockNumber.toString(16)}`],
  }
  return (
    <pre className="raw">
      <code>{`${JSON.stringify(request, null, 2)}\n\n→ ${raw ?? 'execution reverted'}`}</code>
    </pre>
  )
}

const RAW_NOTE = {
  now: 'This is what the page sent for the last answer, and what came back:',
  before: 'The page is asking again. This was the last answer before that:',
}

const ROWS = [
  { askedContract: 'verifier', isForged: false },
  { askedContract: 'verifier', isForged: true },
  { askedContract: 'vault', isForged: false },
  { askedContract: 'vault', isForged: true },
] as const

function Row({
  row: { askedContract, isForged },
  attempt,
  waiting,
  address,
  algorithm,
}: {
  row: (typeof ROWS)[number]
  attempt: ForgeryAttempt | undefined
  /** What stands in the place of the answer until it is there. */
  waiting: string
  address: Address
  algorithm: string
}) {
  const state = attempt ? (attempt.isAccepted ? 'accepted' : 'refused') : 'none'
  return (
    <tr data-answer={state}>
      <th scope="row">
        {askedContract === 'vault' ? 'The vault' : `The ${algorithm} verifier`}
        <span className="muted">
          <AddressValue address={address} label={`${askedContract} address`} />
        </span>
      </th>
      <td data-label="It got">
        {isForged ? 'The changed signature' : 'The real signature'}
        {askedContract === 'vault' && <span className="muted"> and a valid ECDSA one</span>}
      </td>
      <td data-label="Raw answer">
        {attempt ? <RawAnswer raw={attempt.raw} /> : <span className="muted">{waiting}</span>}
      </td>
      <td data-label="It means">
        {attempt && <strong className="answer">{attempt.isAccepted ? 'Accepted' : 'Refused'}</strong>}
      </td>
      <td data-label="Block">{attempt && <BlockLink blockNumber={attempt.blockNumber} />}</td>
      <td data-label="Time">{attempt && `${count(attempt.milliseconds)} ms`}</td>
    </tr>
  )
}

/**
 * The attempt to forge a payment, with nothing hidden: the changed byte, each question to a contract on Sepolia, its raw
 * answer and the block, and a command that repeats it without this page. The visitor picks the byte.
 */
export function LiveCheck({
  signature,
  algorithm,
  position,
  attempts,
  result,
  isPending,
  contracts,
  transaction,
  onPick,
  children,
}: {
  /** The post-quantum signature of the payment, unchanged. */
  signature: Hex
  algorithm: string
  /** Counted from 0. Undefined until a byte was chosen. */
  position: number | undefined
  /** The answers so far. */
  attempts: readonly ForgeryAttempt[]
  result: ForgeryTest | undefined
  isPending: boolean
  contracts: { verifier: Address; vault: Address }
  transaction: Hash
  onPick: (position: number) => void
  children?: ReactNode
}) {
  const [typed, setTyped] = useState<string>()
  const bytes = useMemo(() => hexToBytes(signature), [signature])
  const before = position === undefined ? undefined : bytes[position]
  // As tryToForge changes it.
  const shown = useMemo(
    () => (position === undefined ? bytes : bytes.with(position, (bytes[position] as number) ^ 0xff)),
    [bytes, position],
  )
  const inHex = (byte: number) => `0x${byte.toString(16).padStart(2, '0')}`
  const pick = (index: number) => {
    if (isPending) return
    setTyped(undefined)
    onPick(index)
  }
  /** The last result stays below while the contracts are asked again. */
  const [latest, setLatest] = useState(result)
  if (result && result !== latest) setLatest(result)
  const hasNewKey = latest?.hasNewKey
  const field = typed ?? (position === undefined ? '' : String(position + 1))
  // Answers arrive in any order. The result has them in the order of the rows.
  const last = latest?.attempts.at(-1)
  return (
    <div className="live">
      <div className="live-pick">
        <div className="stack">
          <p>
            These are the {count(bytes.length)} bytes of the real {algorithm} signature.{' '}
            <strong>Click any square to change that byte,</strong> or type its number.
          </p>
          <form
            className="live-form"
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              if (field) pick(Number(field) - 1)
            }}
          >
            <label htmlFor={`byte-${transaction}`}>Byte</label>
            <input
              id={`byte-${transaction}`}
              type="number"
              inputMode="numeric"
              min={1}
              max={bytes.length}
              required
              value={field}
              onChange={(event) => setTyped(event.target.value)}
            />
            <Button type="submit" variant="secondary" pending={isPending} waiting="Asking Sepolia…">
              Change it and ask Sepolia
            </Button>
          </form>
          <p className="live-change">
            <Steady
              others={[
                `Byte ${count(bytes.length)}: 0x00 became  0xff . The other ${count(bytes.length - 1)} are untouched.`,
              ]}
            >
              {before === undefined ? (
                'No byte is changed yet.'
              ) : (
                <>
                  Byte {count((position as number) + 1)}: <span className="mono">{inHex(before)}</span> became{' '}
                  <span className="mono changed">{inHex(before ^ 0xff)}</span>. The other {count(bytes.length - 1)} are
                  untouched.
                </>
              )}
            </Steady>
          </p>
        </div>
        <SignatureBytes bytes={shown} changed={position} onPick={pick} height={220} />
      </div>
      <table className="live-calls" aria-busy={isPending}>
        <thead>
          <tr>
            <th scope="col">Contract on Sepolia</th>
            <th scope="col">It got</th>
            <th scope="col">Raw answer</th>
            <th scope="col">It means</th>
            <th scope="col">Block</th>
            <th scope="col">Time</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <Row
              key={`${row.askedContract}-${row.isForged}`}
              row={row}
              attempt={attempts.find((a) => a.askedContract === row.askedContract && a.isForged === row.isForged)}
              waiting={
                hasNewKey && row.askedContract === 'vault'
                  ? 'Not asked'
                  : position === undefined
                    ? 'Not asked yet'
                    : 'Asking…'
              }
              address={contracts[row.askedContract]}
              algorithm={algorithm}
            />
          ))}
        </tbody>
      </table>
      {children}
      <Technical title={hasNewKey ? 'The raw request' : 'Repeat it without this website'}>
        {/* The script asks the vault, which refuses its old signatures once it has another key. */}
        {!hasNewKey && (
          <>
            <p>
              This needs only Node.js. The script reads the payment from Sepolia, changes the same byte and asks the
              vault. It has no dependencies, and you can read it before you run it.
            </p>
            <Command label="the commands">{forgeCommand(transaction, position)}</Command>
          </>
        )}
        {last && (
          <>
            <p>
              <Steady others={[RAW_NOTE.now, RAW_NOTE.before]}>{isPending ? RAW_NOTE.before : RAW_NOTE.now}</Steady>
            </p>
            <RawRequest answer={last} />
            <p>
              {last.askedContract === 'vault'
                ? 'The EntryPoint asks validateUserOp in the same way before it lets a vault pay. 0 means that the signatures are valid, and 1 that they are not. These are the values of the standard, ERC-4337.'
                : 'A verifier answers a valid signature with 0x024ad318, the number of its function. Everything else is a refusal.'}{' '}
              An eth_call only reads, so nothing was sent and it cost nothing.
            </p>
          </>
        )}
      </Technical>
    </div>
  )
}
