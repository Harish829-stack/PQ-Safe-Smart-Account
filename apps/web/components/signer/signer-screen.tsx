'use client'
import type { WalletProvider } from '@pq-vault/signing'
import { useMutation } from '@tanstack/react-query'
import { type FormEvent, useRef, useState } from 'react'
import type { Hash } from 'viem'
import { bytesToHex, hexToBytes } from 'viem'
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
import { GetFlask, Step } from '../setup/start-steps.tsx'
import { Button, ErrorNotice, Notice, Value } from '../ui.tsx'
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

function Result({ signed, onChange }: { signed: Signed; onChange: (index: number) => void }) {
  const { key, message, hash, signature, isInSnap, changed } = signed
  const isGood = isValid(key.algorithm, signature, hash, key.publicKey)
  return (
    <>
      <Notice kind={isGood ? 'success' : 'error'}>
        <p>
          <strong>{isGood ? 'Valid.' : 'Refused.'}</strong>{' '}
          {isGood
            ? 'This key signed exactly this message.'
            : changed === undefined
              ? 'The signature does not fit this message and key.'
              : `You changed 1 of ${count(signature.length * 8)} bits, and the signature no longer counts.`}
        </p>
      </Notice>
      <p>{count(signature.length)} bytes, one for each square. Click a square to change a bit.</p>
      <Button onClick={() => onChange(changed ?? Math.floor(Math.random() * signature.length))}>
        {changed === undefined ? 'Change one bit' : 'Undo the change'}
      </Button>
      <dl className="record">
        <div>
          <dt>Message</dt>
          <dd>{message}</dd>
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
                <p>{ALGORITHMS.find(({ name }) => name === algorithm)?.hint}</p>
              </div>
              <div className="start-action">
                <Button
                  type="submit"
                  variant={selected ? 'secondary' : 'primary'}
                  pending={create.isPending && (flask ? 'Waiting for MetaMask…' : 'Working…')}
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
              {keys.length > 1 && (
                <div className="field">
                  <label htmlFor="key">Key</label>
                  <select
                    id="key"
                    value={selected?.keyId}
                    onChange={(event) => use(keys.find(({ keyId }) => keyId === event.target.value))}
                  >
                    {keys.map(({ keyId, algorithm: name }) => (
                      <option key={keyId} value={keyId}>
                        {name}, {short(keyId)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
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
                  pending={sign.isPending && (signer?.isInSnap ? 'Waiting for MetaMask…' : 'Working…')}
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
            <Result signed={signed} onChange={change} />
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
