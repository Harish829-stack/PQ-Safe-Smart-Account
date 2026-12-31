'use client'
import {
  messageToSign,
  type OperationResult,
  type PreparedOperation,
  proveOperationV3,
  readTransaction,
} from '@pq-vault/signing'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { sepolia } from 'viem/chains'
import { useSwitchChain } from 'wagmi'
import { codeOf } from '@/lib/errors.ts'
import { explorer, formatEth, formatGas } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { CheckIcon } from '../icons.tsx'
import { Seal, type SealState } from '../seal.tsx'
import { Button, ErrorNotice, Steady, StepHeading, Value } from '../ui.tsx'
import { MessageRows } from './message.tsx'
import type { Job, Phase, Running } from './use-operation.ts'

const ORDER: readonly Phase[] = ['prepare', 'first', 'second', 'submit', 'wait', 'done']

/** How far a phase is, as the circle of its signature shows it. */
const sealOf = (now: Phase, of: Phase): SealState =>
  ORDER.indexOf(now) > ORDER.indexOf(of) ? 'signed' : now === of ? 'waiting' : 'empty'

const OPEN = 'Its window opens by itself. If not, click MetaMask’s icon.'
const NOT_SIGNED = 'Not signed yet.'
const READING = 'Reading the current network fee…'
const SUBMITTING = 'Handing it over…'
const WAITING = 'Waiting for the next block. This often takes under a minute.'

/** One step. Its explanation has its room before and after it shows, so the steps below it stay where they are. */
function Stage({
  state,
  title,
  children,
  longest,
}: {
  state: 'done' | 'current' | 'waiting'
  title: ReactNode
  children: string
  longest: string
}) {
  return (
    <li className="stage" data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
      <span className="stage-mark">{state === 'done' && <CheckIcon />}</span>
      <div>
        <h3>
          <span>{title}</span>
          {state === 'done' && <span className="visually-hidden">, done</span>}
        </h3>
        <p>
          <Steady others={[longest]}>{state === 'current' && children}</Steady>
        </p>
      </div>
    </li>
  )
}

function Stages({ job, phase, isPending }: { job: Job; phase: Phase; isPending: boolean }) {
  const { algorithm } = job.vault.key
  const stateOf = (...phases: Phase[]) => {
    if (phases.includes(phase)) return 'current'
    return ORDER.indexOf(phase) > ORDER.indexOf(phases[0] as Phase) ? 'done' : 'waiting'
  }
  const signing = isPending ? OPEN : NOT_SIGNED
  return (
    <ol className="stages">
      <Stage
        state={stateOf('prepare')}
        title={job.prelude ?? 'Prepare the payment'}
        longest={job.prelude ? OPEN : READING}
      >
        {job.prelude ? signing : READING}
      </Stage>
      <Stage state={stateOf('first')} title="Approve in MetaMask, with ECDSA" longest={OPEN}>
        {signing}
      </Stage>
      <Stage
        state={stateOf('second')}
        title={
          <>
            Approve in PQ Signer, with <span className="name">{algorithm}</span>
          </>
        }
        longest={OPEN}
      >
        {signing}
      </Stage>
      <Stage state={stateOf('submit', 'wait')} title="The vault checks both signatures on Sepolia" longest={WAITING}>
        {phase === 'wait' ? WAITING : SUBMITTING}
      </Stage>
    </ol>
  )
}

/** The proof page's eight checks, run by the browser as soon as the payment is in a block. */
function InstantProof({ result: { hash, transactionHash } }: { result: OperationResult }) {
  const { client, deployment } = useSession()
  const proof = useQuery({
    queryKey: ['instant-proof', hash],
    queryFn: async () => {
      if (!deployment.v3) throw new Error('version 3 is not deployed')
      const reported = await readTransaction(client, transactionHash)
      const operation = reported.operations.find((reportedOne) => reportedOne.hash === hash)
      if (!operation) throw new Error('no operation')
      const known = { ...deployment.v3, fromBlock: BigInt(deployment.v3.fromBlock) }
      return proveOperationV3(client, known, reported, operation)
    },
    staleTime: Number.POSITIVE_INFINITY,
    retry: 3,
  })
  const { data } = proof
  const passed = data?.checks.filter(({ status }) => status === 'pass').length
  return (
    <p role="status">
      {data
        ? `Your browser checked it again: ${passed} of ${data.checks.length} checks passed.`
        : proof.isError
          ? 'Your browser could not repeat the checks yet. The proof page can.'
          : 'Your browser is checking both signatures again…'}
    </p>
  )
}

const MAIN_ROWS = /^(?:amount|to|maxFee|newAlgorithm|newOwner|calls|data)$/

/** What both windows show. The values that only a program compares are one click away. */
function Message({ job, prepared }: { job: Job; prepared: PreparedOperation }) {
  const signed = messageToSign(job.vault, prepared.operation)
  const split = (isMain: boolean) => ({
    ...signed,
    message: Object.fromEntries(Object.entries(signed.message).filter(([name]) => MAIN_ROWS.test(name) === isMain)),
  })
  return (
    <div className="message">
      <h3>Both windows show these values</h3>
      <dl className="record">
        <MessageRows message={split(true)} />
      </dl>
      <details className="technical">
        <summary>Everything that both keys sign</summary>
        <dl className="record">
          <MessageRows message={split(false)} />
        </dl>
      </details>
    </div>
  )
}

/** One operation from the click to the proof. `onEdit` leads back to its form with the same values. */
export function Operation({ running, onEdit, onClose }: { running: Running; onEdit: () => void; onClose: () => void }) {
  const { progress, isPending, error, mustStartAgain, resume } = running
  const network = useSwitchChain()
  if (!progress) return null
  const { job, phase, prepared, result } = progress
  const code = codeOf(error)
  const hasFailed = code === 'OPERATION_FAILED'
  const { algorithm } = job.vault.key

  if (result)
    return (
      <section className="card operation" aria-label="Result">
        <Seal first="signed" second="signed" />
        <div className="stack">
          <StepHeading key="done">{job.done}</StepHeading>
          <p>
            The vault accepted both signatures on Sepolia, ECDSA and {algorithm}. {job.note}
          </p>
          <InstantProof result={result} />
          <div className="actions">
            <Link className="button primary" href={`/proof/${result.transactionHash}`}>
              See the proof
            </Link>
            <Button variant="secondary" onClick={onClose}>
              Back to the vault
            </Button>
          </div>
        </div>
        <div className="message">
          <h3>On Sepolia</h3>
          <dl className="record">
            <div>
              <dt>Block</dt>
              <dd>{result.blockNumber.toLocaleString('en-US')}</dd>
            </div>
            <div>
              <dt>Network fee</dt>
              <dd>{formatEth(result.chargedFee)}</dd>
            </div>
            <div>
              <dt>Gas used</dt>
              <dd>{formatGas(result.transactionGasUsed)}</dd>
            </div>
            <div>
              <dt>Transaction</dt>
              <dd>
                <Value
                  value={result.transactionHash}
                  label="transaction hash"
                  href={explorer.transaction(result.transactionHash)}
                />
              </dd>
            </div>
          </dl>
        </div>
      </section>
    )

  const next = mustStartAgain
    ? 'Approve it again'
    : { prepare: 'Try again', first: 'Open MetaMask again', second: 'Open PQ Signer again', submit: 'Submit it again' }[
        phase as string
      ] || 'Check again'
  return (
    <section className="card operation" aria-label="Progress">
      <Seal
        first={sealOf(phase, 'first')}
        second={sealOf(phase, 'second')}
        isPaid={false}
        label={`${sealOf(phase, 'first') === 'signed' ? (sealOf(phase, 'second') === 'signed' ? 2 : 1) : 0} of 2 signatures given`}
      />
      <div className="stack">
        {/* A button that goes away takes the focus with it. The heading gets it when the operation goes on. */}
        <StepHeading key={isPending ? 'running' : 'stopped'}>
          {hasFailed ? 'The payment failed' : job.title}
        </StepHeading>
        <Stages job={job} phase={phase} isPending={isPending} />
        <ErrorNotice error={error}>
          <div className="actions">
            {code === 'WRONG_NETWORK' ? (
              <Button onClick={() => network.mutate({ chainId: sepolia.id }, { onSuccess: resume })}>
                Switch to Sepolia
              </Button>
            ) : (
              !hasFailed && <Button onClick={resume}>{next}</Button>
            )}
            {phase === 'prepare' && (
              <Button variant="secondary" onClick={onEdit}>
                {job.kind === 'payment' ? 'Edit the payment' : 'Go back'}
              </Button>
            )}
            {phase !== 'prepare' && (
              <Button variant="secondary" onClick={onClose}>
                {phase === 'submit' || phase === 'wait' ? 'Back to the vault' : 'Cancel'}
              </Button>
            )}
          </div>
        </ErrorNotice>
      </div>
      {prepared && <Message job={job} prepared={prepared} />}
    </section>
  )
}
