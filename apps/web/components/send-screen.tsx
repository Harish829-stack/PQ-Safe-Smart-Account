'use client'
import {
  approveWithMetaMask,
  approveWithSnap,
  isCurrent,
  type OperationResult,
  type PreparedOperation,
  prepareOperation,
  type SignedOperation,
  snapHashPrefix,
  submitOperation,
  type Vault,
  type WalletProvider,
  waitForOperation,
} from '@pq-vault/signing'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { type FormEvent, type ReactNode, useState } from 'react'
import { type Address, formatEther, type Hash, type Hex, isAddressEqual } from 'viem'
import { sepolia } from 'viem/chains'
import { useSwitchChain } from 'wagmi'
import { canResubmit, codeOf } from '@/lib/errors.ts'
import { formatEth, formatExactEth, formatGas, parseAmount, parseRecipient, short } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { AddressValue, Button, ErrorNotice, Notice, Requires, StepHeading, TransactionLink, Value } from './ui.tsx'
import { useFunds, vaultQueryKey } from './vault-screen.tsx'

export interface Payment {
  to: Address
  value: bigint
}

type Step =
  | { name: 'form' }
  | { name: 'review'; prepared: PreparedOperation; hasChanged: boolean }
  | { name: 'approve'; prepared: PreparedOperation; ecdsa?: Hex }
  | { name: 'submit'; signed: SignedOperation }
  | { name: 'wait'; hash: Hash }
  | { name: 'done'; result: OperationResult }

/** What a payment needs. A started payment keeps it, even if MetaMask changes its network or account meanwhile. */
interface Signer {
  vault: Vault
  provider: WalletProvider
}

export function PaymentForm({
  vault,
  payment,
  pending,
  onSubmit,
}: {
  vault: Vault
  payment: Payment | undefined
  pending: boolean
  onSubmit: (payment: Payment) => void
}) {
  const funds = useFunds(vault)
  const [to, setTo] = useState<string>(payment?.to ?? '')
  const [amount, setAmount] = useState(payment ? formatEther(payment.value) : '')
  const [errors, setErrors] = useState<{ to?: string; amount?: string }>({})

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (pending) return
    const recipient = parseRecipient(to)
    const parsed = parseAmount(amount)
    const isOwn = 'address' in recipient && isAddressEqual(recipient.address, vault.address)
    setErrors({
      ...('error' in recipient && { to: recipient.error }),
      ...(isOwn && { to: 'This is the vault’s own address.' }),
      ...('error' in parsed && { amount: parsed.error }),
    })
    if ('address' in recipient && !isOwn && 'value' in parsed) onSubmit({ to: recipient.address, value: parsed.value })
  }
  return (
    <form onSubmit={submit} className="stack" noValidate>
      <StepHeading>Send ETH</StepHeading>
      <p className="lede">
        {funds.data ? `The vault holds ${formatEth(funds.data.balance)}.` : 'Reading the balance…'} It also pays the
        network fee.
      </p>
      <div className="field">
        <label htmlFor="to">Recipient address</label>
        <input
          id="to"
          className="mono"
          autoComplete="off"
          spellCheck={false}
          placeholder="0x…"
          value={to}
          onChange={(event) => setTo(event.target.value)}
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
          placeholder="0.01"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          aria-invalid={errors.amount ? true : undefined}
          aria-describedby={errors.amount ? 'amount-error' : undefined}
        />
        {errors.amount && (
          <p id="amount-error" className="field-error" role="alert">
            {errors.amount}
          </p>
        )}
      </div>
      <Button type="submit" pending={pending && 'Preparing the payment…'}>
        Review the payment
      </Button>
    </form>
  )
}

function PaymentRecord({
  payment,
  prepared,
  children,
}: {
  payment: Payment
  prepared: PreparedOperation
  children?: ReactNode
}) {
  return (
    <dl className="record">
      <div>
        <dt>Amount</dt>
        <dd className="amount">{formatExactEth(payment.value)}</dd>
      </div>
      <div>
        <dt>To</dt>
        <dd>
          <AddressValue address={payment.to} label="recipient address" full />
        </dd>
      </div>
      <div>
        <dt>Maximum fee</dt>
        <dd>{formatEth(prepared.maxFee, 'up')}</dd>
      </div>
      {children}
    </dl>
  )
}

export function SignatureLine({
  position,
  scheme,
  signer,
  signature,
  isNext,
  children,
}: {
  position: 1 | 2
  scheme: string
  signer: string
  signature?: Hex | undefined
  isNext: boolean
  children: ReactNode
}) {
  return (
    <li className="signature" aria-current={isNext ? 'step' : undefined}>
      <h2>
        Approval {position} of 2 <span className="muted">{scheme}</span>
      </h2>
      <p className="signature-line">
        {signature ? (
          <span className="mono">{short(signature, 22, 10)}</span>
        ) : (
          <span className="muted">Not signed</span>
        )}
      </p>
      <p className="muted">{signer}</p>
      {isNext && children}
    </li>
  )
}

const STATE_WORDS = { done: 'Done', current: 'Now', waiting: 'Not yet' }

const ProgressStep = ({ state, children }: { state: keyof typeof STATE_WORDS; children: ReactNode }) => (
  <li data-state={state}>
    {children} <span className="muted">{STATE_WORDS[state]}</span>
  </li>
)

function PaymentFlow({ signer, hold }: { signer: Signer; hold: (signer: Signer | undefined) => void }) {
  const { vault, provider } = signer
  const { client, bundler } = useSession()
  const queryClient = useQueryClient()
  const { mutate: switchChain } = useSwitchChain()
  const [payment, setPayment] = useState<Payment>()
  const [step, setStep] = useState<Step>({ name: 'form' })
  /** One action at a time. Each one returns the next step, or fails and stays where it is. */
  const action = useMutation({ mutationFn: (run: () => Promise<Step>) => run(), onSuccess: setStep })
  const { isPending, error, mutate: act } = action

  const goTo = (next: Step) => {
    action.reset()
    setStep(next)
  }
  const startOver = () => {
    hold(undefined)
    setPayment(undefined)
    goTo({ name: 'form' })
  }

  const prepare = async ({ to, value }: Payment, hasChanged = false): Promise<Step> => {
    const prepared = await prepareOperation({ client, bundler, vault, calls: [{ to, value }] })
    return { name: 'review', prepared, hasChanged }
  }
  const wait = async (hash: Hash): Promise<Step> => {
    try {
      return { name: 'done', result: await waitForOperation({ client, bundler, vault, hash }) }
    } finally {
      for (const part of ['funds', 'history'] as const)
        queryClient.invalidateQueries({ queryKey: vaultQueryKey(vault, part) })
    }
  }
  const submit = async (signed: SignedOperation): Promise<Step> => {
    const hash = await submitOperation({ client, bundler, vault, signed })
    setStep({ name: 'wait', hash })
    return wait(hash)
  }

  if (step.name === 'form' || !payment)
    return (
      <>
        <PaymentForm
          vault={vault}
          payment={payment}
          pending={isPending}
          onSubmit={(next) => {
            setPayment(next)
            hold(signer)
            act(() => prepare(next))
          }}
        />
        <ErrorNotice error={error} />
      </>
    )

  const switchNetwork = codeOf(error) === 'WRONG_NETWORK' && (
    <Button variant="secondary" onClick={() => switchChain({ chainId: sepolia.id }, { onSuccess: action.reset })}>
      Switch to Sepolia
    </Button>
  )
  const reviewAgain = (
    <Button pending={isPending && 'Preparing the payment…'} onClick={() => act(() => prepare(payment, true))}>
      Review it again
    </Button>
  )

  if (step.name === 'review') {
    const { prepared, hasChanged } = step
    return (
      <div className="stack" key={prepared.hash}>
        <StepHeading>Review the payment</StepHeading>
        {hasChanged && (
          <Notice kind="warning">
            <p>The network fee or the vault changed, so this payment was prepared again. Check it before you sign.</p>
          </Notice>
        )}
        <PaymentRecord payment={payment} prepared={prepared}>
          <div>
            <dt>Network</dt>
            <dd>Ethereum Sepolia (testnet)</dd>
          </div>
          <div>
            <dt>Operation hash</dt>
            <dd>
              <Value value={prepared.hash} label="operation hash" full />
            </dd>
          </div>
        </PaymentRecord>
        <p>Both signatures cover exactly these details. If anything changes, you sign both again.</p>
        <div className="actions">
          <Button
            pending={isPending && 'Checking the fee…'}
            onClick={() =>
              act(async () =>
                (await isCurrent({ client, bundler, prepared }))
                  ? { name: 'approve', prepared }
                  : prepare(payment, true),
              )
            }
          >
            Continue to the two approvals
          </Button>
          <Button variant="secondary" disabled={isPending} onClick={() => goTo({ name: 'form' })}>
            Change the payment
          </Button>
        </div>
        <ErrorNotice error={error} />
      </div>
    )
  }

  if (step.name === 'approve') {
    const { prepared, ecdsa } = step
    const mustPrepareAgain = codeOf(error) === 'HASH_MISMATCH'
    return (
      <div className="stack">
        <StepHeading key={ecdsa ? 2 : 1}>{ecdsa ? 'Now approve with the Snap' : 'Approve with MetaMask'}</StepHeading>
        <PaymentRecord payment={payment} prepared={prepared} />
        <ol className="signatures">
          <SignatureLine position={1} scheme="ECDSA" signer="MetaMask" signature={ecdsa} isNext={!ecdsa}>
            <p>MetaMask shows the payment as data to sign. Signing it does not send anything yet.</p>
            <Button
              pending={isPending && 'Waiting for MetaMask…'}
              onClick={() =>
                act(async () => ({
                  name: 'approve',
                  prepared,
                  ecdsa: await approveWithMetaMask({ client, provider, vault, prepared }),
                }))
              }
            >
              Sign with MetaMask
            </Button>
          </SignatureLine>
          <SignatureLine position={2} scheme="ML-DSA-65" signer="QuantumShield Snap" isNext={Boolean(ecdsa)}>
            <p>The Snap shows only the start of the operation hash. Approve it only if it shows:</p>
            <p className="hash-check mono">{snapHashPrefix(prepared.hash)}</p>
            <Button
              pending={isPending && 'Waiting for the Snap…'}
              onClick={() =>
                act(async () => {
                  const signed = await approveWithSnap({ provider, vault, prepared, ecdsa: ecdsa as Hex })
                  setStep({ name: 'submit', signed })
                  return submit(signed)
                })
              }
            >
              Sign with the Snap and send
            </Button>
          </SignatureLine>
        </ol>
        <ErrorNotice error={error}>
          {switchNetwork}
          {mustPrepareAgain && reviewAgain}
        </ErrorNotice>
        <Button variant="secondary" disabled={isPending} onClick={startOver}>
          Cancel the payment
        </Button>
      </div>
    )
  }

  if (step.name === 'done') {
    const { result } = step
    return (
      <div className="stack">
        <StepHeading>Payment sent</StepHeading>
        <Notice kind="success">
          <p>The vault checked both signatures on Sepolia and sent {formatExactEth(payment.value)}.</p>
        </Notice>
        <dl className="record">
          <div>
            <dt>To</dt>
            <dd>
              <AddressValue address={payment.to} label="recipient address" full />
            </dd>
          </div>
          <div>
            <dt>Fee paid</dt>
            <dd>{formatEth(result.chargedFee)}</dd>
          </div>
          <div>
            <dt>Gas</dt>
            <dd>
              {formatGas(result.chargedGas)} charged to the vault, {formatGas(result.transactionGasUsed)} used by the
              whole transaction
            </dd>
          </div>
          <div>
            <dt>Transaction</dt>
            <dd>
              <TransactionLink hash={result.transactionHash}>
                <span className="mono">{short(result.transactionHash, 8, 6)}</span>
              </TransactionLink>{' '}
              in block {result.blockNumber.toString()}
            </dd>
          </div>
          <div>
            <dt>Operation hash</dt>
            <dd>
              <Value value={result.hash} label="operation hash" full />
            </dd>
          </div>
        </dl>
        <div className="actions">
          <Link className="button primary" href={`/proof/${result.transactionHash}`}>
            See the proof
          </Link>
          <Link className="button secondary" href="/vault">
            Back to the vault
          </Link>
          <Button variant="secondary" onClick={startOver}>
            Send another payment
          </Button>
        </div>
      </div>
    )
  }

  const isWaiting = step.name === 'wait'
  const hash = isWaiting ? step.hash : step.signed.hash
  const hasFailed = codeOf(error) === 'OPERATION_FAILED'
  return (
    <div className="stack">
      <StepHeading>{hasFailed ? 'The payment failed' : 'Sending the payment'}</StepHeading>
      <ol className="progress">
        <ProgressStep state="done">Both signatures collected</ProgressStep>
        <ProgressStep state={isWaiting ? 'done' : 'current'}>
          Checked against the contracts and accepted by the bundler
        </ProgressStep>
        <ProgressStep state={isWaiting ? 'current' : 'waiting'}>Included in a Sepolia block</ProgressStep>
      </ol>
      {isPending && (
        <p role="status">
          {isWaiting ? 'Waiting for a block. This often takes under a minute.' : 'Checking and submitting…'}
        </p>
      )}
      <p>
        Operation hash <Value value={hash} label="operation hash" />
      </p>
      <ErrorNotice error={error}>
        {step.name === 'submit' &&
          (canResubmit(error) ? (
            <Button onClick={() => act(() => submit(step.signed))}>Submit the same payment again</Button>
          ) : (
            reviewAgain
          ))}
        {isWaiting && !hasFailed && <Button onClick={() => act(() => wait(hash))}>Check again</Button>}
        {hasFailed && <Button onClick={startOver}>Start a new payment</Button>}
        <Link href="/vault">See the vault’s payments</Link>
      </ErrorNotice>
    </div>
  )
}

export function SendScreen() {
  const { stage, vault, provider } = useSession()
  const [held, setHeld] = useState<Signer>()
  const signer = held ?? (stage === 'ready' && vault && provider ? { vault, provider } : undefined)
  if (signer) return <PaymentFlow key={signer.vault.address} signer={signer} hold={setHeld} />
  return (
    <Requires stage="ready" title="Send ETH">
      {null}
    </Requires>
  )
}
