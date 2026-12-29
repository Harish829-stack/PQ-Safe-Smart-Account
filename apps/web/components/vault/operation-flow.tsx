'use client'
import {
  approveWithMetaMask,
  approveWithSnap,
  isCurrent,
  messageToSign,
  type OperationResult,
  type PreparedOperation,
  type SignedOperation,
  submitOperation,
  type Vault,
  type WalletProvider,
  waitForOperation,
} from '@pq-vault/signing'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { type ReactNode, useState } from 'react'
import type { Hash, Hex } from 'viem'
import { canResubmit, codeOf } from '@/lib/errors.ts'
import { formatEth, formatGas } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { SignatureLine } from '../payment-parts.tsx'
import { Button, ErrorNotice, Notice, StepHeading, Value } from '../ui.tsx'
import { MessageRows } from '../v3/message.tsx'
import { vaultQueryKey } from '../vault-parts.tsx'

type Step =
  | { name: 'approve'; ecdsa?: Hex }
  | { name: 'submit'; signed: SignedOperation }
  | { name: 'wait'; hash: Hash }
  | { name: 'done'; result: OperationResult }

/** From a prepared operation to its result: two approvals, then the bundler. The vault and the wallet stay the same. */
export function OperationFlow({
  title,
  summary,
  done,
  vault,
  provider,
  prepared,
  onAgain,
  onClose,
}: {
  title: string
  /** What the user approves, as rows of a record. Version 3 shows the signed message itself instead. */
  summary?: ReactNode
  done: string
  vault: Vault
  provider: WalletProvider
  prepared: PreparedOperation
  /** Prepares it again, with new fees. */
  onAgain: () => void
  onClose: () => void
}) {
  const { client, bundler } = useSession()
  const queryClient = useQueryClient()
  const [step, setStep] = useState<Step>({ name: 'approve' })
  const {
    mutate: act,
    isPending,
    error,
  } = useMutation({
    mutationFn: (run: () => Promise<Step>) => run(),
    onSuccess: setStep,
  })
  const wait = async (hash: Hash): Promise<Step> => {
    setStep({ name: 'wait', hash })
    try {
      return { name: 'done', result: await waitForOperation({ client, bundler, vault, hash }) }
    } finally {
      for (const part of ['funds', 'history'] as const)
        queryClient.invalidateQueries({ queryKey: vaultQueryKey(vault, part) })
    }
  }
  const submit = async (signed: SignedOperation): Promise<Step> => {
    setStep({ name: 'submit', signed })
    return wait(await submitOperation({ client, bundler, vault, signed }))
  }

  if (step.name === 'done')
    return (
      <div className="stack">
        <StepHeading>{title}: done</StepHeading>
        <Notice kind="success">
          <p>{done}</p>
        </Notice>
        <dl className="record">
          <div>
            <dt>Fee paid</dt>
            <dd>{formatEth(step.result.chargedFee)}</dd>
          </div>
          <div>
            <dt>Gas</dt>
            <dd>{formatGas(step.result.transactionGasUsed)} used by the whole transaction</dd>
          </div>
        </dl>
        <div className="actions">
          <Link className="button primary" href={`/proof/${step.result.transactionHash}`}>
            See the proof
          </Link>
          <Button variant="secondary" onClick={onClose}>
            Back to the vault
          </Button>
        </div>
      </div>
    )

  if (step.name === 'approve') {
    const { ecdsa } = step
    const { algorithm } = vault.key
    const isReadable = vault.version === 3
    return (
      <div className="stack">
        <StepHeading key={ecdsa ? 2 : 1}>{title}</StepHeading>
        <p className="lede">
          {isReadable
            ? 'Two approvals, one after the other. Both wallets show exactly this message.'
            : 'Two approvals, one after the other. Both sign exactly these details.'}
        </p>
        <dl className="record">
          {isReadable ? (
            <MessageRows message={messageToSign(vault, prepared.operation)} />
          ) : (
            <>
              {summary}
              <div>
                <dt>Maximum fee</dt>
                <dd>{formatEth(prepared.maxFee, 'up')}</dd>
              </div>
              <div>
                <dt>Operation hash</dt>
                <dd>
                  <Value value={prepared.hash} label="operation hash" full />
                </dd>
              </div>
            </>
          )}
        </dl>
        <ol className="signatures">
          <SignatureLine position={1} scheme="ECDSA" signer="MetaMask Flask" signature={ecdsa} isNext={!ecdsa}>
            <Button
              pending={isPending && 'Waiting for MetaMask…'}
              onClick={() =>
                act(async () => {
                  if (!(await isCurrent({ client, bundler, prepared }))) {
                    onAgain()
                    return step
                  }
                  return {
                    name: 'approve',
                    ecdsa: await approveWithMetaMask({ client, provider, vault, prepared }),
                  }
                })
              }
            >
              Sign with MetaMask
            </Button>
          </SignatureLine>
          <SignatureLine position={2} scheme={algorithm} signer="PQ Signer" isNext={Boolean(ecdsa)}>
            <p>
              {isReadable
                ? 'PQ Signer shows the message above. Approve it only if every value is the same.'
                : 'PQ Signer shows a hash. Approve it only if it is the operation hash above.'}
            </p>
            <Button
              pending={isPending && 'Waiting for PQ Signer…'}
              onClick={() =>
                act(async () => submit(await approveWithSnap({ provider, vault, prepared, ecdsa: ecdsa as Hex })))
              }
            >
              Sign with PQ Signer and send
            </Button>
          </SignatureLine>
        </ol>
        <ErrorNotice error={error}>
          {codeOf(error) === 'HASH_MISMATCH' && <Button onClick={onAgain}>Prepare it again</Button>}
        </ErrorNotice>
        <Button variant="secondary" disabled={isPending} onClick={onClose}>
          Cancel
        </Button>
      </div>
    )
  }

  const hasFailed = codeOf(error) === 'OPERATION_FAILED'
  return (
    <div className="stack">
      <StepHeading>{hasFailed ? `${title}: failed` : `${title}: sending`}</StepHeading>
      {isPending && (
        <p role="status">
          {step.name === 'wait' ? 'Waiting for a block. This often takes under a minute.' : 'Checking and submitting…'}
        </p>
      )}
      <ErrorNotice error={error}>
        {step.name === 'submit' &&
          (canResubmit(error) ? (
            <Button onClick={() => act(() => submit(step.signed))}>Submit the same operation again</Button>
          ) : (
            <Button onClick={onAgain}>Prepare it again</Button>
          ))}
        {step.name === 'wait' && !hasFailed && <Button onClick={() => act(() => wait(step.hash))}>Check again</Button>}
        <Button variant="secondary" onClick={onClose}>
          Back to the vault
        </Button>
      </ErrorNotice>
    </div>
  )
}
