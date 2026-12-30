'use client'
import Link from 'next/link'
import { useState } from 'react'
import type { DeploymentV2Info } from '@/lib/deployment.ts'
import { isNodeTrouble } from '@/lib/errors.ts'
import { short } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { LimitsDetails } from '../limits.tsx'
import { StartSteps } from '../setup/start-steps.tsx'
import { VaultSkeleton } from '../skeleton.tsx'
import { Button, ErrorNotice, Notice } from '../ui.tsx'
import { CreateVault, OpenByAddress } from './create-vault.tsx'
import { Dashboard } from './dashboard.tsx'
import { useV3, type V3 } from './use-v3.ts'

function VaultPicker({ v3 }: { v3: V3 }) {
  if (v3.vaults.length < 2) return null
  return (
    <label className="picker">
      <span className="visually-hidden">Vault to show</span>
      <select
        value={v3.selected?.address}
        onChange={(event) => {
          const chosen = v3.vaults.find(({ address }) => address === event.target.value)
          if (chosen) v3.select(chosen.address)
        }}
      >
        {v3.vaults.map(({ address, firstKey }) => (
          <option key={address} value={address}>
            {short(address)}
            {firstKey && `, created with ${firstKey.algorithm}`}
          </option>
        ))}
      </select>
    </label>
  )
}

function Vaults({ v3 }: { v3: V3 }) {
  const { provider } = useSession()
  const [view, setView] = useState<'vault' | 'create' | 'open'>('vault')
  const back = () => setView('vault')
  const hasVault = v3.vaults.length > 0
  const openLink = (
    <button type="button" className="link-button" onClick={() => setView('open')}>
      Open a vault by its address
    </button>
  )
  if (view === 'open') return <OpenByAddress v3={v3} onDone={back} />
  if (view === 'create' || !hasVault)
    return (
      <CreateVault v3={v3} onDone={back}>
        <div className="actions">
          {hasVault && (
            <button type="button" className="link-button" onClick={back}>
              Back to your vault
            </button>
          )}
          {openLink}
        </div>
      </CreateVault>
    )
  return (
    <>
      {v3.vault && provider ? (
        <Dashboard key={v3.vault.address} v3={v3} vault={v3.vault} provider={provider} />
      ) : (
        !v3.error && <VaultSkeleton />
      )}
      <div className="actions">
        <button type="button" className="link-button" onClick={() => setView('create')}>
          Create another vault
        </button>
        {openLink}
      </div>
    </>
  )
}

function DeployedScreen({ recorded }: { recorded: DeploymentV2Info }) {
  const v3 = useV3(recorded)
  const isReady = v3.stage === 'ready'
  // When only a later reading failed, what is on the page is still right, and the next reading follows by itself.
  const error = v3.vault && isNodeTrouble(v3.error) ? undefined : v3.error
  return (
    <>
      <header className="dash-head">
        <h1>{isReady || v3.stage === 'loading' ? 'Your vault' : 'Set up your vault'}</h1>
        {isReady && <VaultPicker v3={v3} />}
      </header>
      <ErrorNotice error={error}>
        <Button variant="secondary" onClick={v3.refresh}>
          Try again
        </Button>
      </ErrorNotice>
      {v3.stage === 'loading' && !v3.error && <VaultSkeleton />}
      {isReady ? (
        <Vaults v3={v3} />
      ) : (
        // It stays while one click goes through several steps.
        <div className="start" hidden={v3.stage === 'loading'}>
          <StartSteps on="vault" />
          <p>
            No computer with Chrome at hand? <Link href="/#break-it">Run the attack on a real vault</Link> or{' '}
            <Link href="/proof">check a real payment</Link>. Neither needs a wallet.
          </p>
        </div>
      )}
    </>
  )
}

export function V3Screen() {
  const { v3 } = useSession().deployment
  return (
    <div className="dash">
      {v3 ? (
        <DeployedScreen recorded={v3} />
      ) : (
        <Notice kind="info">
          <p>
            Version 3 is not deployed yet. Run <code>scripts/deploy-v3.sh</code>, which records it in{' '}
            <code>deployments/sepolia-v3.json</code>. Then build this app again.
          </p>
        </Notice>
      )}
      <LimitsDetails />
    </div>
  )
}
