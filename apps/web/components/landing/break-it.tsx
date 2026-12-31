'use client'
import { decodeSignature, type ForgeryAttempt, tryToForge, vaultAbi, verifyEcdsa } from '@pq-vault/signing'
import { useMutation } from '@tanstack/react-query'
import Link from 'next/link'
import { type ReactNode, useState } from 'react'
import type { Hex } from 'viem'
import { formatExactEth } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { LiveCheck, randomByte } from '../live-check.tsx'
import { Seal } from '../seal.tsx'
import { Button, ErrorNotice, Steady, TransactionLink } from '../ui.tsx'
import { PAYMENT } from './payment.ts'

type Outcome = 'waiting' | 'paid' | 'refused'

const START = 'Take the attacker’s place: you can forge ECDSA, and you want the money. No wallet needed.'
const RESULT = 'The ordinary account pays the attacker. The vault refuses.'
const SOURCE = 'The contract on Sepolia gave that answer just now.'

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
      <p className="verdict">
        <Steady others={[`A payment of ${formatExactEth(PAYMENT.value)}`]}>{verdict}</Steady>
      </p>
    </article>
  )
}

/**
 * The risk and the fix in one click. Nothing here is acted out: the browser checks the ECDSA signature against the
 * vault's owner, and the live contracts on Sepolia answer for the second one. Each of their answers is on the page.
 */
export function BreakIt() {
  const { client, deployment } = useSession()
  /** What is being asked now, or was asked last. */
  const [asked, setAsked] = useState<{ signature: Hex; position: number; attempts: readonly ForgeryAttempt[] }>()
  const attack = useMutation({
    mutationFn: async (picked: number | undefined) => {
      const { recordedPayment } = await import('@/lib/recorded-payment.ts')
      const { packed, hash } = recordedPayment
      const { ecdsa, mldsa } = decodeSignature(packed.signature)
      const position = picked ?? randomByte(mldsa)
      setAsked({ signature: mldsa, position, attempts: [] })
      const [owner, forgery] = await Promise.all([
        client.readContract({ address: packed.sender, abi: vaultAbi, functionName: 'ecdsaOwner' }),
        tryToForge(client, deployment, recordedPayment, position, (attempt) =>
          setAsked((now) => now && { ...now, attempts: [...now.attempts, attempt] }),
        ),
      ])
      if (!(await verifyEcdsa(hash, ecdsa, owner)) || !forgery.isAsExpected || forgery.hasNewKey)
        throw new Error('the contracts did not give the expected answers, so do not rely on this vault.')
      return forgery
    },
  })
  const { data, isPending, error } = attack
  return (
    <section className="panel break-it" id="break-it" aria-labelledby="break-it-title">
      <div className="break-it-text">
        <h2 id="break-it-title">What happens on the day ECDSA breaks?</h2>
        <div role="status">
          <p>
            <Steady others={[START, `${RESULT} ${SOURCE}`]}>
              {data ? (
                <>
                  <strong>{RESULT}</strong> {SOURCE}
                </>
              ) : (
                START
              )}
            </Steady>
          </p>
        </div>
        <Button
          pending={isPending}
          waiting="Asking the vault…"
          labels={['Run the attack', 'Attack again']}
          onClick={() => attack.mutate(undefined)}
        >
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
      {asked && !error && (
        <div className="live-record">
          <div className="live-head">
            <h3>The contracts’ own answers, live from Sepolia</h3>
            <p>
              Nobody can forge ECDSA today. So the test gives the attacker what a quantum computer would: the valid
              ECDSA signature of <TransactionLink hash={PAYMENT.transaction}>a real payment on Sepolia</TransactionLink>
              . They still have no ML-DSA-65 key, so their second signature is wrong. One wrong byte is enough.
            </p>
          </div>
          <LiveCheck
            signature={asked.signature}
            algorithm="ML-DSA-65"
            position={asked.position}
            attempts={asked.attempts}
            result={data}
            isPending={isPending}
            contracts={{ verifier: deployment.verifier, vault: PAYMENT.vault }}
            transaction={PAYMENT.transaction}
            onPick={(position) => attack.mutate(position)}
          >
            <p className="muted">
              The ordinary account is a comparison: none was attacked. It asks only for the ECDSA signature, which your
              browser found valid.{' '}
              <Link href={`/proof/${PAYMENT.transaction}`}>Repeat all eight checks of this payment</Link>
            </p>
          </LiveCheck>
        </div>
      )}
    </section>
  )
}
