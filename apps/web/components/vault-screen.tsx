'use client'
import { getFunds, getHistory, type PastOperation, sendTransaction, type Vault } from '@pq-vault/signing'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { type FormEvent, useState } from 'react'
import { formatEth, formatExactEth, parseAmount } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { confirmTransaction } from '@/lib/transaction.ts'
import { AddressValue, Button, ErrorNotice, Notice, Requires, TransactionLink, Value } from './ui.tsx'

/** Changes to the vault's funds and history are read again after every payment and deposit. */
export const vaultQueryKey = (vault: Vault, part: 'funds' | 'history') => [part, vault.address]

export function useFunds(vault: Vault | undefined) {
  const { client } = useSession()
  return useQuery({
    queryKey: vault ? vaultQueryKey(vault, 'funds') : ['funds'],
    queryFn: () => getFunds(client, (vault as Vault).address),
    enabled: vault !== undefined,
    refetchInterval: 15_000,
  })
}

export function Deposit({ vault }: { vault: Vault }) {
  const { client, provider } = useSession()
  const queryClient = useQueryClient()
  const [amount, setAmount] = useState('')
  const [invalid, setInvalid] = useState<string>()
  const deposit = useMutation({
    mutationFn: async (value: bigint) => {
      if (!provider) return
      const sent = await sendTransaction(provider, vault.owner, { to: vault.address, value })
      const hash = await confirmTransaction(client, sent)
      await queryClient.invalidateQueries({ queryKey: vaultQueryKey(vault, 'funds') })
      setAmount('')
      return { hash, value }
    },
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (deposit.isPending) return
    const parsed = parseAmount(amount)
    setInvalid('error' in parsed ? parsed.error : undefined)
    if ('value' in parsed) deposit.mutate(parsed.value)
  }
  return (
    <form onSubmit={submit} className="deposit" noValidate>
      <div className="field">
        <label htmlFor="deposit">Deposit from MetaMask, in ETH</label>
        <input
          id="deposit"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.01"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? 'deposit-error' : undefined}
        />
        {invalid && (
          <p id="deposit-error" className="field-error" role="alert">
            {invalid}
          </p>
        )}
      </div>
      <Button type="submit" variant="secondary" pending={deposit.isPending && 'Depositing…'}>
        Deposit
      </Button>
      <ErrorNotice error={deposit.error} />
      {deposit.data && (
        <Notice kind="success">
          <p>
            Deposited {formatExactEth(deposit.data.value)}.{' '}
            <TransactionLink hash={deposit.data.hash}>See it on Etherscan</TransactionLink>
          </p>
        </Notice>
      )}
    </form>
  )
}

const outcome = ({ success, bothVerified }: PastOperation) => {
  if (!bothVerified) return 'No proof of both signatures'
  return success ? 'Sent' : 'Failed, fee paid'
}

export function History({ vault, fromBlock }: { vault: Vault; fromBlock: number }) {
  const { client } = useSession()
  const history = useQuery({
    queryKey: vaultQueryKey(vault, 'history'),
    queryFn: () => getHistory(client, vault.address, { fromBlock: BigInt(fromBlock) }),
  })
  return (
    <section aria-labelledby="history">
      <h2 id="history">Payments</h2>
      <ErrorNotice error={history.error}>
        <Button variant="secondary" onClick={() => history.refetch()}>
          Try again
        </Button>
      </ErrorNotice>
      {history.isPending && <p role="status">Reading the vault’s events…</p>}
      {history.data?.operations.length === 0 && (
        <p>No payments yet. {vault.version === 1 && <Link href="/send">Send the first one</Link>}</p>
      )}
      {history.data && history.data.operations.length > 0 && (
        <table>
          <thead>
            <tr>
              <th scope="col">Payment</th>
              <th scope="col">Result</th>
              <th scope="col">Signatures</th>
              <th scope="col" className="number">
                Fee
              </th>
              <th scope="col" className="number">
                Block
              </th>
            </tr>
          </thead>
          <tbody>
            {history.data.operations.map((operation) => (
              <tr key={operation.hash}>
                <td>
                  <Link href={`/proof/${operation.transactionHash}`}>
                    <span className="mono">{`${operation.hash.slice(0, 12)}…`}</span>
                    <span className="visually-hidden">, see the proof</span>
                  </Link>
                </td>
                <td>{outcome(operation)}</td>
                <td data-label="Signatures">{operation.bothVerified ? '2 of 2' : 'Unknown'}</td>
                <td className="number" data-label="Fee">
                  {formatEth(operation.chargedFee)}
                </td>
                <td className="number" data-label="Block">
                  {operation.blockNumber.toString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {history.data && history.data.searchedFrom > BigInt(fromBlock) && (
        <p className="muted">
          This shows payments since block {history.data.searchedFrom.toString()}. The node no longer has older events.
        </p>
      )}
    </section>
  )
}

function VaultDetails({ vault }: { vault: Vault }) {
  const { deployment } = useSession()
  const funds = useFunds(vault)
  return (
    <>
      <header className="vault-head">
        <div>
          <h1>Your vault</h1>
          <p className="balance" aria-live="polite">
            {funds.data ? formatEth(funds.data.balance) : funds.error ? 'Balance unavailable' : 'Reading the balance…'}
          </p>
          {funds.data && funds.data.deposit > 0n && (
            <p className="muted">and {formatEth(funds.data.deposit)} set aside for network fees</p>
          )}
        </div>
        <Link className="button primary" href="/send">
          Send ETH
        </Link>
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

export function VaultScreen() {
  const { vault } = useSession()
  return (
    <Requires stage="ready" title="Your vault">
      {vault && <VaultDetails vault={vault} />}
    </Requires>
  )
}
