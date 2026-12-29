'use client'
import { decodeSignature, tryToForge, vaultAbi, verifyEcdsa } from '@pq-vault/signing'
import { useMutation } from '@tanstack/react-query'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { formatExactEth, short } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { AddressValue, Button, ErrorNotice, Technical, TransactionLink } from '../ui.tsx'
import { PAYMENT } from './payment.ts'

type Outcome = 'waiting' | 'paid' | 'refused'

/** A payment order. Its signature lines and its stamp show what the checks said. */
function Slip({
  title,
  about,
  outcome,
  verdict,
  children,
}: {
  title: string
  about: string
  outcome: Outcome
  verdict: string
  children: ReactNode
}) {
  return (
    <article className="slip" data-outcome={outcome}>
      <header>
        <h2>{title}</h2>
        <p>{about}</p>
      </header>
      <dl>
        <div>
          <dt>Pay</dt>
          <dd>{formatExactEth(PAYMENT.value)}</dd>
        </div>
        <div>
          <dt>To</dt>
          <dd className="mono">{short(PAYMENT.to)}</dd>
        </div>
      </dl>
      <ol>{children}</ol>
      <p className="stamp">{verdict}</p>
    </article>
  )
}

function Line({ name, state }: { name: string; state: 'empty' | 'forged' | 'refused' }) {
  return (
    <li data-state={state}>
      <span className="line-value">
        {state === 'forged' && 'Forged, and it passes'}
        {state === 'refused' && 'Forged, and it fails'}
      </span>
      <span className="line-name">{name}</span>
    </li>
  )
}

/**
 * The risk and the fix in one click. Nothing here is acted out: the browser checks the ECDSA signature against the
 * vault's owner, and the live contracts on Sepolia answer for the second one.
 */
export function BreakIt() {
  const { client, deployment } = useSession()
  const attack = useMutation({
    mutationFn: async () => {
      const { recordedPayment } = await import('@/lib/recorded-payment.ts')
      const { packed, hash } = recordedPayment
      const { ecdsa } = decodeSignature(packed.signature)
      const [owner, forgery] = await Promise.all([
        client.readContract({ address: packed.sender, abi: vaultAbi, functionName: 'ecdsaOwner' }),
        tryToForge(client, deployment, recordedPayment),
      ])
      if (!(await verifyEcdsa(hash, ecdsa, owner)) || !forgery.isAsExpected || forgery.hasNewKey)
        throw new Error('the contracts did not give the expected answers, so do not rely on this vault.')
      return forgery
    },
  })
  const { data, isPending, error } = attack
  const line = data ? 'forged' : 'empty'
  const vaultAnswers = data?.attempts.filter(({ askedContract }) => askedContract === 'vault')
  const answerTo = (isForged: boolean) => vaultAnswers?.find((attempt) => attempt.isForged === isForged)?.answer
  return (
    <section className="break-it" id="break-it" aria-label="Break the first signature">
      <div className="break-it-action">
        <Button pending={isPending && 'Asking the vault on Sepolia…'} onClick={() => attack.mutate()}>
          {data ? 'Attack it again' : 'Break the first signature'}
        </Button>
        <div role="status">
          {data ? (
            <p>
              <strong>One broken signature empties an ordinary account. The vault refused.</strong> The contract on
              Sepolia gave that answer just now.
            </p>
          ) : (
            <p>Play the attacker: a quantum computer can forge today’s signature. What happens to the money?</p>
          )}
        </div>
      </div>
      <ErrorNotice error={error} />
      <div className="slips">
        <Slip
          title="Ordinary account"
          about="Asks for one signature"
          outcome={data ? 'paid' : 'waiting'}
          verdict={data ? 'Money gone' : ''}
        >
          <Line name="ECDSA, today’s signature" state={line} />
        </Slip>
        <Slip
          title="PQ Vault"
          about="Asks for two signatures"
          outcome={data ? 'refused' : 'waiting'}
          verdict={data ? 'Refused' : ''}
        >
          <Line name="ECDSA, today’s signature" state={line} />
          <Line name="ML-DSA-65, post-quantum" state={data ? 'refused' : 'empty'} />
        </Slip>
      </div>
      {data && (
        <Technical title="What just happened, exactly">
          <p>
            Nobody can forge ECDSA today. So this test gives the attacker what a quantum computer would: a valid ECDSA
            signature, taken from{' '}
            <TransactionLink hash={PAYMENT.transaction}>a real payment on Sepolia</TransactionLink>. An ordinary account
            checks nothing else, so it would pay. That part is a comparison: no ordinary account was attacked.
          </p>
          <p>
            The attacker has no ML-DSA-65 key. So byte {(data.position + 1).toLocaleString('en-US')} of{' '}
            {data.size.toLocaleString('en-US')} in the second signature was changed, from{' '}
            <span className="mono">{data.before}</span> to <span className="mono">{data.after}</span>. The page then
            called <code>validateUserOp</code> on <AddressValue address={PAYMENT.vault} label="vault address" />, as the
            EntryPoint does before a payment. These calls only read, so nothing was sent.
          </p>
          <table>
            <thead>
              <tr>
                <th scope="col">ECDSA</th>
                <th scope="col">ML-DSA-65</th>
                <th scope="col">The vault’s answer</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td data-label="ECDSA">Valid</td>
                <td data-label="ML-DSA-65">Real</td>
                <td data-label="The vault’s answer">
                  <span className="mono">{answerTo(false)}</span>, accepted
                </td>
              </tr>
              <tr>
                <td data-label="ECDSA">Valid</td>
                <td data-label="ML-DSA-65">Changed</td>
                <td data-label="The vault’s answer">
                  <span className="mono">{answerTo(true)}</span>, refused
                </td>
              </tr>
            </tbody>
          </table>
          <p>
            <Link href={`/proof/${PAYMENT.transaction}`}>Repeat all eight checks of this payment</Link>
          </p>
        </Technical>
      )}
    </section>
  )
}
