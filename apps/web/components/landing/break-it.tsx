'use client'
import { decodeSignature, tryToForge, vaultAbi, verifyEcdsa } from '@pq-vault/signing'
import { useMutation } from '@tanstack/react-query'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { formatExactEth } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { Seal } from '../seal.tsx'
import { AddressValue, Button, ErrorNotice, Technical, TransactionLink } from '../ui.tsx'
import { PAYMENT } from './payment.ts'

type Outcome = 'waiting' | 'paid' | 'refused'

/** One account under attack. Its circles show the signatures that it asks for, and its color what happened. */
function Target({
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
    <article className="target" data-outcome={outcome}>
      <header>
        <h3>{title}</h3>
        <p>{about}</p>
      </header>
      {children}
      <p className="verdict">{verdict}</p>
    </article>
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
  const vaultAnswers = data?.attempts.filter(({ askedContract }) => askedContract === 'vault')
  const answerTo = (isForged: boolean) => vaultAnswers?.find((attempt) => attempt.isForged === isForged)?.answer
  return (
    <section className="panel break-it" id="break-it" aria-labelledby="break-it-title">
      <div className="break-it-text">
        <h2 id="break-it-title">What happens on the day ECDSA breaks?</h2>
        <div role="status">
          {data ? (
            <p>
              <strong>The ordinary account pays the attacker. The vault refuses.</strong> The contract on Sepolia gave
              that answer just now.
            </p>
          ) : (
            <p>Take the attacker’s place: you can forge ECDSA, and you want the money. No wallet needed.</p>
          )}
        </div>
        <Button pending={isPending && 'Asking the vault on Sepolia…'} onClick={() => attack.mutate()}>
          {data ? 'Attack again' : 'Run the attack'}
        </Button>
        <ErrorNotice error={error} />
      </div>
      <div className="targets">
        <Target
          title="Ordinary account"
          about="Asks for ECDSA only"
          outcome={data ? 'paid' : 'waiting'}
          verdict={data ? 'Money gone' : `A payment of ${formatExactEth(PAYMENT.value)}`}
        >
          <Seal
            first={data ? 'forged' : 'empty'}
            label={data ? 'The ECDSA signature is forged' : 'One signature is needed: ECDSA'}
          />
        </Target>
        <Target
          title="PQ Vault"
          about="Asks for ECDSA and ML-DSA-65"
          outcome={data ? 'refused' : 'waiting'}
          verdict={data ? 'Refused' : `A payment of ${formatExactEth(PAYMENT.value)}`}
        >
          <Seal
            first={data ? 'forged' : 'empty'}
            second={data ? 'failed' : 'empty'}
            label={
              data
                ? 'The ECDSA signature is forged, and the ML-DSA-65 signature fails the check'
                : 'Two signatures are needed: ECDSA and ML-DSA-65'
            }
          />
        </Target>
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
