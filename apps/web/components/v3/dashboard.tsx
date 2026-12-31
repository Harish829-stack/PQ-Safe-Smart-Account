'use client'
import {
  ALGORITHMS,
  type AlgorithmName,
  chooseAccounts,
  encodeKeyChange,
  encodeOwnerChange,
  expandKey,
  getNewKeyMessage,
  getNewOwnerMessage,
  prepareOperation,
  sendTransaction,
  signMessageWithPqSigner,
  signWithMetaMask,
  type Vault,
  type WalletProvider,
} from '@pq-vault/signing'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, type ReactNode, useState } from 'react'
import { type Address, formatEther, type Hex, isAddressEqual } from 'viem'
import { formatEth, formatExactEth, parseAmount, parseRecipient } from '@/lib/format.ts'
import { useHealth } from '@/lib/health.ts'
import { FAUCETS } from '@/lib/links.ts'
import { useSession } from '@/lib/session.tsx'
import { confirmTransaction } from '@/lib/transaction.ts'
import { AddressValue, Button, ErrorNotice, Notice, StepHeading, Technical, Value } from '../ui.tsx'
import { AlgorithmTiles } from '../vault/algorithm-choice.tsx'
import { unusedKey } from '../vault/use-vaults.ts'
import { History, useFunds, useHistory, vaultQueryKey } from '../vault-parts.tsx'
import { Operation } from './operation.tsx'
import { type Job, type Phase, type Progress, useOperation } from './use-operation.ts'
import type { V3 } from './use-v3.ts'

/** Adds test ETH from the owner's MetaMask account. The amount is filled in, so that one click is enough. */
function Fund({ vault, provider, onDone }: { vault: Vault; provider: WalletProvider; onDone: () => void }) {
  const { client } = useSession()
  const queryClient = useQueryClient()
  const [amount, setAmount] = useState('0.01')
  const [invalid, setInvalid] = useState<string>()
  const fund = useMutation({
    mutationFn: async (value: bigint) => {
      const sent = await sendTransaction(provider, vault.owner, { to: vault.address, value })
      await confirmTransaction(client, sent)
      await queryClient.invalidateQueries({ queryKey: vaultQueryKey(vault, 'funds') })
    },
    onSuccess: onDone,
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (fund.isPending) return
    const parsed = parseAmount(amount)
    setInvalid('error' in parsed ? parsed.error : undefined)
    if ('value' in parsed) fund.mutate(parsed.value)
  }
  return (
    <form onSubmit={submit} className="fund" noValidate>
      <div className="field">
        <label htmlFor="fund">Add from MetaMask, in ETH</label>
        <input
          id="fund"
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? 'fund-error' : undefined}
        />
      </div>
      <Button type="submit" pending={fund.isPending} waiting="Adding…">
        Add test ETH
      </Button>
      {invalid && (
        <p id="fund-error" className="field-error" role="alert">
          {invalid}
        </p>
      )}
      <ErrorNotice error={fund.error} />
    </form>
  )
}

const SIGNED_AFTER = { first: ['second', 'submit', 'wait', 'done'], second: ['submit', 'wait', 'done'] }

/** What a key's card says while an operation needs that key. */
function signingState(progress: Progress | undefined, phase: 'first' | 'second'): string | undefined {
  if (!progress) return
  if (progress.phase === phase) return 'Waiting for you'
  if (SIGNED_AFTER[phase].includes(progress.phase satisfies Phase)) return 'Signed'
}

function KeyCard({
  number,
  scheme,
  about,
  state,
  children,
  action,
}: {
  number: 1 | 2
  scheme: string
  about: string
  state: string | undefined
  children: ReactNode
  action: ReactNode
}) {
  return (
    <section
      className={`card key-card key-${number}`}
      aria-label={`Key ${number}`}
      data-active={state === 'Waiting for you' || undefined}
    >
      <div className="card-head">
        <h2>Key {number}</h2>
        {state && <span className="key-state">{state}</span>}
      </div>
      <div>
        <p className="key-scheme">{scheme}</p>
        <p>{about}</p>
      </div>
      <p>{children}</p>
      <div className="key-action">{action}</div>
    </section>
  )
}

interface Draft {
  to: string
  amount: string
}

function SendCard({
  vault,
  isFirst,
  draft,
  onDraft,
  onSend,
}: {
  vault: Vault
  /** Nothing was paid so far, so the form is filled in with a recipient that works. */
  isFirst: boolean
  draft: Draft | undefined
  onDraft: (draft: Draft) => void
  onSend: (to: Address, value: bigint) => void
}) {
  const funds = useFunds(vault)
  const health = useHealth()
  const [errors, setErrors] = useState<{ to?: string | undefined; amount?: string | undefined }>({})
  const { to, amount } = draft ?? { to: isFirst ? vault.owner : '', amount: '0.001' }
  const parsedAmount = parseAmount(amount)
  const isEmpty = funds.data?.balance === 0n

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const recipient = parseRecipient(to)
    const isOwn = 'address' in recipient && isAddressEqual(recipient.address, vault.address)
    const isTooMuch = 'value' in parsedAmount && funds.data !== undefined && parsedAmount.value > funds.data.balance
    const found = {
      to: 'error' in recipient ? recipient.error : isOwn ? 'This is the vault’s own address.' : undefined,
      amount:
        'error' in parsedAmount
          ? parsedAmount.error
          : isTooMuch
            ? `The vault holds ${formatEth(funds.data?.balance ?? 0n)}.`
            : undefined,
    }
    setErrors(found)
    if (!found.to && !found.amount && 'address' in recipient && 'value' in parsedAmount) {
      onDraft({ to, amount })
      onSend(recipient.address, parsedAmount.value)
    }
  }
  return (
    <form onSubmit={submit} className="card send" aria-label="Send ETH" noValidate>
      <h2>Send ETH</h2>
      <div className="field">
        <div className="field-head">
          <label htmlFor="to">To</label>
          {to.toLowerCase() === vault.owner.toLowerCase() ? (
            <span className="muted">Your own MetaMask account</span>
          ) : (
            <button type="button" className="link-button" onClick={() => onDraft({ to: vault.owner, amount })}>
              Use my MetaMask account
            </button>
          )}
        </div>
        <input
          id="to"
          className="mono"
          autoComplete="off"
          spellCheck={false}
          placeholder="0x…"
          value={to}
          onChange={(event) => onDraft({ to: event.target.value, amount })}
          aria-invalid={errors.to ? true : undefined}
          aria-describedby={errors.to ? 'to-error' : undefined}
        />
        {errors.to && (
          <p id="to-error" className="field-error" role="alert">
            {errors.to}
          </p>
        )}
      </div>
      <div className="field">
        <label htmlFor="amount">Amount in ETH</label>
        <input
          id="amount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.001"
          value={amount}
          onChange={(event) => onDraft({ to, amount: event.target.value })}
          aria-invalid={errors.amount ? true : undefined}
          aria-describedby={errors.amount ? 'amount-error' : undefined}
        />
        {errors.amount && (
          <p id="amount-error" className="field-error" role="alert">
            {errors.amount}
          </p>
        )}
      </div>
      {health.state === 'down' && (
        <Notice kind="warning">
          <div>
            <p className="notice-title">
              {health.isBundlerDown
                ? 'The bundler, which carries payments to Sepolia, is not answering.'
                : 'Sepolia’s node is not answering.'}
            </p>
            <p>Your vault and its ETH are not affected. Payments work again as soon as it answers.</p>
          </div>
          <Button variant="secondary" pending={health.isChecking} waiting="Checking…" onClick={health.checkAgain}>
            Check again
          </Button>
        </Notice>
      )}
      <Button type="submit" className="wide" disabled={isEmpty}>
        {'value' in parsedAmount ? `Send ${formatExactEth(parsedAmount.value)}` : 'Send'}
      </Button>
      <p className="muted">
        {isEmpty
          ? 'Add test ETH to the vault first.'
          : `MetaMask opens next, then PQ Signer. Approve in both. The vault pays the network fee.`}
      </p>
    </form>
  )
}

function OwnerForm({
  v3,
  vault,
  provider,
  onSubmit,
  onCancel,
}: {
  v3: V3
  vault: Vault
  provider: WalletProvider
  onSubmit: (owner: Address) => void
  onCancel: () => void
}) {
  const others = v3.accounts.filter((account) => !isAddressEqual(account, vault.owner))
  const [chosen, setChosen] = useState<Address>()
  const next = others.find((account) => account === chosen) ?? others[0]
  const accounts = useMutation({ mutationFn: () => chooseAccounts(provider) })
  return (
    <form
      className="card change"
      onSubmit={(event) => {
        event.preventDefault()
        if (next) onSubmit(next)
      }}
    >
      <StepHeading>Replace key 1, ECDSA</StepHeading>
      <p>
        Do this when your ECDSA key may have leaked. The vault keeps its address, its ETH and its post-quantum key.
        Against a quantum computer, key 2 protects the vault.
      </p>
      {others.length > 0 ? (
        <fieldset>
          <legend>New MetaMask account</legend>
          {others.map((account) => (
            <label key={account} className="choice wide">
              <input type="radio" name="owner" checked={account === next} onChange={() => setChosen(account)} />
              <span className="mono">{account}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p>This page can use only one account so far. Create or pick the new one in MetaMask first.</p>
      )}
      <button type="button" className="link-button" onClick={() => accounts.mutate()}>
        Let this page use another account
      </button>
      <ErrorNotice error={accounts.error} />
      <p className="muted">Three approvals: the new account shows that it works, then both current keys agree.</p>
      <div className="actions">
        <Button type="submit" disabled={!next}>
          Replace the key
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

function AlgorithmForm({
  vault,
  onSubmit,
  onCancel,
}: {
  vault: Vault
  onSubmit: (algorithm: AlgorithmName) => void
  onCancel: () => void
}) {
  const current = vault.key.algorithm
  const [algorithm, setAlgorithm] = useState<AlgorithmName>(current === 'Falcon-512' ? 'ML-DSA-44' : 'Falcon-512')
  return (
    <form
      className="card change"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit(algorithm)
      }}
    >
      <StepHeading>Replace key 2, {current}</StepHeading>
      <p>
        The vault keeps its address and its ETH. Once the change is done, it takes no new operation from the old key.
      </p>
      <AlgorithmTiles legend="New algorithm" value={algorithm} onChange={setAlgorithm} without={current} />
      <p className="muted">
        PQ Signer makes the new key, and that key signs first to show that it works. Then both current keys agree.
      </p>
      <div className="actions">
        <Button type="submit">Switch to {algorithm}</Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

/** A vault that is open: its balance and both keys on top, and below them what to do with it. */
export function Dashboard({ v3, vault, provider }: { v3: V3; vault: Vault; provider: WalletProvider }) {
  const { client, bundler } = useSession()
  const funds = useFunds(vault)
  const history = useHistory(vault, v3.fromBlock)
  const [view, setView] = useState<'send' | 'algorithm' | 'owner'>('send')
  const [draft, setDraft] = useState<Draft>()
  const [isAdding, setIsAdding] = useState(false)
  const running = useOperation(provider)
  const { progress } = running

  const close = async () => {
    running.close()
    setDraft(undefined)
    setView('send')
    await v3.refresh()
  }
  const send = (to: Address, value: bigint) =>
    running.start({
      kind: 'payment',
      title: `Sending ${formatExactEth(value)}`,
      done: `${formatExactEth(value)} sent`,
      vault,
      prepare: () => prepareOperation({ client, bundler, vault, calls: [{ to, value }] }),
    })
  /** The new key or owner signs once. A second try, for example with a higher fee, uses the same signature. */
  const change = (job: Omit<Job, 'kind' | 'vault' | 'prepare'>, sign: () => Promise<Hex>) => {
    let signed: Hex | undefined
    running.start({
      ...job,
      kind: 'change',
      vault,
      prepare: async () => {
        signed ??= await sign()
        return prepareOperation({ client, bundler, vault, callData: signed })
      },
    })
  }
  const changeAlgorithm = (algorithm: AlgorithmName) =>
    change(
      {
        title: `Switching to ${algorithm}`,
        done: `Key 2 is ${algorithm} now`,
        note: 'The vault kept its address and its ETH.',
        prelude: `Create the ${algorithm} key in PQ Signer, and let it sign`,
      },
      async () => {
        const { publicKey } = await unusedKey(provider, algorithm, v3.vaults, vault)
        const key = expandKey(publicKey, algorithm)
        const message = await getNewKeyMessage(client, vault, key)
        return encodeKeyChange(vault, key, await signMessageWithPqSigner(provider, { message, key }))
      },
    )
  const changeOwner = (owner: Address) =>
    change(
      {
        title: 'Replacing key 1',
        done: 'Key 1 is replaced',
        note: `Write down the vault’s address, ${vault.address}. With another browser you need it to open the vault.`,
        prelude: 'Sign in MetaMask with the new account',
      },
      async () => {
        const message = await getNewOwnerMessage(client, vault, owner)
        const callData = await encodeOwnerChange(vault, owner, await signWithMetaMask(provider, owner, message))
        v3.select(vault.address) // or this browser could not find it any more
        return callData
      },
    )

  const { algorithm } = vault.key
  const isOwner = v3.accounts.some((account) => isAddressEqual(account, vault.owner))
  const isEmpty = funds.data?.balance === 0n && funds.data.deposit === 0n
  const canChange = isOwner && !isEmpty && !progress
  const isFirst = history.data?.operations.length === 0
  return (
    <>
      <div className="overview-cards">
        <section className="card paid balance-card" aria-label="Balance">
          <div className="card-head">
            <h2>Balance</h2>
            {isOwner && !isEmpty && !isAdding && !progress && (
              <button type="button" className="link-button" onClick={() => setIsAdding(true)}>
                Add test ETH
              </button>
            )}
          </div>
          <p className="balance" aria-live="polite">
            {funds.data ? formatEth(funds.data.balance) : funds.error ? 'Unavailable' : 'Reading…'}
          </p>
          {isOwner && !progress && (isEmpty || isAdding) ? (
            <Fund vault={vault} provider={provider} onDone={() => setIsAdding(false)} />
          ) : (
            <p>
              Vault <AddressValue address={vault.address} label="vault address" />
            </p>
          )}
          {isOwner && isEmpty && (
            <p>
              No test ETH in MetaMask?{' '}
              <a href={FAUCETS} target="_blank" rel="noreferrer">
                Get some for free
              </a>
            </p>
          )}
        </section>
        <KeyCard
          number={1}
          scheme="ECDSA"
          about="Classical, in MetaMask"
          state={signingState(progress, 'first')}
          action={
            canChange && (
              <button type="button" className="link-button" onClick={() => setView('owner')}>
                Replace key 1
              </button>
            )
          }
        >
          <AddressValue address={vault.owner} label="owner address" />
        </KeyCard>
        <KeyCard
          number={2}
          scheme={algorithm}
          about="Post-quantum, in PQ Signer"
          state={signingState(progress, 'second')}
          action={
            canChange && (
              <button type="button" className="link-button" onClick={() => setView('algorithm')}>
                Switch the algorithm
              </button>
            )
          }
        >
          <Value value={vault.key.id} label="key fingerprint" />
        </KeyCard>
      </div>
      {progress ? (
        <Operation running={running} onEdit={running.close} onClose={close} />
      ) : (
        <div className="work">
          {!isOwner ? (
            <Notice kind="info">
              <p>
                This vault’s ECDSA owner is <span className="mono">{vault.owner}</span>. Let this page use that account
                in MetaMask to send from the vault.
              </p>
              <Button variant="secondary" onClick={() => chooseAccounts(provider).catch(() => undefined)}>
                Choose accounts in MetaMask
              </Button>
            </Notice>
          ) : view === 'algorithm' ? (
            <AlgorithmForm vault={vault} onSubmit={changeAlgorithm} onCancel={() => setView('send')} />
          ) : view === 'owner' ? (
            <OwnerForm
              v3={v3}
              vault={vault}
              provider={provider}
              onSubmit={changeOwner}
              onCancel={() => setView('send')}
            />
          ) : (
            <SendCard vault={vault} isFirst={isFirst} draft={draft} onDraft={setDraft} onSend={send} />
          )}
          <div className="card activity">
            <History vault={vault} fromBlock={v3.fromBlock} />
            <Technical title="Contracts behind this vault">
              <dl className="record">
                <div>
                  <dt>Vault</dt>
                  <dd>
                    <AddressValue address={vault.address} label="full vault address" full />
                  </dd>
                </div>
                <div>
                  <dt>{algorithm} verifier</dt>
                  <dd>
                    <AddressValue address={v3.deployment.verifiers[algorithm]} label="verifier address" full />
                  </dd>
                </div>
                <div>
                  <dt>Standard</dt>
                  <dd>
                    {ALGORITHMS[algorithm].standard}, category {ALGORITHMS[algorithm].category}
                  </dd>
                </div>
                <div>
                  <dt>Factory</dt>
                  <dd>
                    <AddressValue address={v3.deployment.factory} label="factory address" full />
                  </dd>
                </div>
                <div>
                  <dt>Replaced keys</dt>
                  <dd>{String(vault.keyVersion)}</dd>
                </div>
                {funds.data && funds.data.deposit > 0n && (
                  <div>
                    <dt>Set aside for fees</dt>
                    <dd>{formatEther(funds.data.deposit)} ETH</dd>
                  </div>
                )}
              </dl>
            </Technical>
          </div>
        </div>
      )}
    </>
  )
}
