'use client'
import { createVaultTransaction, expandKey, openVault, predictVault, sendTransaction } from '@pq-vault/signing'
import { useMutation, useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { type FormEvent, useState } from 'react'
import type { Hash } from 'viem'
import { formatEth, formatGas } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { confirmTransaction } from '@/lib/transaction.ts'
import { AddressValue, Button, ErrorNotice, Notice, Requires, TransactionLink, Value } from './ui.tsx'

const RISKS = [
  ['either', 'If I lose either key, the ETH in this vault is locked forever.'],
  ['phrase', 'My MetaMask recovery phrase does not restore the ML-DSA key.'],
  ['rotate', 'I can’t change the keys later. I would need a new vault.'],
] as const

function CreateForm() {
  const { client, deployment, provider, owner, selected, refresh, stage } = useSession()
  const router = useRouter()
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(new Set())
  const [showMissing, setShowMissing] = useState(false)
  const [sent, setSent] = useState<Hash>()
  const isAccepted = accepted.size === RISKS.length
  const keys = owner && selected && { owner, publicKey: selected.publicKey }

  const plan = useQuery({
    queryKey: ['create-plan', deployment.factory, owner, selected?.publicKey],
    queryFn: async () => {
      if (!keys || !owner) throw new Error('no keys')
      const [address, gas, { maxFeePerGas }, balance] = await Promise.all([
        predictVault(client, deployment, keys),
        client.estimateGas({ account: owner, ...createVaultTransaction(deployment, keys) }),
        client.estimateFeesPerGas(),
        client.getBalance({ address: owner }),
      ])
      return { address, gas, cost: gas * maxFeePerGas, balance }
    },
    enabled: Boolean(keys),
  })

  const create = useMutation({
    onMutate: () => setSent(undefined),
    mutationFn: async () => {
      if (!keys || !provider) return
      const hash = await sendTransaction(provider, keys.owner, createVaultTransaction(deployment, keys))
      setSent(hash)
      await confirmTransaction(client, hash)
      // Compares the owner, both keys, the verifier and the EntryPoint. Nobody can deposit before this passes.
      await openVault(client, deployment, keys)
      await refresh()
      router.push('/vault')
    },
  })

  if (stage === 'ready' && !create.isPending)
    return (
      <>
        <h1>You already have a vault for these keys</h1>
        <Link className="button primary" href="/vault">
          Open your vault
        </Link>
      </>
    )

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (create.isPending) return
    setShowMissing(!isAccepted)
    if (isAccepted) create.mutate()
  }
  const isPoor = plan.data && plan.data.balance < plan.data.cost
  return (
    <form onSubmit={submit} className="stack">
      <h1>Create your vault</h1>
      <p className="lede">Your two keys decide the vault’s address, so it is known before the vault exists.</p>
      <dl className="record">
        <div>
          <dt>Vault address</dt>
          <dd>
            {plan.data ? <AddressValue address={plan.data.address} label="vault address" full /> : 'Working it out…'}
          </dd>
        </div>
        <div>
          <dt>ECDSA key</dt>
          <dd>{owner && <AddressValue address={owner} label="owner address" full />}</dd>
        </div>
        <div>
          <dt>ML-DSA-65 key fingerprint</dt>
          <dd>{selected && <Value value={expandKey(selected.publicKey).id} label="key fingerprint" />}</dd>
        </div>
        <div>
          <dt>Network cost</dt>
          <dd>
            {plan.data ? (
              <>
                up to {formatEth(plan.data.cost, 'up')}{' '}
                <span className="muted">({formatGas(plan.data.gas)} gas, paid from MetaMask)</span>
              </>
            ) : (
              'Estimating…'
            )}
          </dd>
        </div>
      </dl>
      <ErrorNotice error={plan.error}>
        <Button variant="secondary" onClick={() => plan.refetch()}>
          Try again
        </Button>
      </ErrorNotice>
      {isPoor && (
        <Notice kind="warning">
          <p>
            Your MetaMask account has {formatEth(plan.data.balance)}, which may not be enough. Add Sepolia ETH from a
            faucet first.
          </p>
        </Notice>
      )}
      <fieldset aria-describedby={showMissing && !isAccepted ? 'risks-missing' : undefined}>
        <legend>Confirm that you understand</legend>
        {RISKS.map(([id, text]) => (
          <label key={id} className="choice">
            <input
              type="checkbox"
              checked={accepted.has(id)}
              onChange={(event) => {
                const next = new Set(accepted)
                if (event.target.checked) next.add(id)
                else next.delete(id)
                setAccepted(next)
              }}
            />
            {text}
          </label>
        ))}
        {showMissing && !isAccepted && (
          <p id="risks-missing" className="field-error" role="alert">
            Confirm all three points to create the vault.
          </p>
        )}
      </fieldset>
      <Button
        type="submit"
        pending={create.isPending && (sent ? 'Creating the vault…' : 'Waiting for MetaMask…')}
        disabled={!plan.data}
      >
        Create the vault
      </Button>
      {create.isPending && sent && (
        <Notice kind="info">
          <p>
            The transaction is on its way. <TransactionLink hash={sent}>See it on Etherscan</TransactionLink>
          </p>
        </Notice>
      )}
      <ErrorNotice error={create.error} />
    </form>
  )
}

export function CreateScreen() {
  return (
    <Requires stage="create" title="Create your vault">
      <CreateForm />
    </Requires>
  )
}
