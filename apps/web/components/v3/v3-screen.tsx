'use client'
import {
  type AlgorithmName,
  chooseAccounts,
  createVaultV3Transaction,
  encodeKeyChange,
  encodeOwnerChange,
  expandKey,
  getNewKeyMessage,
  getNewOwnerMessage,
  isVaultV3,
  openVaultV3,
  type PreparedOperation,
  predictVaultV3,
  prepareOperation,
  sendTransaction,
  signMessageWithPqSigner,
  signWithMetaMask,
  type Vault,
  VaultError,
  type WalletProvider,
} from '@pq-vault/signing'
import { useMutation } from '@tanstack/react-query'
import Link from 'next/link'
import { type FormEvent, useState } from 'react'
import { type Address, type Hex, isAddressEqual } from 'viem'
import type { DeploymentV2Info } from '@/lib/deployment.ts'
import { formatEth, formatExactEth, parseRecipient, short } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { confirmTransaction } from '@/lib/transaction.ts'
import { type Payment, PaymentForm } from '../payment-parts.tsx'
import { AddressValue, Button, ErrorNotice, Notice, StepHeading, Technical, Value } from '../ui.tsx'
import { SwitchNetwork } from '../v1/setup-screen.tsx'
import { AlgorithmChoice } from '../vault/algorithm-choice.tsx'
import { Journey } from '../vault/journey.tsx'
import { OperationFlow } from '../vault/operation-flow.tsx'
import { unusedKey } from '../vault/use-vaults.ts'
import { ChangeForm, Connect, InstallPqSigner, WrongWallet } from '../vault/vault-screen.tsx'
import { Deposit, History, useFunds, useHistory } from '../vault-parts.tsx'
import { useV3, type V3 } from './use-v3.ts'

function CreateVault({ v3, onDone }: { v3: V3; onDone: () => void }) {
  const { client, provider, owner } = useSession()
  const [algorithm, setAlgorithm] = useState<AlgorithmName>('ML-DSA-44')
  const [isAccepted, setIsAccepted] = useState(false)
  const [status, setStatus] = useState('')
  const create = useMutation({
    mutationFn: async () => {
      if (!provider || !owner) return
      setStatus('Waiting for PQ Signer…')
      const key = await unusedKey(provider, algorithm, v3.vaults, v3.vault)
      const address = await predictVaultV3(client, v3.deployment, owner, key)
      setStatus('Waiting for MetaMask…')
      const hash = await sendTransaction(provider, owner, createVaultV3Transaction(v3.deployment, owner, key))
      setStatus('Creating the vault…')
      await confirmTransaction(client, hash)
      // Checks the key, the verifier and the EntryPoint. Nobody can deposit before this passes.
      const vault = await openVaultV3(client, v3.deployment, address, [key])
      if (!isAddressEqual(vault.owner, owner)) throw new VaultError('VAULT_MISMATCH', 'The vault has another owner.')
      v3.select(address)
      await v3.refresh()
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
        can replace both keys later, and the vault keeps its address.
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
        understand that losing either of the two current keys locks the ETH forever. Replacing a key needs both of them.
      </label>
      <Button type="submit" pending={create.isPending && status} disabled={!isAccepted}>
        Create the key and the vault
      </Button>
      <ErrorNotice error={create.error} />
    </form>
  )
}

/** For a vault that this browser does not know, for example after a change of the owner on another computer. */
function OpenByAddress({ v3, onDone }: { v3: V3; onDone: () => void }) {
  const { client } = useSession()
  const [address, setAddress] = useState('')
  const [invalid, setInvalid] = useState<string>()
  const open = useMutation({
    mutationFn: async (vault: Address) => {
      if (!(await isVaultV3(client, v3.deployment, vault)))
        throw new VaultError('VAULT_NOT_FOUND', 'There is no version 3 vault at this address.')
      v3.select(vault)
      await v3.refresh()
    },
    onSuccess: onDone,
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (open.isPending) return
    const parsed = parseRecipient(address)
    setInvalid('error' in parsed ? parsed.error : undefined)
    if ('address' in parsed) open.mutate(parsed.address)
  }
  return (
    <form onSubmit={submit} className="stack" noValidate>
      <h2>Open a vault by its address</h2>
      <p>You need this only if the vault got a new ECDSA owner. This page finds every other vault by its keys.</p>
      <div className="field">
        <label htmlFor="vault-address">Vault address</label>
        <input
          id="vault-address"
          autoComplete="off"
          spellCheck={false}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? 'vault-address-error' : undefined}
        />
        {invalid && (
          <p id="vault-address-error" className="field-error" role="alert">
            {invalid}
          </p>
        )}
      </div>
      <Button type="submit" pending={open.isPending && 'Reading the vault…'}>
        Open the vault
      </Button>
      <ErrorNotice error={open.error} />
    </form>
  )
}

function OwnerForm({
  v3,
  vault,
  provider,
  isPending,
  onSubmit,
  onCancel,
}: {
  v3: V3
  vault: Vault
  provider: WalletProvider
  isPending: boolean
  onSubmit: (owner: Address) => void
  onCancel: () => void
}) {
  const others = v3.accounts.filter((account) => !isAddressEqual(account, vault.owner))
  const [chosen, setChosen] = useState<Address>()
  const next = others.find((account) => account === chosen) ?? others[0]
  const accounts = useMutation({ mutationFn: () => chooseAccounts(provider) })
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault()
        if (!isPending && next) onSubmit(next)
      }}
    >
      <StepHeading>Change the owner</StepHeading>
      <p className="lede">
        The address, the ETH and the post-quantum key stay. Do this when the ECDSA key may have leaked.
      </p>
      {others.length > 0 ? (
        <fieldset disabled={isPending}>
          <legend>New ECDSA owner</legend>
          {others.map((account) => (
            <label key={account} className="choice wide">
              <input type="radio" name="owner" checked={account === next} onChange={() => setChosen(account)} />
              <span className="mono">{account}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p>This page can use only one account so far. Create or pick the new owner’s account in MetaMask first.</p>
      )}
      <button type="button" className="link-button" disabled={isPending} onClick={() => accounts.mutate()}>
        Let this page use another account
      </button>
      <ErrorNotice error={accounts.error} />
      <p>
        The new owner signs first, to prove that you have its key. Then both current keys approve the change. It
        protects against a stolen key. Against a quantum computer, the post-quantum key protects the vault.
      </p>
      <div className="actions">
        <Button type="submit" disabled={!next} pending={isPending && 'Waiting for MetaMask…'}>
          Sign as the new owner
        </Button>
        <Button variant="secondary" disabled={isPending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

interface Pending {
  title: string
  done: string
  vault: Vault
  prepared: PreparedOperation
  again: () => void
}

function OpenVault({ v3, vault, provider }: { v3: V3; vault: Vault; provider: WalletProvider }) {
  const { client, bundler } = useSession()
  const funds = useFunds(vault)
  const [view, setView] = useState<'vault' | 'send' | 'algorithm' | 'owner'>('vault')
  const [payment, setPayment] = useState<Payment>()
  const [pending, setPending] = useState<Pending>()
  const prepare = useMutation({ mutationFn: (run: () => Promise<Pending>) => run(), onSuccess: setPending })

  const close = async () => {
    setPending(undefined)
    setPayment(undefined)
    prepare.reset()
    setView('vault')
    await v3.refresh()
  }
  const pay = ({ to, value }: Payment): void => {
    setPayment({ to, value })
    setPending(undefined)
    prepare.mutate(async () => ({
      title: 'Send ETH',
      done: `The vault checked the ECDSA and the ${vault.key.algorithm} signature on Sepolia and sent ${formatExactEth(value)}.`,
      vault,
      prepared: await prepareOperation({ client, bundler, vault, calls: [{ to, value }] }),
      again: () => pay({ to, value }),
    }))
  }
  /** `callData` holds the signature of the new key or owner, so only the operation around it is made again. */
  const prepareChange = async (title: string, done: string, callData: Hex): Promise<Pending> => ({
    title,
    done,
    vault,
    prepared: await prepareOperation({ client, bundler, vault, callData }),
    again: () => {
      setPending(undefined)
      prepare.mutate(() => prepareChange(title, done, callData))
    },
  })
  const changeAlgorithm = (algorithm: AlgorithmName) =>
    prepare.mutate(async () => {
      const { publicKey } = await unusedKey(provider, algorithm, v3.vaults, vault)
      const key = expandKey(publicKey, algorithm)
      const message = await getNewKeyMessage(client, vault, key)
      const signature = await signMessageWithPqSigner(provider, { message, key })
      const done = `The vault uses ${algorithm} now. Its address and its ETH are the same.`
      return prepareChange('Change the algorithm', done, encodeKeyChange(vault, key, signature))
    })
  const changeOwner = (owner: Address) =>
    prepare.mutate(async () => {
      const message = await getNewOwnerMessage(client, vault, owner)
      const signature = await signWithMetaMask(provider, owner, message)
      const callData = await encodeOwnerChange(vault, owner, signature)
      v3.select(vault.address) // or this browser could not find it any more
      const done = `The vault’s ECDSA owner is ${owner} now. Write down the vault’s address, ${vault.address}. With another browser you need it to open the vault.`
      return prepareChange('Change the owner', done, callData)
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
  if (view === 'algorithm')
    return (
      <>
        <ChangeForm vault={vault} isPending={prepare.isPending} onSubmit={changeAlgorithm} onCancel={close} />
        <ErrorNotice error={prepare.error} />
      </>
    )
  if (view === 'owner')
    return (
      <>
        <OwnerForm
          v3={v3}
          vault={vault}
          provider={provider}
          isPending={prepare.isPending}
          onSubmit={changeOwner}
          onCancel={close}
        />
        <ErrorNotice error={prepare.error} />
      </>
    )

  const isOwner = v3.accounts.some((account) => isAddressEqual(account, vault.owner))
  const isEmpty = funds.data?.balance === 0n && funds.data.deposit === 0n
  return (
    <>
      <header className="vault-head">
        <div>
          <h2>Balance</h2>
          <p className="balance" aria-live="polite">
            {funds.data ? formatEth(funds.data.balance) : funds.error ? 'Balance unavailable' : 'Reading the balance…'}
          </p>
        </div>
        {isOwner && !isEmpty && (
          <div className="actions">
            <Button onClick={() => setView('send')}>Send ETH</Button>
            <Button variant="secondary" onClick={() => setView('algorithm')}>
              Change the algorithm
            </Button>
            <Button variant="secondary" onClick={() => setView('owner')}>
              Change the owner
            </Button>
          </div>
        )}
      </header>
      {!isOwner && (
        <Notice kind="info">
          <p>
            This vault’s ECDSA owner is <span className="mono">{vault.owner}</span>. Let this page use that account in
            MetaMask to send from the vault.
          </p>
          <Button variant="secondary" onClick={() => chooseAccounts(provider).catch(() => undefined)}>
            Choose accounts in MetaMask
          </Button>
        </Notice>
      )}
      {isOwner && isEmpty && (
        <p>
          The vault is ready and empty. Put a little test ETH in, then send a payment with both signatures.{' '}
          <a href="https://ethereum.org/developers/docs/networks/#sepolia" target="_blank" rel="noreferrer">
            Where to get test ETH
          </a>
        </p>
      )}
      {isOwner && <Deposit vault={vault} />}
      <History vault={vault} fromBlock={v3.fromBlock} />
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
            <dt>Key version</dt>
            <dd>{String(vault.keyVersion)}, the number of replaced keys</dd>
          </div>
          <div>
            <dt>Verifier</dt>
            <dd>
              <AddressValue address={v3.deployment.verifiers[vault.key.algorithm]} label="verifier address" full />
            </dd>
          </div>
          <div>
            <dt>Factory</dt>
            <dd>
              <AddressValue address={v3.deployment.factory} label="factory address" full />
            </dd>
          </div>
        </dl>
      </Technical>
    </>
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
  if (view === 'open' || view === 'create' || !hasVault)
    return (
      <>
        {view === 'open' ? <OpenByAddress v3={v3} onDone={back} /> : <CreateVault v3={v3} onDone={back} />}
        {(hasVault || view === 'open') && (
          <button type="button" className="link-button" onClick={back}>
            {hasVault ? 'Back to your vault' : 'Create a new vault instead'}
          </button>
        )}
        {view !== 'open' && openLink}
      </>
    )
  return (
    <>
      {v3.vaults.length > 1 && (
        <fieldset>
          <legend>Your vaults</legend>
          {v3.vaults.map(({ address, firstKey }) => (
            <label key={address} className="choice wide">
              <input
                type="radio"
                name="vault"
                checked={address === v3.selected?.address}
                onChange={() => v3.select(address)}
              />
              <span>
                <span className="mono">{short(address)}</span>
                {firstKey && `, created with ${firstKey.algorithm}`}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {v3.vault && provider ? (
        <OpenVault key={v3.vault.address} v3={v3} vault={v3.vault} provider={provider} />
      ) : (
        !v3.error && <p role="status">Reading the vault…</p>
      )}
      <button type="button" className="link-button" onClick={() => setView('create')}>
        Create another vault
      </button>
      {openLink}
    </>
  )
}

function DeployedScreen({ recorded }: { recorded: DeploymentV2Info }) {
  const v3 = useV3(recorded)
  const funds = useFunds(v3.vault)
  const history = useHistory(v3.vault, recorded.fromBlock)
  return (
    <>
      <Journey
        stage={v3.stage}
        hasVault={v3.vaults.length > 0}
        hasFunds={funds.data && funds.data.balance + funds.data.deposit > 0n}
        hasPaid={history.data && history.data.operations.length > 0}
      />
      <section aria-label="Vault">
        <ErrorNotice error={v3.error}>
          <Button variant="secondary" onClick={v3.refresh}>
            Try again
          </Button>
        </ErrorNotice>
        {v3.stage === 'loading' && !v3.error && <p role="status">Reading your wallet…</p>}
        {v3.stage === 'connect' && <Connect />}
        {v3.stage === 'flask' && <WrongWallet />}
        {v3.stage === 'network' && <SwitchNetwork />}
        {v3.stage === 'snap' && <InstallPqSigner onDone={v3.refresh} />}
        {v3.stage === 'ready' && <Vaults v3={v3} />}
      </section>
    </>
  )
}

export function V3Screen() {
  const { v3 } = useSession().deployment
  return (
    <>
      <header className="page-head">
        <h1>Your vault</h1>
        <p className="lede">
          It pays only when two different signatures approve: the one Ethereum uses today, and a post-quantum one. Both
          wallets show you the payment itself, and you can replace either key.
        </p>
        <p>
          Did you create your vault before 30 December 2026? Then it is on the <Link href="/v2">page of version 2</Link>
          .
        </p>
      </header>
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
    </>
  )
}
