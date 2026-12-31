'use client'
import type { Vault } from '@pq-vault/signing'
import { type FormEvent, type ReactNode, useState } from 'react'
import { type Address, formatEther, type Hex, isAddressEqual } from 'viem'
import { formatEth, parseAmount, parseRecipient, short } from '@/lib/format.ts'
import { Button, StepHeading } from './ui.tsx'
import { useFunds } from './vault-parts.tsx'

export interface Payment {
  to: Address
  value: bigint
}

export function PaymentForm({
  vault,
  payment,
  pending,
  onSubmit,
}: {
  vault: Vault
  payment: Payment | undefined
  pending: boolean
  onSubmit: (payment: Payment) => void
}) {
  const funds = useFunds(vault)
  const [to, setTo] = useState<string>(payment?.to ?? '')
  const [amount, setAmount] = useState(payment ? formatEther(payment.value) : '')
  const [errors, setErrors] = useState<{ to?: string; amount?: string }>({})

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (pending) return
    const recipient = parseRecipient(to)
    const parsed = parseAmount(amount)
    const isOwn = 'address' in recipient && isAddressEqual(recipient.address, vault.address)
    setErrors({
      ...('error' in recipient && { to: recipient.error }),
      ...(isOwn && { to: 'This is the vault’s own address.' }),
      ...('error' in parsed && { amount: parsed.error }),
    })
    if ('address' in recipient && !isOwn && 'value' in parsed) onSubmit({ to: recipient.address, value: parsed.value })
  }
  return (
    <form onSubmit={submit} className="stack" noValidate>
      <StepHeading>Send ETH</StepHeading>
      <p className="lede">
        {funds.data ? `The vault holds ${formatEth(funds.data.balance)}.` : 'Reading the balance…'} It also pays the
        network fee.
      </p>
      <div className="field">
        <div className="field-head">
          <label htmlFor="to">Recipient address</label>
          <button type="button" className="link-button" onClick={() => setTo(vault.owner)}>
            Use my MetaMask address
          </button>
        </div>
        <input
          id="to"
          className="mono"
          autoComplete="off"
          spellCheck={false}
          placeholder="0x…"
          value={to}
          onChange={(event) => setTo(event.target.value)}
          aria-invalid={errors.to ? true : undefined}
          aria-describedby={errors.to ? 'to-error' : undefined}
        />
        {errors.to && (
          <p id="to-error" className="field-error" role="alert">
            {errors.to}
          </p>
        )}
      </div>
      <div className="field">
        <label htmlFor="amount">Amount in ETH</label>
        <input
          id="amount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.01"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          aria-invalid={errors.amount ? true : undefined}
          aria-describedby={errors.amount ? 'amount-error' : undefined}
        />
        {errors.amount && (
          <p id="amount-error" className="field-error" role="alert">
            {errors.amount}
          </p>
        )}
      </div>
      <Button type="submit" pending={pending} waiting="Preparing the payment…">
        Review the payment
      </Button>
    </form>
  )
}

export function SignatureLine({
  position,
  scheme,
  signer,
  signature,
  isNext,
  children,
}: {
  position: 1 | 2
  scheme: string
  signer: string
  signature?: Hex | undefined
  isNext: boolean
  children: ReactNode
}) {
  return (
    <li className="signature" aria-current={isNext ? 'step' : undefined}>
      <h2>
        Approval {position} of 2 <span className="muted">{scheme}</span>
      </h2>
      <p className="signature-line">
        {signature ? (
          <span className="mono">{short(signature, 22, 10)}</span>
        ) : (
          <span className="muted">Not signed</span>
        )}
      </p>
      <p className="muted">{signer}</p>
      {isNext && children}
    </li>
  )
}
