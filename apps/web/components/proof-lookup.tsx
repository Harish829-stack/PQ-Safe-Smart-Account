'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { type FormEvent, useState } from 'react'
import { isHash } from 'viem'
import { Button } from './ui.tsx'

/** The first payment through this app. See docs/EVIDENCE.md. */
const EXAMPLE = '0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb'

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
    <>
      <header className="page-head">
        <h1>Check a payment</h1>
        <p className="lede">
          See for yourself that a vault checked both signatures before it paid. Your browser repeats the checks with
          data from Sepolia. You don’t need a wallet.
        </p>
      </header>
      <form className="stack" onSubmit={submit} noValidate>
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
      <p>
        No hash at hand? <Link href={`/proof/${EXAMPLE}`}>Check one of our real payments</Link>.
      </p>
    </>
  )
}
