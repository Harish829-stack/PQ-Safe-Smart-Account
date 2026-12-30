'use client'
import { assertPqSigner, connectPqSigner, VaultError, type WalletProvider } from '@pq-vault/signing'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { useConnectors } from 'wagmi'
import { FLASK_GUIDE, FLASK_STORE, SNAP_PAGE } from '@/lib/links.ts'
import { Button, ErrorNotice } from '../ui.tsx'
import { FLASK_ID } from '../vault/use-vaults.ts'

function Step({ title, done, children }: { title: string; done?: string | false | undefined; children: ReactNode }) {
  return (
    <li className="step" data-state={done ? 'done' : undefined}>
      <h3>
        {title} {done && <span className="step-state">{done}</span>}
      </h3>
      {children}
    </li>
  )
}

/** What a visitor needs before the first payment. It reads what is there already, and asks MetaMask nothing by itself. */
export function TryIt() {
  const flask = useConnectors().find(({ id }) => id === FLASK_ID)
  const queryClient = useQueryClient()
  const queryKey = ['signer', flask?.uid]
  const getProvider = async () => (await flask?.getProvider()) as WalletProvider
  const signer = useQuery({
    queryKey,
    queryFn: async () => {
      try {
        await assertPqSigner(await getProvider())
        return true
      } catch (error) {
        if (error instanceof VaultError && error.code === 'SNAP_MISSING') return false
        throw error
      }
    },
    enabled: flask !== undefined,
  })
  const add = useMutation({
    mutationFn: async () => connectPqSigner(await getProvider()),
    onSuccess: () => queryClient.setQueryData(queryKey, true),
  })
  return (
    <section id="try-it" aria-labelledby="try-it-title" className="next">
      <h2 id="try-it-title">Try it yourself, in three steps</h2>
      <p className="lede">You need a computer with Chrome. The payment uses free test ETH, so it costs you nothing.</p>
      <ol className="steps">
        <Step title="1. Install MetaMask Flask" done={flask && 'Installed'}>
          <p>
            Flask is MetaMask’s version for developers, and the only one that can run our signer. Use it for this demo
            only.
          </p>
          <ul className="plain">
            <li>
              <strong>Install it in a new Chrome profile.</strong> Next to your regular MetaMask, neither would work
              reliably.
            </li>
            <li>
              <strong>Create a new wallet in it.</strong> Never enter the recovery phrase of a wallet that holds real
              money.
            </li>
          </ul>
          {!flask && (
            <div className="actions">
              <a className="button primary" href={FLASK_STORE} target="_blank" rel="noreferrer">
                Get MetaMask Flask
              </a>
              <a className="button secondary" href={FLASK_GUIDE} target="_blank" rel="noreferrer">
                Read MetaMask’s instructions
              </a>
            </div>
          )}
        </Step>
        <Step title="2. Add PQ Signer" done={signer.data && 'Added'}>
          <p>
            PQ Signer is our add-on for MetaMask, a Snap. It makes the second signature, the post-quantum one, and shows
            you the payment before it signs.
          </p>
          {!flask && <p className="muted">Open this page in the profile with Flask, and you can add it here.</p>}
          <div className="actions">
            {flask && !signer.data && (
              <Button pending={add.isPending && 'Waiting for MetaMask…'} onClick={() => add.mutate()}>
                Add PQ Signer
              </Button>
            )}
            <a className="button secondary" href={SNAP_PAGE} target="_blank" rel="noreferrer">
              See PQ Signer’s own page
            </a>
          </div>
          <ErrorNotice error={add.error} />
        </Step>
        <Step title="3. Make a payment with two signatures">
          <p>The vault guides you through the rest: a new vault, free test ETH, two approvals and the proof.</p>
          <div className="actions">
            <Link className="button primary" href="/vault">
              Open the vault
            </Link>
            <Link className="button secondary" href="/proof">
              Check a payment instead
            </Link>
          </div>
        </Step>
      </ol>
    </section>
  )
}
