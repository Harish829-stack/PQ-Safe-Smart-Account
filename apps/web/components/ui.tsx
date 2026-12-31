'use client'
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useRef, useState } from 'react'
import type { Address, Hex } from 'viem'
import { explain } from '@/lib/errors.ts'
import { explorer, short } from '@/lib/format.ts'

/**
 * Text that can change without moving anything around it. `others` are the texts that can stand here at other times: each
 * keeps its room, unseen. They are drawn by CSS, so that neither a search in the page nor a screen reader finds them.
 */
export const Steady = ({ others, children }: { others: readonly string[]; children: ReactNode }) => (
  <span className="steady">
    <span>{children}</span>
    {others.map((text) => (
      <span key={text} className="steady-room" data-text={text} aria-hidden="true" />
    ))}
  </span>
)

/**
 * While `pending`, the button stays focusable but does nothing, and says what it is `waiting` for. It has the same size in
 * both states. A button whose text changes for another reason names those texts in `labels` and `waits`.
 */
export function Button({
  pending,
  waiting,
  labels = [],
  waits = [],
  variant = 'primary',
  className,
  children,
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  pending?: boolean | undefined
  waiting?: string | undefined
  labels?: readonly string[]
  waits?: readonly string[]
  variant?: 'primary' | 'secondary'
}) {
  return (
    <button
      type="button"
      {...rest}
      className={`button ${variant}${className ? ` ${className}` : ''}`}
      aria-disabled={pending ? true : undefined}
      onClick={pending ? (event) => event.preventDefault() : onClick}
    >
      <span className="steady">
        <span className={pending ? 'waiting' : undefined}>{pending ? waiting : children}</span>
        {pending && <span className="steady-room">{children}</span>}
        {labels.map((text) => (
          <span key={text} className="steady-room" data-text={text} aria-hidden="true" />
        ))}
        {[waiting, ...waits].map(
          (text) => text && <span key={text} className="steady-room waiting" data-text={text} aria-hidden="true" />,
        )}
      </span>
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
  const { title, help, detail } = explain(error)
  return (
    <Notice kind="error">
      <div>
        <p className="notice-title">{title}</p>
        {help && <p>{help}</p>}
      </div>
      {children}
      {detail && (
        <details>
          <summary>Exact reason</summary>
          <p className="mono">{detail}</p>
        </details>
      )}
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
      )}{' '}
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
        <Steady others={['Copied']}>{copied ? 'Copied' : 'Copy'}</Steady>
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

/** For readers who want the exact values. Everybody else can skip it. */
export const Technical = ({ title = 'Technical details', children }: { title?: string; children: ReactNode }) => (
  <details className="technical">
    <summary>{title}</summary>
    <div className="stack">{children}</div>
  </details>
)
