'use client'
import Link from 'next/link'
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useRef, useState } from 'react'
import type { Address, Hex } from 'viem'
import { messageOf } from '@/lib/errors.ts'
import { explorer, short } from '@/lib/format.ts'
import { type Stage, useSession } from '@/lib/session.tsx'

/** While `pending`, the button stays focusable but does nothing, and says what it is waiting for. */
export function Button({
  pending,
  variant = 'primary',
  children,
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  pending?: string | false | undefined
  variant?: 'primary' | 'secondary'
}) {
  return (
    <button
      type="button"
      {...rest}
      className={`button ${variant}`}
      aria-disabled={pending ? true : undefined}
      onClick={pending ? (event) => event.preventDefault() : onClick}
    >
      {pending || children}
    </button>
  )
}

export function Notice({ kind, children }: { kind: 'error' | 'warning' | 'success' | 'info'; children: ReactNode }) {
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  )
}

export function ErrorNotice({ error, children }: { error: unknown; children?: ReactNode }) {
  if (!error) return null
  return (
    <Notice kind="error">
      <p>{messageOf(error)}</p>
      {children}
    </Notice>
  )
}

/** A long value: short to read, complete to copy. */
export function Value({ value, label, href, full }: { value: string; label: string; href?: string; full?: boolean }) {
  const [copied, setCopied] = useState(false)
  const text = (
    <span className="mono" title={full ? undefined : value}>
      {full ? value : short(value, 8, 6)}
    </span>
  )
  return (
    <span className="value">
      {href ? (
        <a href={href} target="_blank" rel="noreferrer">
          {text}
          <span className="visually-hidden"> on Etherscan</span>
        </a>
      ) : (
        text
      )}
      <button
        type="button"
        className="link-button"
        aria-label={`Copy ${label}`}
        onClick={async () => {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 2_000)
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  )
}

export const AddressValue = ({ address, label, full }: { address: Address; label: string; full?: boolean }) => (
  <Value value={address} label={label} href={explorer.address(address)} {...(full && { full })} />
)

export const TransactionLink = ({ hash, children }: { hash: Hex; children: ReactNode }) => (
  <a href={explorer.transaction(hash)} target="_blank" rel="noreferrer">
    {children}
  </a>
)

/** The page's heading takes the focus when a step changes, so that screen readers announce it. */
export function StepHeading({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <h1 ref={ref} tabIndex={-1}>
      {children}
    </h1>
  )
}

const MISSING: Partial<Record<Stage, string>> = {
  connect: 'Connect MetaMask first.',
  network: 'Switch MetaMask to Sepolia first.',
  snap: 'Install the QuantumShield Snap first.',
  key: 'Create an ML-DSA key first.',
  create: 'Create a vault first.',
}

/** Shows the page only when the session has come far enough. Otherwise it says what is missing. */
export function Requires({
  stage,
  title,
  children,
}: {
  stage: 'create' | 'ready'
  title: string
  children: ReactNode
}) {
  const session = useSession()
  if (session.stage === 'ready' || session.stage === stage) return children
  return (
    <>
      <h1>{title}</h1>
      {session.error ? (
        <ErrorNotice error={session.error}>
          <Button variant="secondary" onClick={session.refresh}>
            Try again
          </Button>
        </ErrorNotice>
      ) : session.stage === 'loading' ? (
        <p role="status">Reading your wallet and the vault…</p>
      ) : (
        <div className="empty">
          <p>{MISSING[session.stage]}</p>
          <Link className="button primary" href={session.stage === 'create' ? '/create' : '/'}>
            {session.stage === 'create' ? 'Create a vault' : 'Go to Setup'}
          </Link>
        </div>
      )}
    </>
  )
}
