'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { type FormEvent, useState } from 'react'
import { isHash } from 'viem'
import { ALGORITHMS } from './landing/algorithms.tsx'
import { Button } from './ui.tsx'

/** Asks for the transaction to prove. `refused` is what stood in the address bar instead of a hash. */
export function ProofLookup({ refused = '' }: { refused?: string }) {
  const router = useRouter()
  const [text, setText] = useState(refused)
  const [isInvalid, setInvalid] = useState(refused !== '')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const hash = text.trim()
    setInvalid(!isHash(hash))
    if (isHash(hash)) router.push(`/proof/${hash}`)
  }
  return (
    <div className="dash proof">
      <header className="page-head">
        <h1>Check a payment</h1>
        <p className="lede">
          See for yourself that a vault checked both signatures before it paid. Your browser repeats the checks with
          data from Sepolia. You don’t need a wallet.
        </p>
      </header>
      <div className="halves">
        <form className="card" onSubmit={submit} noValidate>
          <h2>By its transaction</h2>
          <div className="field">
            <label htmlFor="transaction">Transaction hash</label>
            <input
              id="transaction"
              className="mono"
              autoComplete="off"
              spellCheck={false}
              placeholder="0x…"
              value={text}
              onChange={(event) => setText(event.target.value)}
              aria-invalid={isInvalid ? true : undefined}
              aria-describedby={isInvalid ? 'transaction-error' : undefined}
            />
            {isInvalid && (
              <p id="transaction-error" className="field-error" role="alert">
                Enter a full transaction hash: 0x and 64 characters from 0 to 9 and a to f.
              </p>
            )}
          </div>
          <Button type="submit">Check the payment</Button>
        </form>
        <section className="card" aria-labelledby="examples">
          <h2 id="examples">Or one of our real payments</h2>
          <ul className="examples">
            {ALGORITHMS.map(({ name, payment }) => (
              <li key={name}>
                <span>
                  ECDSA and <strong className="name">{name}</strong>
                </span>
                <Link className="name" prefetch={false} href={`/proof/${payment}`}>
                  Check it<span className="visually-hidden">: the payment with {name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}
