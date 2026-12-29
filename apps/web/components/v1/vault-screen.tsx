'use client'
import type { Vault } from '@pq-vault/signing'
import { formatEth } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { AddressValue, Button, ErrorNotice, Value } from '../ui.tsx'
import { Deposit, History, useFunds } from '../vault-parts.tsx'

export function VaultDetails({ vault, onSend }: { vault: Vault; onSend: () => void }) {
  const { deployment } = useSession()
  const funds = useFunds(vault)
  return (
    <>
      <header className="vault-head">
        <div>
          <h2>Your vault</h2>
          <p className="balance" aria-live="polite">
            {funds.data ? formatEth(funds.data.balance) : funds.error ? 'Balance unavailable' : 'Reading the balance…'}
          </p>
          {funds.data && funds.data.deposit > 0n && (
            <p className="muted">and {formatEth(funds.data.deposit)} set aside for network fees</p>
          )}
        </div>
        <Button onClick={onSend}>Send ETH</Button>
      </header>
      <ErrorNotice error={funds.error} />
      <dl className="record">
        <div>
          <dt>Vault address</dt>
          <dd>
            <AddressValue address={vault.address} label="vault address" full />
          </dd>
        </div>
        <div>
          <dt>Signatory 1, ECDSA</dt>
          <dd>
            <AddressValue address={vault.owner} label="owner address" full />
          </dd>
        </div>
        <div>
          <dt>Signatory 2, ML-DSA-65</dt>
          <dd>
            <Value value={vault.key.id} label="key fingerprint" />
          </dd>
        </div>
        <div>
          <dt>ML-DSA verifier</dt>
          <dd>
            <AddressValue address={deployment.verifier} label="verifier address" full />
          </dd>
        </div>
      </dl>
      <Deposit vault={vault} />
      <History vault={vault} fromBlock={deployment.fromBlock} />
    </>
  )
}
