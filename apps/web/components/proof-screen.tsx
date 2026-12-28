'use client'
import {
  type Check,
  decodeCalls,
  type ForgeryAttempt,
  type KnownContracts,
  type Proof,
  proveOperation,
  type ReportedOperation,
  type ReportedTransaction,
  readTransaction,
  tryToForge,
  vaultAbi,
} from '@pq-vault/signing'
import { useMutation, useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import type { ReactNode } from 'react'
import type { Hash } from 'viem'
import { formatBytes, formatEth, formatExactEth, formatGas, short } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import { AddressValue, Button, ErrorNotice, Notice, TransactionLink, Value } from './ui.tsx'

const STATUS = { pass: 'Passed', fail: 'Failed', 'not-run': 'Did not run' } as const

const count = (checks: readonly Check[], status: Check['status']) => checks.filter((c) => c.status === status).length

function useKnownContracts(): KnownContracts {
  const { factory, verifier, verifierCodeHash, fromBlock } = useSession().deployment
  return { factory, verifier, verifierCodeHash, fromBlock: BigInt(fromBlock) }
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
)

function Verdict({ checks, isProven }: Proof) {
  if (isProven)
    return (
      <Notice kind="success">
        <p>
          This transfer was approved by two signatures: ECDSA and ML-DSA-65, a NIST post-quantum standard. The vault
          checked both on-chain before moving funds.
        </p>
        <p>Your browser just repeated the checks. All {checks.length} passed.</p>
      </Notice>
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

const ASKED = { verifier: 'The ML-DSA verifier', vault: 'The vault' } as const

function AttemptRow({ askedContract, isForged, isAccepted, answer }: ForgeryAttempt) {
  return (
    <tr>
      <td>{ASKED[askedContract]}</td>
      <td data-label="ECDSA signature">{askedContract === 'vault' ? 'Valid' : 'Not part of this call'}</td>
      <td data-label="ML-DSA signature">{isForged ? 'Changed' : 'Real'}</td>
      <td data-label="Answer">
        <strong>{isAccepted ? 'Accepted' : 'Refused'}</strong> <span className="mono">{answer}</span>
      </td>
    </tr>
  )
}

function Forgery({ operation }: { operation: ReportedOperation }) {
  const { client } = useSession()
  const contracts = useKnownContracts()
  const forgery = useMutation({ mutationFn: () => tryToForge(client, contracts, operation) })
  const { data } = forgery
  return (
    <section aria-labelledby={`forge-${operation.hash}`}>
      <h2 id={`forge-${operation.hash}`}>Try to forge it</h2>
      <p>
        This changes one byte of the ML-DSA signature, picked at random, and asks the live contracts on Sepolia again.
        The calls only read, so nothing is sent.
      </p>
      <Button
        variant="secondary"
        pending={forgery.isPending && 'Asking the contracts…'}
        onClick={() => forgery.mutate()}
      >
        {data ? 'Change another byte' : 'Change one byte and ask again'}
      </Button>
      <ErrorNotice error={forgery.error} />
      {data && (
        <>
          <table>
            <thead>
              <tr>
                <th scope="col">Asked</th>
                <th scope="col">ECDSA signature</th>
                <th scope="col">ML-DSA signature</th>
                <th scope="col">Answer</th>
              </tr>
            </thead>
            <tbody>
              {data.attempts.map((attempt) => (
                <AttemptRow key={`${attempt.askedContract}-${attempt.isForged}`} {...attempt} />
              ))}
            </tbody>
          </table>
          {data.isAsExpected ? (
            <Notice kind="success">
              <p>
                Byte {(data.position + 1).toLocaleString('en-US')} of 3,309 was changed from{' '}
                <span className="mono">{data.before}</span> to <span className="mono">{data.after}</span>, and both
                contracts refused it. The last row is what somebody gets who can already forge ECDSA signatures: without
                the ML-DSA key, the vault still does not pay.
              </p>
            </Notice>
          ) : (
            <Notice kind="error">
              <p>
                This is not the expected result. Both contracts should accept the real signature and refuse the changed
                one. Do not rely on this vault.
              </p>
            </Notice>
          )}
        </>
      )}
    </section>
  )
}

function Evidence({
  transaction,
  operation: { packed, hash, vaultReports, entryPointReport },
  proof: { signature, creation },
}: {
  transaction: ReportedTransaction
  operation: ReportedOperation
  proof: Proof
}) {
  const { client } = useSession()
  const contracts = useKnownContracts()
  const profile = useQuery({
    queryKey: ['profile', packed.sender],
    queryFn: () => client.readContract({ address: packed.sender, abi: vaultAbi, functionName: 'securityProfile' }),
    staleTime: Number.POSITIVE_INFINITY,
  })
  const [report] = vaultReports
  return (
    <section aria-labelledby={`evidence-${hash}`}>
      <h2 id={`evidence-${hash}`}>Technical evidence</h2>
      <dl className="record">
        <Row label="Post-quantum scheme">
          {profile.data
            ? `${profile.data[1]}, ${profile.data[2]}, category ${profile.data[3]}`
            : profile.error
              ? 'The vault did not answer'
              : 'Reading the vault…'}
        </Row>
        <Row label="ML-DSA verifier">
          <AddressValue address={contracts.verifier} label="verifier address" full />
        </Row>
        <Row label="Vault factory">
          <AddressValue address={contracts.factory} label="factory address" full />
        </Row>
        {signature && (
          <>
            <Row label="ECDSA signature">
              <Value value={signature.ecdsa} label="ECDSA signature" /> {formatBytes(signature.ecdsa)}
            </Row>
            <Row label="ML-DSA-65 signature">
              <Value value={signature.mldsa} label="ML-DSA-65 signature" /> {formatBytes(signature.mldsa)}
            </Row>
          </>
        )}
        {creation && (
          <Row label="ML-DSA-65 public key">
            <Value value={creation.mldsaPublicKey} label="ML-DSA-65 public key" />{' '}
            {formatBytes(creation.mldsaPublicKey)}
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

function OperationProof({
  transaction,
  operation,
}: {
  transaction: ReportedTransaction
  operation: ReportedOperation
}) {
  const { client } = useSession()
  const contracts = useKnownContracts()
  const { packed, hash } = operation
  const proof = useQuery({
    queryKey: ['proof', contracts.factory, transaction.hash, hash],
    queryFn: () => proveOperation(client, contracts, transaction, operation),
    staleTime: Number.POSITIVE_INFINITY,
  })
  const calls = decodeCalls(packed.callData)
  return (
    <>
      {proof.isFetching ? (
        <Notice kind="info">
          <p>Checking both signatures in your browser…</p>
        </Notice>
      ) : (
        proof.data && <Verdict {...proof.data} />
      )}
      <ErrorNotice error={proof.error} />
      <dl className="record">
        {calls?.map(({ to, value, data }, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the calls never change, and two can be the same
          <Row key={index} label="Payment">
            <span className="amount">{formatExactEth(value)}</span> to{' '}
            <AddressValue address={to} label="recipient address" full />
            {data !== '0x' && ` with ${formatBytes(data)} of data for that contract`}
          </Row>
        ))}
        <Row label="From the vault">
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
      {proof.data && (
        <>
          <section aria-labelledby={`checks-${hash}`}>
            <h2 id={`checks-${hash}`}>The checks</h2>
            <p>
              Your browser ran these with the transaction’s own data, not with a stored result. Each one shows what it
              compared.
            </p>
            <Checks checks={proof.data.checks} />
            <Button
              variant="secondary"
              pending={proof.isFetching && 'Running the checks…'}
              onClick={() => proof.refetch()}
            >
              Run the checks again
            </Button>
          </section>
          {proof.data.isProven && <Forgery operation={operation} />}
          <Evidence transaction={transaction} operation={operation} proof={proof.data} />
        </>
      )}
    </>
  )
}

function Scope({ hash }: { hash: Hash }) {
  return (
    <section aria-labelledby="scope" className="limits">
      <h2 id="scope">What this does not prove</h2>
      <ul>
        <li>
          Only the vault’s approval is post-quantum. The bundler’s transaction around it and Ethereum’s consensus still
          use classical cryptography.
        </li>
        <li>The on-chain ML-DSA verifier is unaudited, and its authors say that it is not for production.</li>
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
    <>
      <h1>Was this payment signed twice?</h1>
      {transaction.isPending && <p role="status">Reading the transaction from Sepolia…</p>}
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
        <div className="empty">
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
    </>
  )
}
