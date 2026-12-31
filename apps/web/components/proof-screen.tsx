'use client'
import {
  ALGORITHMS,
  type AlgorithmName,
  type Check,
  decodeCalls,
  decodeChange,
  decodeSignature,
  decodeVaultChange,
  type ForgeryAttempt,
  type KnownContracts,
  type KnownContractsV2,
  type Proof,
  proveOperation,
  proveOperationV2,
  proveOperationV3,
  type ReportedOperation,
  type ReportedTransaction,
  readTransaction,
  readVaultVersion,
  tryToForge,
  vaultAbi,
} from '@pq-vault/signing'
import { useMutation, useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { type ReactNode, useState } from 'react'
import type { Address, Hash } from 'viem'
import { formatBytes, formatEth, formatExactEth, formatGas, short } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { LiveCheck, randomByte } from './live-check.tsx'
import { Seal } from './seal.tsx'
import { CardSkeleton, ProofSkeleton } from './skeleton.tsx'
import { AddressValue, Button, ErrorNotice, Notice, Steady, Technical, TransactionLink, Value } from './ui.tsx'
import { MessageRows, toWords } from './v3/message.tsx'

/** Where the vaults of each version are. */
const VAULT_PAGE = { 1: '/v1', 2: '/v2', 3: '/vault' } as const

const STATUS = { pass: 'Passed', fail: 'Failed', 'not-run': 'Did not run' } as const

const count = (checks: readonly Check[], status: Check['status']) => checks.filter((c) => c.status === status).length

type Contracts = { version: 1; known: KnownContracts } | { version: 2 | 3; known: KnownContractsV2 }

/** The recorded contracts of the vault's version. */
function useKnownContracts(version: 1 | 2 | 3): Contracts {
  const { factory, verifier, verifierCodeHash, fromBlock, v2, v3 } = useSession().deployment
  // Without a recorded version 3, no account can be one of its vaults. Then the last check fails, as it should.
  const later = version === 3 && v3 ? v3 : v2
  return version !== 1
    ? { version, known: { ...later, fromBlock: BigInt(later.fromBlock) } }
    : { version: 1, known: { factory, verifier, verifierCodeHash, fromBlock: BigInt(fromBlock) } }
}

const isStandard = (algorithm: AlgorithmName) => algorithm !== 'Falcon-512'

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
)

function Verdict({ proof: { checks, isProven, key }, change }: { proof: Proof; change: 'key' | 'owner' | undefined }) {
  if (isProven && key)
    return (
      <div className="card paid verdict-card" role="status">
        <Seal first="signed" second="signed" />
        <div className="stack">
          <p className="verdict-text">
            This {change ? `change of the ${change}` : 'transfer'} was approved by two signatures: ECDSA and{' '}
            <span className="name">{key.algorithm}</span>, a{' '}
            {isStandard(key.algorithm)
              ? 'NIST post-quantum standard'
              : 'post-quantum algorithm that is not a final standard yet'}
            .
          </p>
          <p>
            The vault checked both on-chain before {change ? `it took the new ${change}` : 'moving funds'}. Your browser
            just repeated the checks. All {checks.length} passed.
          </p>
        </div>
      </div>
    )
  const failed = count(checks, 'fail')
  const notRun = count(checks, 'not-run')
  return (
    <Notice kind={failed ? 'error' : 'warning'}>
      <p>
        This page can’t confirm that a vault checked both signatures. {count(checks, 'pass')} of {checks.length} checks
        passed, {failed} failed and {notRun} did not run.
      </p>
      {!failed && <p>Nothing is known to be wrong. Run the checks again, or use your own Sepolia node.</p>}
    </Notice>
  )
}

function Checks({ checks }: { checks: readonly Check[] }) {
  return (
    <ol className="steps checks">
      {checks.map(({ title, status, values, reason }) => (
        <li key={title} className="step check" data-status={status}>
          <h3>
            {title} <span className="step-state">{STATUS[status]}</span>
          </h3>
          {values.length > 0 && (
            <dl className="compared">
              {values.map(([source, value]) => (
                <Row key={source} label={source}>
                  <span className="mono">{value}</span>
                </Row>
              ))}
            </dl>
          )}
          {reason && <p className="mono">{reason}</p>}
        </li>
      ))}
    </ol>
  )
}

const FORGE = { first: 'Change one byte and ask again', again: 'Change another byte' }

function Forgery({
  operation,
  transaction,
  algorithm,
  verifier,
  signedHash,
}: {
  operation: ReportedOperation
  transaction: Hash
  algorithm: AlgorithmName
  verifier: Address
  signedHash: Hash | undefined
}) {
  const { client } = useSession()
  const { mldsa } = decodeSignature(operation.packed.signature)
  const [asked, setAsked] = useState<{ position: number; attempts: readonly ForgeryAttempt[] }>()
  const forgery = useMutation({
    mutationFn: (position: number) => {
      setAsked({ position, attempts: [] })
      return tryToForge(client, { verifier, signedHash }, operation, position, (attempt) =>
        setAsked((now) => now && { ...now, attempts: [...now.attempts, attempt] }),
      )
    },
  })
  const { data } = forgery
  const refused = `One changed byte, and both contracts refused it. The last row is what somebody gets who can already forge ECDSA signatures: without the ${algorithm} key, the vault still does not pay.`
  return (
    <section className="card" aria-labelledby={`forge-${operation.hash}`}>
      <h2 id={`forge-${operation.hash}`}>Try to forge it</h2>
      <p>
        Change one byte of the {algorithm} signature, and the live contracts on Sepolia check it again. The calls only
        read, so nothing is sent.
      </p>
      <Button
        variant="secondary"
        pending={forgery.isPending}
        waiting="Asking the contracts…"
        labels={[FORGE.first, FORGE.again]}
        onClick={() => forgery.mutate(randomByte(mldsa))}
      >
        {asked ? FORGE.again : FORGE.first}
      </Button>
      <ErrorNotice error={forgery.error} />
      <LiveCheck
        signature={mldsa}
        algorithm={algorithm}
        position={forgery.error ? undefined : asked?.position}
        attempts={asked?.attempts ?? []}
        result={data}
        isPending={forgery.isPending}
        contracts={{ verifier, vault: operation.packed.sender }}
        transaction={transaction}
        onPick={(position) => forgery.mutate(position)}
      >
        <Notice kind={!data ? 'info' : data.isAsExpected ? 'success' : 'error'}>
          <p>
            <Steady others={[refused]}>
              {!data
                ? forgery.isPending
                  ? 'Asking the contracts on Sepolia…'
                  : 'What the contracts say about a changed byte appears here.'
                : !data.isAsExpected
                  ? 'This is not the expected result. Both contracts should accept the real signature and refuse the changed one. Do not rely on this vault.'
                  : data.hasNewKey
                    ? 'One changed byte, and the verifier refused it. The vault was not asked, because it has changed a key since.'
                    : refused}
            </Steady>
          </p>
        </Notice>
      </LiveCheck>
    </section>
  )
}

function Evidence({
  transaction,
  operation: { packed, hash, vaultReports, entryPointReport },
  proof: { signature, key },
  contracts,
}: {
  transaction: ReportedTransaction
  operation: ReportedOperation
  proof: Proof
  contracts: Contracts
}) {
  const { client } = useSession()
  const algorithm = key?.algorithm ?? 'post-quantum'
  const verifier =
    contracts.version === 1 ? contracts.known.verifier : key && contracts.known.verifiers[key.algorithm].address
  const profile = useQuery({
    queryKey: ['profile', packed.sender],
    queryFn: () => client.readContract({ address: packed.sender, abi: vaultAbi, functionName: 'securityProfile' }),
    staleTime: Number.POSITIVE_INFINITY,
    enabled: contracts.version === 1,
  })
  const [report] = vaultReports
  return (
    <section aria-labelledby={`evidence-${hash}`}>
      <h2 id={`evidence-${hash}`}>Technical evidence</h2>
      <dl className="record">
        <Row label="Post-quantum scheme">
          {contracts.version !== 1
            ? key
              ? `${key.algorithm}, ${ALGORITHMS[key.algorithm].standard}, category ${ALGORITHMS[key.algorithm].category}`
              : 'Unknown'
            : profile.data
              ? `${profile.data[1]}, ${profile.data[2]}, category ${profile.data[3]}`
              : profile.error
                ? 'The vault did not answer'
                : 'Reading the vault…'}
        </Row>
        {verifier && (
          <Row label={contracts.version === 1 ? 'ML-DSA verifier' : `${algorithm} verifier`}>
            <AddressValue address={verifier} label="verifier address" full />
          </Row>
        )}
        <Row label="Vault factory">
          <AddressValue address={contracts.known.factory} label="factory address" full />
        </Row>
        {signature && (
          <>
            <Row label="ECDSA signature">
              <Value value={signature.ecdsa} label="ECDSA signature" /> {formatBytes(signature.ecdsa)}
            </Row>
            <Row label={`${algorithm} signature`}>
              <Value value={signature.mldsa} label={`${algorithm} signature`} /> {formatBytes(signature.mldsa)}
            </Row>
          </>
        )}
        {key && (
          <Row label={`${algorithm} public key`}>
            <Value value={key.publicKey} label={`${algorithm} public key`} /> {formatBytes(key.publicKey)}
            {signature && `, sent to the contract in a form of ${formatBytes(signature.expandedKey)}`}
          </Row>
        )}
        <Row label="Gas used">{formatGas(transaction.gasUsed)} by the whole transaction, from its receipt</Row>
        {entryPointReport && (
          <Row label="Charged to the vault">
            {formatGas(entryPointReport.actualGasUsed)} gas, {formatEth(entryPointReport.actualGasCost)}
          </Row>
        )}
      </dl>
      <div className="events">
        {report && (
          <div>
            <h3>HybridSignatureVerified, from the vault</h3>
            <dl>
              <Row label="userOpHash">
                <Value value={report.userOpHash} label="userOpHash in the vault’s event" />
              </Row>
              <Row label="pqKeyId">
                <Value value={report.pqKeyId} label="pqKeyId" />
              </Row>
              <Row label="ecdsaSigner">
                <AddressValue address={report.ecdsaSigner} label="ecdsaSigner" />
              </Row>
              <Row label="pqVerifier">
                <AddressValue address={report.pqVerifier} label="pqVerifier" />
              </Row>
              <Row label="ecdsaSignatureHash">
                <Value value={report.ecdsaSignatureHash} label="ecdsaSignatureHash" />
              </Row>
              <Row label="mldsaSignatureHash">
                <Value value={report.mldsaSignatureHash} label="mldsaSignatureHash" />
              </Row>
            </dl>
          </div>
        )}
        {entryPointReport && (
          <div>
            <h3>UserOperationEvent, from the EntryPoint</h3>
            <dl>
              <Row label="userOpHash">
                <Value value={entryPointReport.userOpHash} label="userOpHash in the EntryPoint’s event" />
              </Row>
              <Row label="sender">
                <AddressValue address={entryPointReport.sender} label="sender" />
              </Row>
              <Row label="nonce">{entryPointReport.nonce.toString()}</Row>
              <Row label="success">{String(entryPointReport.success)}</Row>
              <Row label="actualGasUsed">{formatGas(entryPointReport.actualGasUsed)}</Row>
              <Row label="actualGasCost">{formatExactEth(entryPointReport.actualGasCost)}</Row>
            </dl>
          </div>
        )}
      </div>
    </section>
  )
}

/** Finds out which version the vault has. It changes only what the checks compare with, and they run in any case. */
function OperationProof(props: { transaction: ReportedTransaction; operation: ReportedOperation }) {
  const { client } = useSession()
  const { sender } = props.operation.packed
  const version = useQuery({
    queryKey: ['version', sender],
    queryFn: () => readVaultVersion(client, sender),
    staleTime: Number.POSITIVE_INFINITY,
  })
  if (version.data === undefined && !version.error) return <ProofSkeleton />
  return <VersionedProof {...props} version={version.data ?? 1} />
}

function VersionedProof({
  transaction,
  operation,
  version,
}: {
  transaction: ReportedTransaction
  operation: ReportedOperation
  version: 1 | 2 | 3
}) {
  const { client } = useSession()
  const contracts = useKnownContracts(version)
  const { packed, hash } = operation
  const proof = useQuery({
    queryKey: ['proof', contracts.known.factory, transaction.hash, hash],
    queryFn: () =>
      contracts.version === 1
        ? proveOperation(client, contracts.known, transaction, operation)
        : (contracts.version === 2 ? proveOperationV2 : proveOperationV3)(
            client,
            contracts.known,
            transaction,
            operation,
          ),
    staleTime: Number.POSITIVE_INFINITY,
  })
  const calls = decodeCalls(packed.callData)
  const v3Change = decodeVaultChange(packed.callData)
  const newOwner = v3Change && 'newOwner' in v3Change ? v3Change.newOwner : undefined
  const changedTo = v3Change && 'algorithm' in v3Change ? v3Change.algorithm : decodeChange(packed.callData)
  const change = newOwner ? 'owner' : changedTo ? 'key' : undefined
  const message = proof.data?.message
  /** Until the checks are done, so that the first card has its final width from the start. */
  const isMessageExpected = version === 3 && proof.isFetching && !proof.data
  const key = proof.data?.key
  const verifier =
    contracts.version === 1 ? contracts.known.verifier : key && contracts.known.verifiers[key.algorithm].address
  return (
    <>
      {/* The last result stays while the checks run again. Their button says so. */}
      {proof.data ? (
        <Verdict proof={proof.data} change={change} />
      ) : (
        proof.isFetching && (
          <div className="card verdict-card" role="status">
            <Seal first="waiting" second="waiting" />
            <p className="verdict-text">Checking both signatures in your browser…</p>
          </div>
        )
      )}
      <ErrorNotice error={proof.error} />
      <div className={message || isMessageExpected ? 'halves' : 'dash'}>
        <section className="card" aria-labelledby={`what-${hash}`}>
          <h2 id={`what-${hash}`}>{change ? 'The change' : 'The payment'}</h2>
          <dl className="record">
            {calls?.map(({ to, value, data }, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the calls never change, and two can be the same
              <Row key={index} label="Payment">
                <span className="amount">{formatExactEth(value)}</span> to{' '}
                <AddressValue address={to} label="recipient address" full />
                {data !== '0x' && ` with ${formatBytes(data)} of data for that contract`}
              </Row>
            ))}
            {changedTo && <Row label="New key">The vault now uses a new {changedTo} key</Row>}
            {newOwner && (
              <Row label="New owner">
                The vault’s new ECDSA owner is <AddressValue address={newOwner} label="new owner address" full />
              </Row>
            )}
            <Row label={change ? 'Vault' : 'From the vault'}>
              <AddressValue address={packed.sender} label="vault address" full />
            </Row>
            <Row label="Transaction">
              <TransactionLink hash={transaction.hash}>
                <span className="mono">{short(transaction.hash, 8, 6)}</span>
                <span className="visually-hidden"> on Etherscan</span>
              </TransactionLink>{' '}
              in block {transaction.blockNumber.toString()}
            </Row>
            <Row label="Operation hash">
              <Value value={hash} label="operation hash" full />
            </Row>
          </dl>
        </section>
        {isMessageExpected && !message && <CardSkeleton />}
        {message && (
          <section className="card" aria-labelledby={`message-${hash}`}>
            <h2 id={`message-${hash}`}>What both keys signed</h2>
            <p>
              A message of the type {toWords(message.primaryType)}. Your browser built it again from the transaction,
              and compares the signatures with it.
            </p>
            <dl className="record">
              <MessageRows message={message} />
            </dl>
          </section>
        )}
      </div>
      {proof.data && (
        <>
          <div className="dash">
            {proof.data.isProven && key && verifier && (
              <Forgery
                operation={operation}
                transaction={transaction.hash}
                algorithm={key.algorithm}
                verifier={verifier}
                signedHash={proof.data.signedHash}
              />
            )}
            <section className="card" aria-labelledby={`checks-${hash}`}>
              <h2 id={`checks-${hash}`}>The checks</h2>
              <p>
                Your browser ran these with the transaction’s own data, not with a stored result. Each one shows what it
                compared.
              </p>
              <Button
                variant="secondary"
                pending={proof.isFetching}
                waiting="Running the checks…"
                onClick={() => proof.refetch()}
              >
                Run the checks again
              </Button>
              <details className="technical" open={!proof.data.isProven}>
                <summary>
                  {count(proof.data.checks, 'pass')} of {proof.data.checks.length} passed. See what was compared
                </summary>
                <Checks checks={proof.data.checks} />
              </details>
            </section>
          </div>
          <div className="card">
            <Technical title="Contracts, signatures, gas and events">
              <Evidence transaction={transaction} operation={operation} proof={proof.data} contracts={contracts} />
            </Technical>
          </div>
          <div className="actions">
            <Link className="button secondary" href={VAULT_PAGE[version]}>
              Go to the vault
            </Link>
            <Link className="button secondary" href="/proof">
              Check another payment
            </Link>
          </div>
        </>
      )}
    </>
  )
}

function Scope({ hash }: { hash: Hash }) {
  return (
    <section aria-labelledby="scope" className="card limits">
      <h2 id="scope">What this does not prove</h2>
      <ul>
        <li>
          Only the vault’s approval is post-quantum. The bundler’s transaction around it and Ethereum’s consensus still
          use classical cryptography.
        </li>
        <li>The on-chain verifiers are unaudited, and not for production.</li>
        <li>
          The data comes from the Sepolia node behind this website. To use your own node and your own copy of the
          checks, run <code>pnpm verify:tx {hash}</code> in the project’s folder.
        </li>
      </ul>
    </section>
  )
}

export function ProofScreen({ hash }: { hash: Hash }) {
  const { client } = useSession()
  const transaction = useQuery({
    queryKey: ['transaction', hash],
    queryFn: () => readTransaction(client, hash),
    staleTime: Number.POSITIVE_INFINITY,
  })
  const { data } = transaction
  return (
    <div className="dash proof">
      <h1>Was this payment signed twice?</h1>
      {transaction.isPending && <ProofSkeleton />}
      <ErrorNotice error={transaction.error}>
        <Button variant="secondary" onClick={() => transaction.refetch()}>
          Try again
        </Button>
        <Link href="/proof">Check another payment</Link>
      </ErrorNotice>
      {data?.impostors.map((address) => (
        <Notice key={address} kind="error">
          <p>
            The contract <span className="mono">{address}</span> reported two verified signatures in this transaction,
            but it sent no operation. Any contract can emit such an event, so it counts for nothing.
          </p>
        </Notice>
      ))}
      {data?.operations.length === 0 && (
        <div className="card empty">
          <p>
            No vault sent a payment in this{' '}
            <TransactionLink hash={hash}>
              transaction<span className="visually-hidden"> on Etherscan</span>
            </TransactionLink>
            , so there is nothing to prove.
          </p>
          <Link className="button primary" href="/proof">
            Check another payment
          </Link>
        </div>
      )}
      {data?.operations.map((operation) => (
        <OperationProof key={operation.hash} transaction={data} operation={operation} />
      ))}
      {data && data.operations.length > 0 && <Scope hash={hash} />}
    </div>
  )
}
