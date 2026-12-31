'use client'
import { askVerifierLive, isAlgorithmName, toVerifierForm, type WalletProvider } from '@pq-vault/signing'
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { type FormEvent, useMemo, useRef, useState } from 'react'
import type { Hash } from 'viem'
import { bytesToHex, hexToBytes } from 'viem'
import { verifyCommand } from '@/lib/commands.ts'
import { short } from '@/lib/format.ts'
import { useSession } from '@/lib/session.tsx'
import {
  hashOf,
  isValid,
  type SchemeName,
  type Signer,
  type SignerKey,
  snapSigner,
  temporarySigner,
} from '@/lib/signer.ts'
import { Measure } from '../landing/algorithms.tsx'
import { BlockLink, Command, RawAnswer, RawRequest } from '../live-check.tsx'
import { GetFlask, Step } from '../setup/start-steps.tsx'
import { AddressValue, Button, ErrorNotice, Notice, Steady, Technical, Value } from '../ui.tsx'
import { useFlaskConnector } from '../vault/use-vaults.ts'
import { SignatureBytes } from './signature-bytes.tsx'

const ALGORITHMS: readonly {
  name: SchemeName
  hint: string
  standard: string
  category: number
  key: number
  signature: number
}[] = [
  {
    name: 'ML-DSA-44',
    hint: 'A good first choice, with moderate sizes.',
    standard: 'NIST FIPS 204',
    category: 2,
    key: 1312,
    signature: 2420,
  },
  {
    name: 'ML-DSA-65',
    hint: 'Stronger than ML-DSA-44, and larger.',
    standard: 'NIST FIPS 204',
    category: 3,
    key: 1952,
    signature: 3309,
  },
  {
    name: 'SLH-DSA-SHA2-128s',
    hint: 'Relies only on a hash function. The largest signature.',
    standard: 'NIST FIPS 205',
    category: 1,
    key: 32,
    signature: 7856,
  },
  {
    name: 'Falcon-512',
    hint: 'The smallest signature. Its standard isn’t final yet.',
    standard: 'Not final yet',
    category: 1,
    key: 897,
    signature: 666,
  },
  {
    name: 'Falcon-1024',
    hint: 'The highest category, still compact. Its standard isn’t final yet.',
    standard: 'Not final yet',
    category: 5,
    key: 1793,
    signature: 1280,
  },
]
const LARGEST = Math.max(...ALGORITHMS.map(({ signature }) => signature))
const count = (value: number) => value.toLocaleString('en-US')

interface Signed {
  key: SignerKey
  message: string
  hash: Hash
  signature: Uint8Array
  isInSnap: boolean
  /** The byte that the visitor changed. */
  changed?: number
}

/** A byte whose change leaves a signature that Sepolia can be asked about. For Falcon-512, not every byte does. */
function pickByte(algorithm: SchemeName, signature: Uint8Array): number {
  const random = () => Math.floor(Math.random() * signature.length)
  let index = random()
  if (!isAlgorithmName(algorithm)) return index
  while (!toVerifierForm(algorithm, signature.with(index, (signature[index] as number) ^ 1))) index = random()
  return index
}

const RAW_NOTE = {
  now: 'This is what the page sent, and what came back:',
  before: 'This was the last answer, before your last change:',
}

/** Every check of the signature as it is now: the one in this page, and the one by the live contract on Sepolia. */
function Checkers({ signed, isGood }: { signed: Signed; isGood: boolean }) {
  const { client, deployment } = useSession()
  const { key, hash } = signed
  const { algorithm, publicKey } = key
  const verifier = isAlgorithmName(algorithm) ? deployment.v2.verifiers[algorithm].address : undefined
  const form = isAlgorithmName(algorithm) ? toVerifierForm(algorithm, signed.signature) : undefined
  const signature = bytesToHex(signed.signature)
  const live = useQuery({
    queryKey: ['live-verifier', verifier, hash, publicKey, signature],
    queryFn: () => {
      if (!isAlgorithmName(algorithm) || !verifier) throw new Error('no contract on Sepolia checks this algorithm.')
      return askVerifierLive(client, verifier, algorithm, { hash, signature, publicKey })
    },
    enabled: form !== undefined,
    // Each change is a new question, also when the visitor undoes it.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  })
  const { error, data: latest, isPlaceholderData: isAsking } = live
  /** The answer about the signature as it is now. `latest` can still be the one before it. */
  const data = form && !isAsking ? latest : undefined
  return (
    <>
      <table className="live-calls checkers">
        <thead>
          <tr>
            <th scope="col">Checked by</th>
            <th scope="col">Raw answer</th>
            <th scope="col">It means</th>
          </tr>
        </thead>
        <tbody>
          <tr data-answer={isGood ? 'accepted' : 'refused'}>
            <th scope="row">
              Your browser
              <span className="muted">With the library @noble/post-quantum</span>
            </th>
            <td data-label="Raw answer">
              <span className="mono">{String(isGood)}</span>
            </td>
            <td data-label="It means">
              <strong className="answer">{isGood ? 'Valid' : 'Refused'}</strong>
            </td>
          </tr>
          {verifier && (
            <tr data-answer={data ? (data.isAccepted ? 'accepted' : 'refused') : 'asking'}>
              <th scope="row">
                A contract on Sepolia
                <span className="muted">
                  <AddressValue address={verifier} label="verifier address" />
                </span>
              </th>
              <td data-label="Raw answer">
                <span className="answer-lines">
                  {data ? (
                    <>
                      <RawAnswer raw={data.raw} />
                      <span className="muted">
                        Block <BlockLink blockNumber={data.blockNumber} />
                      </span>
                      <span className="muted">{count(data.milliseconds)} ms</span>
                    </>
                  ) : (
                    <span className="muted">
                      {!form ? 'Not sent: this change broke the packing' : error ? 'No answer' : 'Asking…'}
                    </span>
                  )}
                </span>
              </td>
              <td data-label="It means">
                {data && <strong className="answer">{data.isAccepted ? 'Valid' : 'Refused'}</strong>}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {!verifier && (
        <p className="muted">Sepolia has no contract that checks {algorithm}, so only your browser checked it.</p>
      )}
      <ErrorNotice error={error}>
        <Button variant="secondary" onClick={() => live.refetch()}>
          Ask Sepolia again
        </Button>
      </ErrorNotice>
      {data && data.isAccepted !== isGood && (
        <Notice kind="error">
          <p>Your browser and the contract disagree. That should never happen, so please report it.</p>
        </Notice>
      )}
      {verifier && isAlgorithmName(algorithm) && (
        <Technical title="Repeat it without this website">
          {/* Without a form there is no command. Its room stays, so that a click on a square moves nothing. */}
          <div className="steady">
            {!form && (
              <p>
                This change broke the way that {algorithm} packs its numbers, so there is nothing left to send to the
                contract. Pick another square to ask Sepolia too.
              </p>
            )}
            <div className={form ? 'stack' : 'stack unseen'}>
              <p>
                This needs only <code>cast</code>, from Foundry. The copied text has the full key and signature. Both
                are public.
              </p>
              <Command label="the commands">
                {verifyCommand({
                  node: deployment.publicNode,
                  algorithm,
                  pqKeys: deployment.pqKeys,
                  verifier,
                  publicKey,
                  hash,
                  signature: form ?? signature,
                })}
              </Command>
            </div>
          </div>
          {latest && (
            <>
              <p>
                <Steady others={[RAW_NOTE.now, RAW_NOTE.before]}>{data ? RAW_NOTE.now : RAW_NOTE.before}</Steady>
              </p>
              <RawRequest answer={latest} />
              <p>
                <span className="mono">0x024ad318</span> means valid. It is the number of the contract’s own function{' '}
                <code>verify</code>. Everything else is a refusal. The call only reads: nothing was sent, and nothing is
                stored on Sepolia.
              </p>
            </>
          )}
        </Technical>
      )}
    </>
  )
}

function Result({ signed, onChange }: { signed: Signed; onChange: (index: number) => void }) {
  const { key, message, hash, signature, isInSnap, changed } = signed
  const isGood = useMemo(
    () => isValid(key.algorithm, signature, hash, key.publicKey),
    [key.algorithm, signature, hash, key.publicKey],
  )
  const broken = `You changed 1 of ${count(signature.length * 8)} bits, and the signature no longer counts.`
  return (
    <>
      <Notice kind={isGood ? 'success' : 'error'}>
        <p>
          <Steady others={[`Refused. ${broken}`]}>
            <strong>{isGood ? 'Valid.' : 'Refused.'}</strong>{' '}
            {isGood
              ? 'This key signed exactly this message.'
              : changed === undefined
                ? 'The signature does not fit this message and key.'
                : broken}
          </Steady>
        </p>
      </Notice>
      <p>
        {count(signature.length)} bytes, one for each square. Click a square to change a bit.
        {isAlgorithmName(key.algorithm) &&
          ' A contract on Sepolia checks each version too. It gets the public key, the signature and the hash of your message, not the message.'}
      </p>
      <Button
        labels={['Change one bit', 'Undo the change']}
        onClick={() => onChange(changed ?? pickByte(key.algorithm, signature))}
      >
        {changed === undefined ? 'Change one bit' : 'Undo the change'}
      </Button>
      <Checkers signed={signed} isGood={isGood} />
      <dl className="record">
        <div>
          <dt>Message</dt>
          <dd>{message}</dd>
        </div>
        <div>
          <dt>Changed</dt>
          <dd>
            <Steady others={[`Byte ${count(signature.length)}, from 0x00 to 0x00`]}>
              {changed === undefined ? (
                'Nothing'
              ) : (
                <>
                  Byte {count(changed + 1)}, from{' '}
                  <span className="mono">{bytesToHex(Uint8Array.of((signature[changed] as number) ^ 1))}</span> to{' '}
                  <span className="mono">{bytesToHex(signature.slice(changed, changed + 1))}</span>
                </>
              )}
            </Steady>
          </dd>
        </div>
        <div>
          <dt>Algorithm</dt>
          <dd>{key.algorithm}</dd>
        </div>
        <div>
          <dt>Signed by</dt>
          <dd>{isInSnap ? 'PQ Signer in MetaMask Flask' : 'A temporary key in this page'}</dd>
        </div>
        <div>
          <dt>Public key</dt>
          <dd>
            <Value value={key.publicKey} label="public key" />
          </dd>
        </div>
        <div>
          <dt>Signature</dt>
          <dd>
            <Value value={bytesToHex(signature)} label="signature" />
          </dd>
        </div>
      </dl>
    </>
  )
}

/** Create a key, sign, and see the check: two clicks, in MetaMask Flask or without it. */
export function SignerScreen() {
  const { isSettled } = useSession()
  const flask = useFlaskConnector()
  const [signer, setSigner] = useState<Signer>()
  const [keys, setKeys] = useState<readonly SignerKey[]>([])
  const [selected, setSelected] = useState<SignerKey>()
  const [algorithm, setAlgorithm] = useState<SchemeName>('ML-DSA-44')
  const [message, setMessage] = useState('I approve invoice 1042')
  const [signed, setSigned] = useState<Signed>()
  const panel = useRef<HTMLHeadingElement>(null)

  const open = async () => {
    const opened =
      signer ?? (flask ? await snapSigner((await flask.getProvider()) as WalletProvider) : temporarySigner())
    setSigner(opened)
    return opened
  }
  const use = (key: SignerKey | undefined) => {
    setSelected(key)
    setSigned(undefined)
  }
  const create = useMutation({
    mutationFn: async () => {
      const opened = await open()
      const labels = (await opened.listKeys()).map(({ label }) => label)
      // The Snap wants a different label for each key.
      let n = 1
      while (labels.includes(`${algorithm} key ${n}`)) n++
      const key = await opened.createKey(algorithm, `${algorithm} key ${n}`)
      setKeys(await opened.listKeys())
      use(key)
    },
  })
  const find = useMutation({
    mutationFn: async () => {
      const found = await (await open()).listKeys()
      if (!found.length) throw new Error('PQ Signer has no key yet. Create the first one.')
      setKeys(found)
      use(found.at(-1))
    },
  })
  const sign = useMutation({
    mutationFn: async (key: SignerKey) => {
      // Signing in the page can take seconds and blocks it, so the button changes first.
      await new Promise((resolve) => setTimeout(resolve, 50))
      const hash = hashOf(message)
      const signature = hexToBytes(await (signer as Signer).signHash(key.keyId, hash))
      setSigned({ key, message, hash, signature, isInSnap: (signer as Signer).isInSnap })
    },
    onSuccess: () => {
      panel.current?.focus({ preventScroll: true })
      panel.current?.closest('.panel')?.scrollIntoView({ block: 'nearest' })
    },
  })
  const change = (index: number) => {
    if (!signed) return
    const signature = signed.signature.slice()
    const { changed, ...rest } = signed
    const flip = (at: number) => {
      signature[at] = (signature[at] as number) ^ 1
    }
    if (changed !== undefined) flip(changed)
    if (index === changed) return setSigned({ ...rest, signature })
    flip(index)
    setSigned({ ...rest, signature, changed: index })
  }

  const current = !isSettled ? 0 : selected ? 3 : flask ? 2 : 1
  const stateOf = (step: number) => (step === current ? 'current' : 'waiting')
  const isBusy = create.isPending || find.isPending
  return (
    <div className="landing signer">
      <section className="hero" aria-labelledby="signer-title">
        <div className="hero-text">
          <h1 id="signer-title">Post-quantum signatures inside MetaMask</h1>
          <p className="lede">
            Create a key, sign a message and see it checked. PQ Signer adds five kinds of signature that are designed to
            resist quantum computers.
          </p>
        </div>
        <ol className="start-steps hero-start" data-settling={isSettled ? undefined : true}>
          <Step
            number={1}
            color="key-1"
            state={flask ? 'done' : stateOf(1)}
            title="Get MetaMask Flask"
            done="Installed"
          >
            <p>
              {flask
                ? 'MetaMask Flask is in this browser. PQ Signer adds your post-quantum keys to it.'
                : 'MetaMask’s edition for developers keeps your key. Use a new Chrome profile and a new wallet, without real funds.'}
            </p>
            {!flask && <GetFlask variant={selected ? 'secondary' : 'primary'} />}
          </Step>
          <Step
            number={2}
            color="key-2"
            state={selected ? 'done' : stateOf(2)}
            title="Create a key"
            done={selected && `${selected.algorithm} ready`}
          >
            <form
              className="step-form"
              onSubmit={(event: FormEvent) => {
                event.preventDefault()
                if (!isBusy) create.mutate()
              }}
            >
              <div className="field">
                <label htmlFor="algorithm">Algorithm</label>
                <select id="algorithm" value={algorithm} onChange={(e) => setAlgorithm(e.target.value as SchemeName)}>
                  {ALGORITHMS.map(({ name }) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
                <p>
                  <Steady others={ALGORITHMS.map(({ hint }) => hint)}>
                    {ALGORITHMS.find(({ name }) => name === algorithm)?.hint}
                  </Steady>
                </p>
              </div>
              <div className="start-action">
                <Button
                  type="submit"
                  variant={selected ? 'secondary' : 'primary'}
                  pending={create.isPending}
                  waiting={flask ? 'Waiting for MetaMask…' : 'Working…'}
                  labels={['Create the key', 'Create another key']}
                >
                  {selected ? 'Create another key' : 'Create the key'}
                </Button>
                {flask && !selected && (
                  <button type="button" className="link-button" disabled={isBusy} onClick={() => find.mutate()}>
                    Use a key I have
                  </button>
                )}
              </div>
              <p>
                {flask
                  ? 'MetaMask adds PQ Signer first if it is missing, then asks you to approve the key.'
                  : 'Without Flask, a real key is made in this page. It’s gone when you reload.'}
              </p>
            </form>
          </Step>
          <Step number={3} color="paid" state={stateOf(3)} title="Sign a message">
            <form
              className="step-form"
              onSubmit={(event: FormEvent) => {
                event.preventDefault()
                if (selected && !sign.isPending) sign.mutate(selected)
              }}
            >
              <div className="field">
                <label htmlFor="key">Key</label>
                <select
                  id="key"
                  disabled={!selected}
                  value={selected?.keyId}
                  onChange={(event) => use(keys.find(({ keyId }) => keyId === event.target.value))}
                >
                  {!selected && <option>Create one first</option>}
                  {keys.map(({ keyId, algorithm: name }) => (
                    <option key={keyId} value={keyId}>
                      {name}, {short(keyId)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="message">Your message</label>
                <input
                  id="message"
                  value={message}
                  maxLength={200}
                  autoComplete="off"
                  required
                  onChange={(event) => setMessage(event.target.value)}
                />
              </div>
              <div className="start-action">
                <Button
                  type="submit"
                  disabled={!selected}
                  pending={sign.isPending}
                  waiting={signer?.isInSnap ? 'Waiting for MetaMask…' : 'Working…'}
                >
                  Sign the message
                </Button>
              </div>
              {signer?.isInSnap && (
                <p>
                  Approve in MetaMask only if it shows this hash: <span className="mono">{hashOf(message)}</span>
                </p>
              )}
            </form>
          </Step>
        </ol>
        <div className="hero-start">
          <ErrorNotice error={create.error ?? find.error ?? sign.error} />
        </div>
      </section>

      <section className="panel signature-panel" aria-labelledby="signature-title">
        <div className="stack">
          <h2 id="signature-title" ref={panel} tabIndex={-1}>
            Your signature
          </h2>
          {signed ? (
            <Result key={signed.key.keyId + signed.hash} signed={signed} onChange={change} />
          ) : (
            <p>
              It appears here once you have signed, one square for each byte. Then change a bit, and see it refused.
            </p>
          )}
        </div>
        <SignatureBytes bytes={signed?.signature} changed={signed?.changed} onPick={change} />
      </section>

      <section className="panel algorithms" aria-labelledby="sizes-title">
        <div className="panel-head">
          <h2 id="sizes-title">Five algorithms, five trade-offs</h2>
          <p className="lede">
            The price of a post-quantum signature is its size. Ethereum’s ECDSA signature today has 65 bytes.
          </p>
        </div>
        <table>
          <thead>
            <tr>
              <th scope="col">Algorithm</th>
              <th scope="col">Standard</th>
              <th scope="col">Strength</th>
              <th scope="col">Public key</th>
              <th scope="col">Signature</th>
            </tr>
          </thead>
          <tbody>
            {ALGORITHMS.map(({ name, hint, standard, category, key, signature }) => (
              <tr key={name}>
                <th scope="row">
                  {name}
                  <span className="muted">{hint}</span>
                </th>
                <td data-label="Standard">{standard}</td>
                <td data-label="Strength">Category {category}</td>
                <td data-label="Public key">{count(key)} bytes</td>
                <td data-label="Signature" className="measure">
                  <Measure value={signature} max={LARGEST} unit="bytes" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted">NIST’s categories go from 1, as hard to break as AES-128, to 5, as hard as AES-256.</p>
      </section>

      <section className="panel limits" aria-labelledby="signer-limits">
        <h2 id="signer-limits">Security and limits</h2>
        <ul>
          <li>
            <strong>It has had no independent audit.</strong> That goes for PQ Signer and for its cryptography library.
            Use a wallet without real funds.
          </li>
          <li>
            <strong>You decide about every signature.</strong> A website only sends what should be signed. It never gets
            the secret key.
          </li>
          <li>
            <strong>Only these signatures are post-quantum.</strong> Your MetaMask accounts and transactions still use
            classical cryptography.
          </li>
          <li>
            <strong>Your recovery phrase holds these keys too.</strong> Whoever has it can sign with them.
          </li>
        </ul>
      </section>
    </div>
  )
}
