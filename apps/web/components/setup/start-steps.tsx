'use client'
import Link from 'next/link'
import { type ReactNode, useState } from 'react'
import { FLASK_GUIDE, FLASK_STORE } from '@/lib/links.ts'
import { CheckIcon } from '../icons.tsx'
import { Button, ErrorNotice, Steady } from '../ui.tsx'
import { ASKING, useSetup } from './use-setup.ts'

type State = 'done' | 'current' | 'waiting'

export function Step({
  number,
  color,
  state,
  title,
  done,
  children,
}: {
  number: 1 | 2 | 3
  color: 'key-1' | 'key-2' | 'paid'
  state: State
  title: string
  done?: string | undefined
  children: ReactNode
}) {
  return (
    <li
      className={`card start-step ${color}`}
      data-state={state}
      aria-current={state === 'current' ? 'step' : undefined}
    >
      <div className="card-head">
        <span className="step-number">{state === 'done' ? <CheckIcon /> : number}</span>
        {state === 'done' && done && <span className="step-done">{done}</span>}
      </div>
      <h3>{title}</h3>
      {children}
    </li>
  )
}

const GET_LABELS = ['Get MetaMask Flask', 'I have installed it']

/** Leads to MetaMask's store page, and back. */
export function GetFlask({ variant = 'primary' }: { variant?: 'primary' | 'secondary' }) {
  const [wentToStore, setWentToStore] = useState(false)
  return (
    <div className="start-action">
      {wentToStore ? (
        // MetaMask shows itself only to pages that load after it was installed.
        <Button labels={GET_LABELS} onClick={() => window.location.reload()}>
          I have installed it
        </Button>
      ) : (
        <a
          className={`button ${variant}`}
          href={FLASK_STORE}
          target="_blank"
          rel="noreferrer"
          onClick={() => setWentToStore(true)}
        >
          <Steady others={GET_LABELS}>Get MetaMask Flask</Steady>
        </a>
      )}
      <a href={FLASK_GUIDE} target="_blank" rel="noreferrer">
        Guide<span className="visually-hidden"> by MetaMask for installing Flask</span>
      </a>
    </div>
  )
}

/**
 * The way to the first payment, on the overview and on the vault's page. The three cards introduce the three colors: the
 * first key, the second key, and what both approve. Only the next step has the black button.
 */
export function StartSteps({ on }: { on: 'overview' | 'vault' }) {
  const { isKnown, isInstalled, isReady, run, isPending, asking, error } = useSetup()
  const current = !isKnown ? 0 : !isInstalled ? 1 : !isReady ? 2 : 3
  const stateOf = (step: number): State => (step < current ? 'done' : step === current ? 'current' : 'waiting')
  return (
    <>
      <ol className="start-steps" data-settling={isKnown ? undefined : true}>
        <Step number={1} color="key-1" state={stateOf(1)} title="Install MetaMask Flask" done="Installed">
          <p>
            MetaMask’s edition for developers holds your first key. Use a new Chrome profile and a new wallet, without
            real funds.
          </p>
          {!isInstalled && <GetFlask />}
        </Step>
        <Step number={2} color="key-2" state={stateOf(2)} title="Connect and add PQ Signer" done="Connected">
          <p>PQ Signer is our add-on for MetaMask. It holds your second key, the post-quantum one.</p>
          {!isReady && (
            <div className="start-action">
              <Button
                variant={isInstalled ? 'primary' : 'secondary'}
                disabled={!isInstalled}
                pending={isPending}
                waiting={asking}
                waits={ASKING}
                onClick={run}
              >
                Connect MetaMask
              </Button>
            </div>
          )}
        </Step>
        <Step number={3} color="paid" state={stateOf(3)} title="Send a payment with both keys">
          <p>Create a vault, approve once with each key, and see the contract check both signatures.</p>
          <div className="start-action">
            {on === 'overview' ? (
              <Link className={`button ${current === 3 ? 'primary' : 'secondary'}`} href="/vault">
                Create a vault
              </Link>
            ) : (
              <Button variant="secondary" disabled>
                Create a vault
              </Button>
            )}
          </div>
        </Step>
      </ol>
      <ErrorNotice error={error} />
    </>
  )
}
