'use client'
import {
  ALGORITHM_NAMES,
  ALGORITHMS,
  type AlgorithmName,
  connectPqSigner,
  createVaultV2Transaction,
  encodeChange,
  expandKey,
  getChangeHash,
  openVaultV2,
  PQ_SIGNER_VERSION,
  type PreparedOperation,
  prepareOperation,
  sendTransaction,
  signWithPqSigner,
  type Vault,
  type WalletProvider,
} from '@pq-vault/signing'
import { useMutation } from '@tanstack/react-query'
import Link from 'next/link'
import { type FormEvent, type ReactNode, useState } from 'react'
import type { Hex } from 'viem'
import { useConnectors, useDisconnect } from 'wagmi'
import { formatEth, formatExactEth, short } from '@/lib/format.ts'
import { FLASK_GUIDE, SNAP_PAGE } from '@/lib/links.ts'
import { useSession } from '@/lib/session.tsx'
import { confirmTransaction } from '@/lib/transaction.ts'
import { type Payment, PaymentForm } from '../payment-parts.tsx'
import { AddressValue, Button, ErrorNotice, Notice, StepHeading, Technical, Value } from '../ui.tsx'
import { SwitchNetwork } from '../v1/setup-screen.tsx'
import { Deposit, History, useFunds, useHistory } from '../vault-parts.tsx'
import { AlgorithmChoice } from './algorithm-choice.tsx'
import { Journey } from './journey.tsx'
import { OperationFlow } from './operation-flow.tsx'
import { FLASK_ID, unusedKey, useVaults, type Vaults } from './use-vaults.ts'

function FlaskLink() {
  return (
    <a href={FLASK_GUIDE} target="_blank" rel="noreferrer">
      Install MetaMask Flask
    </a>
  )
}

/** For visitors who can't or don't want to install Flask. */
const Alternatives = () => (
  <>
    <p>Without Flask, you can still:</p>
    <ul className="alternatives">
      <li>
        <Link href="/#break-it">attack a real vault</Link>, without any wallet
      </li>
      <li>
        <Link href="/proof">check a real payment</Link>, without any wallet
      </li>
      <li>
        <Link href="/v1">use the first version</Link>, with regular MetaMask
      </li>
    </ul>
  </>
)

export function Connect() {
  const flask = useConnectors().find(({ id }) => id === FLASK_ID)
  const { mutate, isPending, error } = useSession().connect
  if (!flask)
    return (
      <>
        <p>
          MetaMask Flask was not found in this browser. It is MetaMask’s version for trying new things, and the only one
          that can run our signer. <Link href="/#try-it">Set it up in three steps</Link>, then open this page again.
        </p>
        <Alternatives />
      </>
    )
  return (
    <>
      <Button pending={isPending && 'Waiting for MetaMask…'} onClick={() => mutate({ connector: flask })}>
        Connect MetaMask Flask
      </Button>
      <ErrorNotice error={error} />
      <Alternatives />
    </>
  )
}

export function InstallPqSigner({ onDone }: { onDone: () => Promise<void> }) {
  const { provider } = useSession()
  const install = useMutation({
    mutationFn: async () => provider && connectPqSigner(provider),
    onSuccess: onDone,
  })
  return (
    <>
      <p>
        PQ Signer adds the second signature to MetaMask. It is our own add-on, a Snap, and it asks you before it creates
        a key or signs.{' '}
        <a href={SNAP_PAGE} target="_blank" rel="noreferrer">
          See its own page
        </a>
      </p>
      <Button pending={install.isPending && 'Waiting for MetaMask…'} onClick={() => install.mutate()}>
        Install PQ Signer
      </Button>
      <ErrorNotice error={install.error} />
      <Technical>
        <p>
          This installs version {PQ_SIGNER_VERSION} of <code>pq-signer-snap</code> from npm. It derives its keys from
          your recovery phrase inside MetaMask, and this page only ever gets the public halves.
        </p>
      </Technical>
    </>
  )
}

function CreateVault({ v2, onDone }: { v2: Vaults; onDone: () => void }) {
  const { client, provider, owner } = useSession()
  const [algorithm, setAlgorithm] = useState<AlgorithmName>('ML-DSA-44')
  const [isAccepted, setIsAccepted] = useState(false)
  const [status, setStatus] = useState('')
  const create = useMutation({
    mutationFn: async () => {
      if (!provider || !owner) return
      setStatus('Waiting for PQ Signer…')
      const key = await unusedKey(provider, algorithm, v2.vaults, v2.vault)
      setStatus('Waiting for MetaMask…')
      const hash = await sendTransaction(provider, owner, createVaultV2Transaction(v2.deployment, owner, key))
      setStatus('Creating the vault…')
      await confirmTransaction(client, hash)
      // Checks the owner, the key, the verifier and the EntryPoint. Nobody can deposit before this passes.
      const { address } = await openVaultV2(client, v2.deployment, owner, key, [key])
      v2.select({ firstKey: key, address })
      await v2.refresh()
    },
    onSuccess: onDone,
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!create.isPending && isAccepted) create.mutate()
  }
  return (
    <form onSubmit={submit} className="stack">
      <h2>Create a vault</h2>
      <p>
        Your first signature is the one MetaMask uses today, ECDSA. The second will be <strong>{algorithm}</strong>. You
        can change it later, and the vault keeps its address.
      </p>
      <Technical title="Choose another algorithm">
        <AlgorithmChoice
          legend="Post-quantum algorithm"
          value={algorithm}
          onChange={setAlgorithm}
          disabled={create.isPending}
        />
      </Technical>
      <label className="choice wide">
        <input type="checkbox" checked={isAccepted} onChange={(event) => setIsAccepted(event.target.checked)} />I
        understand that losing either of the two current keys locks the ETH forever. Changing a key needs both of them.
      </label>
      <Button type="submit" pending={create.isPending && status} disabled={!isAccepted}>
        Create the key and the vault
      </Button>
      <ErrorNotice error={create.error} />
    </form>
  )
}

interface Pending {
  title: string
  summary: ReactNode
  done: string
  vault: Vault
  prepared: PreparedOperation
  again: () => void
}

export function ChangeForm({
  vault,
  isPending,
  onSubmit,
  onCancel,
}: {
  vault: Vault
  isPending: boolean
  onSubmit: (algorithm: AlgorithmName) => void
  onCancel: () => void
}) {
  const [algorithm, setAlgorithm] = useState<AlgorithmName>(
    ALGORITHM_NAMES.find((name) => name !== vault.key.algorithm) as AlgorithmName,
  )
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault()
        if (!isPending) onSubmit(algorithm)
      }}
    >
      <StepHeading>Change the algorithm</StepHeading>
      <p className="lede">
        The address and the ETH stay. The vault takes no new operation from the old key once the change is done.
      </p>
      <AlgorithmChoice legend="New algorithm" value={algorithm} onChange={setAlgorithm} disabled={isPending} />
      <p>
        PQ Signer makes a new {algorithm} key, and the new key signs the change to prove that it works. Then both
        current keys approve it.
      </p>
      <div className="actions">
        <Button type="submit" pending={isPending && 'Waiting for PQ Signer…'}>
          Create the new key and prepare the change
        </Button>
        <Button variant="secondary" disabled={isPending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

/** Not shown during a payment, which it would end. */
const CreateAnother = ({ onClick }: { onClick: () => void }) => (
  <button type="button" className="link-button" onClick={onClick}>
    Create another vault
  </button>
)

function OpenVault({
  v2,
  vault,
  provider,
  onCreate,
}: {
  v2: Vaults
  vault: Vault
  provider: WalletProvider
  onCreate: () => void
}) {
  const { client, bundler, deployment } = useSession()
  const funds = useFunds(vault)
  const isEmpty = funds.data?.balance === 0n && funds.data.deposit === 0n
  const [view, setView] = useState<'vault' | 'send' | 'change'>('vault')
  const [payment, setPayment] = useState<Payment>()
  const [pending, setPending] = useState<Pending>()
  const prepare = useMutation({ mutationFn: (run: () => Promise<Pending>) => run(), onSuccess: setPending })

  const close = async () => {
    setPending(undefined)
    setPayment(undefined)
    prepare.reset()
    setView('vault')
    await v2.refresh()
  }
  const pay = ({ to, value }: Payment): void => {
    setPayment({ to, value })
    setPending(undefined)
    prepare.mutate(async () => ({
      title: 'Send ETH',
      summary: (
        <>
          <div>
            <dt>Amount</dt>
            <dd className="amount">{formatExactEth(value)}</dd>
          </div>
          <div>
            <dt>To</dt>
            <dd>
              <AddressValue address={to} label="recipient address" full />
            </dd>
          </div>
        </>
      ),
      done: `The vault checked the ECDSA and the ${vault.key.algorithm} signature on Sepolia and sent ${formatExactEth(value)}.`,
      vault,
      prepared: await prepareOperation({ client, bundler, vault, calls: [{ to, value }] }),
      again: () => pay({ to, value }),
    }))
  }
  const prepareChange = async (algorithm: AlgorithmName, callData: Hex, keyId: Hex): Promise<Pending> => ({
    title: 'Change the algorithm',
    summary: (
      <>
        <div>
          <dt>From</dt>
          <dd>{vault.key.algorithm}</dd>
        </div>
        <div>
          <dt>To</dt>
          <dd>
            {algorithm}, key <Value value={keyId} label="new key fingerprint" />
          </dd>
        </div>
      </>
    ),
    done: `The vault uses ${algorithm} now. Its address and its ETH are the same.`,
    vault,
    prepared: await prepareOperation({ client, bundler, vault, callData }),
    again: () => {
      setPending(undefined)
      prepare.mutate(() => prepareChange(algorithm, callData, keyId))
    },
  })
  const change = (algorithm: AlgorithmName) =>
    prepare.mutate(async () => {
      const { publicKey } = await unusedKey(provider, algorithm, v2.vaults, vault)
      const key = expandKey(publicKey, algorithm)
      const hash = await getChangeHash(client, vault, key)
      const signature = await signWithPqSigner(provider, { hash, key })
      return prepareChange(algorithm, encodeChange(key, hash, signature), key.id)
    })

  if (pending)
    return (
      <OperationFlow
        key={pending.prepared.hash}
        {...pending}
        provider={provider}
        onAgain={pending.again}
        onClose={close}
      />
    )
  if (view === 'send')
    return (
      <>
        <PaymentForm vault={vault} payment={payment} pending={prepare.isPending} onSubmit={pay} />
        <ErrorNotice error={prepare.error} />
        <Button variant="secondary" disabled={prepare.isPending} onClick={close}>
          Cancel
        </Button>
      </>
    )
  if (view === 'change')
    return (
      <>
        <ChangeForm vault={vault} isPending={prepare.isPending} onSubmit={change} onCancel={close} />
        <ErrorNotice error={prepare.error} />
      </>
    )

  return (
    <>
      <header className="vault-head">
        <div>
          <h2>Balance</h2>
          <p className="balance" aria-live="polite">
            {funds.data ? formatEth(funds.data.balance) : funds.error ? 'Balance unavailable' : 'Reading the balance…'}
          </p>
        </div>
        {!isEmpty && (
          <div className="actions">
            <Button onClick={() => setView('send')}>Send ETH</Button>
            <Button variant="secondary" onClick={() => setView('change')}>
              Change the algorithm
            </Button>
          </div>
        )}
      </header>
      {isEmpty && (
        <p>
          The vault is ready and empty. Put a little test ETH in, then send a payment with both signatures.{' '}
          <a href="https://ethereum.org/developers/docs/networks/#sepolia" target="_blank" rel="noreferrer">
            Where to get test ETH
          </a>
        </p>
      )}
      <Deposit vault={vault} />
      <History vault={vault} fromBlock={deployment.v2.fromBlock} />
      <dl className="record">
        <div>
          <dt>Vault address</dt>
          <dd>
            <AddressValue address={vault.address} label="vault address" full />
          </dd>
        </div>
        <div>
          <dt>Signature 1, ECDSA</dt>
          <dd>
            <AddressValue address={vault.owner} label="owner address" full />
          </dd>
        </div>
        <div>
          <dt>Signature 2, {vault.key.algorithm}</dt>
          <dd>
            <Value value={vault.key.id} label="key fingerprint" />
          </dd>
        </div>
      </dl>
      <Technical>
        <dl className="record">
          <div>
            <dt>Verifier</dt>
            <dd>
              <AddressValue address={v2.deployment.verifiers[vault.key.algorithm]} label="verifier address" full />
            </dd>
          </div>
          <div>
            <dt>Factory</dt>
            <dd>
              <AddressValue address={v2.deployment.factory} label="factory address" full />
            </dd>
          </div>
          <div>
            <dt>Standard</dt>
            <dd>
              {ALGORITHMS[vault.key.algorithm].standard}, category {ALGORITHMS[vault.key.algorithm].category}
            </dd>
          </div>
        </dl>
      </Technical>
      <CreateAnother onClick={onCreate} />
    </>
  )
}

function OwnVaults({ v2 }: { v2: Vaults }) {
  const { provider } = useSession()
  const [isCreating, setIsCreating] = useState(false)
  if (v2.vaults.length === 0 || isCreating)
    return (
      <>
        <CreateVault v2={v2} onDone={() => setIsCreating(false)} />
        {v2.vaults.length > 0 && (
          <button type="button" className="link-button" onClick={() => setIsCreating(false)}>
            Back to your vault
          </button>
        )}
      </>
    )
  return (
    <>
      {v2.vaults.length > 1 && (
        <fieldset>
          <legend>Your vaults</legend>
          {v2.vaults.map((owned) => (
            <label key={owned.address} className="choice wide">
              <input
                type="radio"
                name="vault"
                checked={owned.address === v2.selected?.address}
                onChange={() => v2.select(owned)}
              />
              <span>
                <span className="mono">{short(owned.address)}</span>, created with {owned.firstKey.algorithm}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {v2.vault && provider ? (
        <OpenVault
          key={v2.vault.address}
          v2={v2}
          vault={v2.vault}
          provider={provider}
          onCreate={() => setIsCreating(true)}
        />
      ) : (
        <>
          {!v2.error && <p role="status">Reading the vault…</p>}
          <CreateAnother onClick={() => setIsCreating(true)} />
        </>
      )}
    </>
  )
}

export function WrongWallet() {
  const { mutate: disconnect } = useDisconnect()
  return (
    <Notice kind="info">
      <p>
        You are connected with regular MetaMask, which can’t run PQ Signer. <FlaskLink />, then disconnect here and
        connect with Flask. Or <Link href="/v1">use the first version</Link>, which works with regular MetaMask.
      </p>
      <Button variant="secondary" onClick={() => disconnect({})}>
        Disconnect
      </Button>
    </Notice>
  )
}

/** Version 2, kept for the vaults that exist. New ones start at /vault, which has version 3. */
export function VaultScreen() {
  const v2 = useVaults()
  const { deployment } = useSession()
  const funds = useFunds(v2.vault)
  const history = useHistory(v2.vault, deployment.v2.fromBlock)
  return (
    <>
      <header className="page-head">
        <h1>Version 2 vaults</h1>
        <p className="lede">This page is for vaults that you already have. They still need both signatures.</p>
        <p>
          MetaMask shows their payments as raw data, and PQ Signer as a hash. That can’t change, because a vault can’t
          be upgraded. <Link href="/vault">Create a new vault</Link> to read what you sign, then send your ETH there.
        </p>
      </header>
      <Journey
        stage={v2.stage}
        hasVault={v2.vaults.length > 0}
        hasFunds={funds.data && funds.data.balance + funds.data.deposit > 0n}
        hasPaid={history.data && history.data.operations.length > 0}
      />
      <section aria-label="Vault">
        <ErrorNotice error={v2.error}>
          <Button variant="secondary" onClick={v2.refresh}>
            Try again
          </Button>
        </ErrorNotice>
        {v2.stage === 'loading' && !v2.error && <p role="status">Reading your wallet…</p>}
        {v2.stage === 'connect' && <Connect />}
        {v2.stage === 'flask' && <WrongWallet />}
        {v2.stage === 'network' && <SwitchNetwork />}
        {v2.stage === 'snap' && <InstallPqSigner onDone={v2.refresh} />}
        {v2.stage === 'ready' && <OwnVaults v2={v2} />}
      </section>
    </>
  )
}
