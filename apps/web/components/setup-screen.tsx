'use client'
import { connectSnap, createSnapKey, expandKey, SNAP_VERSION } from '@pq-vault/signing'
import { useMutation } from '@tanstack/react-query'
import Link from 'next/link'
import { type FormEvent, type ReactNode, useState } from 'react'
import type { Hex } from 'viem'
import { sepolia } from 'viem/chains'
import { useConnectors, useSwitchChain } from 'wagmi'
import { short } from '@/lib/format.ts'
import { type Stage, useSession } from '@/lib/session.tsx'
import { Button, ErrorNotice } from './ui.tsx'

const ORDER: readonly Stage[] = ['connect', 'network', 'snap', 'key', 'create', 'ready']
const METAMASK_IDS = ['io.metamask', 'io.metamask.flask']

function Step({ at, title, done, children }: { at: Stage; title: string; done: ReactNode; children: ReactNode }) {
  const { stage } = useSession()
  const isDone = ORDER.indexOf(stage) > ORDER.indexOf(at)
  const isCurrent = stage === at
  return (
    <li className="step" data-state={isDone ? 'done' : isCurrent ? 'current' : 'waiting'}>
      <h2>
        {title}
        <span className="step-state">{isDone ? 'Done' : isCurrent ? 'Now' : 'Not yet'}</span>
      </h2>
      {isDone && <div className="step-result">{done}</div>}
      {isCurrent && children}
    </li>
  )
}

function ConnectWallet() {
  const metaMask = useConnectors().find(({ id }) => METAMASK_IDS.includes(id))
  const { mutate: connect, isPending, error } = useSession().connect
  if (!metaMask)
    return (
      <p>
        MetaMask was not found in this browser.{' '}
        <a href="https://metamask.io/download/" target="_blank" rel="noreferrer">
          Install MetaMask
        </a>
        , then load this page again.
      </p>
    )
  return (
    <>
      <Button pending={isPending && 'Waiting for MetaMask…'} onClick={() => connect({ connector: metaMask })}>
        Connect MetaMask
      </Button>
      <ErrorNotice error={error} />
    </>
  )
}

export function SwitchNetwork() {
  const { mutate: switchChain, isPending, error } = useSwitchChain()
  return (
    <>
      <p>This app works on the Sepolia test network only.</p>
      <Button pending={isPending && 'Waiting for MetaMask…'} onClick={() => switchChain({ chainId: sepolia.id })}>
        Switch to Sepolia
      </Button>
      <ErrorNotice error={error} />
    </>
  )
}

function InstallSnap() {
  const { provider, refresh } = useSession()
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => provider && connectSnap(provider),
    onSuccess: refresh,
  })
  return (
    <>
      <p>
        The QuantumShield Snap adds ML-DSA-65 signatures to MetaMask. This app needs exactly version {SNAP_VERSION}.
        MetaMask shows what the Snap may do before you install it.
      </p>
      <Button pending={isPending && 'Waiting for MetaMask…'} onClick={() => mutate()}>
        Install the Snap
      </Button>
      <ErrorNotice error={error} />
    </>
  )
}

function CreateKey({ onDone }: { onDone?: () => void }) {
  const { provider, refresh, selectKey } = useSession()
  const [label, setLabel] = useState('PQ Vault')
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => {
      if (!provider) return
      const { publicKey } = await createSnapKey(provider, label.trim() || 'PQ Vault')
      await refresh()
      selectKey(publicKey)
    },
    onSuccess: () => onDone?.(),
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!isPending) mutate()
  }
  return (
    <form onSubmit={submit} className="stack">
      <p>
        The Snap makes this key at random and keeps the secret half. Your MetaMask recovery phrase does not restore it.
      </p>
      <div className="field">
        <label htmlFor="key-label">Name for the key</label>
        <input id="key-label" value={label} maxLength={40} onChange={(event) => setLabel(event.target.value)} />
      </div>
      <Button type="submit" pending={isPending && 'Waiting for the Snap…'}>
        Create the ML-DSA key
      </Button>
      <ErrorNotice error={error} />
    </form>
  )
}

/** The same one that the vault stores and the other pages show. */
const fingerprint = (publicKey: Hex) => short(expandKey(publicKey).id, 8, 6)

/** With several keys in the Snap, each key has its own vault. */
function KeyChoice() {
  const { keys, selected, selectKey } = useSession()
  const [isCreating, setIsCreating] = useState(false)
  if (isCreating) return <CreateKey onDone={() => setIsCreating(false)} />
  return (
    <>
      {keys.length > 1 ? (
        <fieldset>
          <legend>Key to use. Each key has its own vault.</legend>
          {keys.map(({ keyId, label, publicKey }) => (
            <label key={keyId} className="choice">
              <input
                type="radio"
                name="key"
                checked={publicKey === selected?.publicKey}
                onChange={() => selectKey(publicKey)}
              />
              {label || 'Unnamed key'} <span className="mono">{fingerprint(publicKey)}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p>
          {selected?.label || 'Unnamed key'}{' '}
          {selected && <span className="mono">{fingerprint(selected.publicKey)}</span>}
        </p>
      )}
      <button type="button" className="link-button" onClick={() => setIsCreating(true)}>
        Create another key
      </button>
    </>
  )
}

export function SetupScreen() {
  const { stage, owner, error, refresh } = useSession()
  return (
    <section aria-label="Setup" className="setup">
      {stage === 'loading' && !error && <p role="status">Reading your wallet…</p>}
      <ErrorNotice error={error}>
        <Button variant="secondary" onClick={refresh}>
          Try again
        </Button>
      </ErrorNotice>
      <ol className="steps">
        <Step at="connect" title="Connect MetaMask" done={<p className="mono">{owner}</p>}>
          <ConnectWallet />
        </Step>
        <Step at="network" title="Use the Sepolia network" done={<p>MetaMask is on Sepolia.</p>}>
          <SwitchNetwork />
        </Step>
        <Step at="snap" title="Install the QuantumShield Snap" done={<p>Version {SNAP_VERSION} is installed.</p>}>
          <InstallSnap />
        </Step>
        <Step at="key" title="Create your ML-DSA-65 key" done={<KeyChoice />}>
          <CreateKey />
        </Step>
      </ol>
      {stage === 'create' && (
        <Link className="button primary" href="/create">
          Continue to your vault
        </Link>
      )}
      {stage === 'ready' && (
        <Link className="button primary" href="/vault">
          Open your vault
        </Link>
      )}
    </section>
  )
}
