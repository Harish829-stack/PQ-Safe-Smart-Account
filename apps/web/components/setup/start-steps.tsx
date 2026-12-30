'use client'
import Link from 'next/link'
import { type ReactNode, useState } from 'react'
import { FLASK_GUIDE, FLASK_STORE } from '@/lib/links.ts'
import { CheckIcon } from '../icons.tsx'
import { Button, ErrorNotice } from '../ui.tsx'
import { useSetup } from './use-setup.ts'

type State = 'done' | 'current' | 'waiting'

function Step({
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
  done?: string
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

/**
 * The way to the first payment, on the overview and on the vault's page. The three cards introduce the three colors: the
 * first key, the second key, and what both approve. Only the next step has the black button.
 */
export function StartSteps({ on }: { on: 'overview' | 'vault' }) {
  const { isInstalled, isReady, run, asking, error } = useSetup()
  const [wentToStore, setWentToStore] = useState(false)
  const current = !isInstalled ? 1 : !isReady ? 2 : 3
  const stateOf = (step: number): State => (step < current ? 'done' : step === current ? 'current' : 'waiting')
  return (
    <>
      <ol className="start-steps">
        <Step number={1} color="key-1" state={stateOf(1)} title="Install MetaMask Flask" done="Installed">
          <p>
            MetaMask’s edition for developers holds your first key. Use a new Chrome profile and a new wallet, without
            real funds.
          </p>
          {!isInstalled && (
            <div className="start-action">
              {wentToStore ? (
                // MetaMask shows itself only to pages that load after it was installed.
                <Button onClick={() => window.location.reload()}>I have installed it</Button>
              ) : (
                <a
                  className="button primary"
                  href={FLASK_STORE}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setWentToStore(true)}
                >
                  Get MetaMask Flask
                </a>
              )}
              <a href={FLASK_GUIDE} target="_blank" rel="noreferrer">
                Guide<span className="visually-hidden"> by MetaMask for installing Flask</span>
              </a>
            </div>
          )}
        </Step>
        <Step number={2} color="key-2" state={stateOf(2)} title="Connect and add PQ Signer" done="Connected">
          <p>PQ Signer is our add-on for MetaMask. It holds your second key, the post-quantum one.</p>
          {!isReady && (
            <div className="start-action">
              <Button
                variant={isInstalled ? 'primary' : 'secondary'}
                disabled={!isInstalled}
                pending={asking}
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
