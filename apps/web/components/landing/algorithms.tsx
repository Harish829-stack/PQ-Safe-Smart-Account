import Link from 'next/link'
import { REPOSITORY, SNAP_PAGE } from '@/lib/links.ts'
import { AddressValue, Technical } from '../ui.tsx'

/** Every payment is in docs/EVIDENCE.md, with the gas from its receipt. */
export const ALGORITHMS = [
  {
    name: 'ML-DSA-44',
    choose: 'Our default, with moderate sizes',
    standard: 'NIST FIPS 204',
    signature: 2_420,
    gas: 1_592_216,
    payment: '0x55fd0e749addf22533955dddb56ef41fa5d780aab4978482998d0c10312ed5ca',
  },
  {
    name: 'ML-DSA-65',
    choose: 'More strength, for larger sizes',
    standard: 'NIST FIPS 204',
    signature: 3_309,
    gas: 2_730_904,
    payment: '0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb',
  },
  {
    name: 'SLH-DSA-SHA2-128s',
    choose: 'The fewest assumptions: only a hash function',
    standard: 'NIST FIPS 205',
    signature: 7_856,
    gas: 764_479,
    payment: '0x674766d269f44ee53a18a121bd2f4a7ef664a4aeb39ef334a4213eb30e05b976',
  },
  {
    name: 'Falcon-512',
    choose: 'The smallest signature and the cheapest payment',
    standard: 'Not final yet',
    signature: 666,
    gas: 483_858,
    payment: '0x57550aedcd3817018c5ef9c407bd75d4a30eb0328e6108f8a6346d30dd5aef9a',
  },
] as const

const most = (key: 'signature' | 'gas') => Math.max(...ALGORITHMS.map((algorithm) => algorithm[key]))

/** The number, and a bar that compares it with the others in its column. */
function Measure({ value, max, unit }: { value: number; max: number; unit?: string }) {
  return (
    <>
      {value.toLocaleString('en-US')}
      {unit && ` ${unit}`}
      <svg className="bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
        <rect width="100" height="4" />
        <rect className="bar-value" width={(100 * value) / max} height="4" />
      </svg>
    </>
  )
}

export function Algorithms() {
  return (
    <section aria-labelledby="algorithms" className="panel algorithms">
      <div className="panel-head">
        <h2 id="algorithms">Four post-quantum algorithms, each with a real payment</h2>
        <p className="lede">
          One vault has paid with all four on Sepolia, and it kept its address and its money at every change. Open a
          payment, and your browser checks both signatures again.
        </p>
      </div>
      <table>
        <thead>
          <tr>
            <th scope="col">Algorithm</th>
            <th scope="col">Standard</th>
            <th scope="col">Signature size</th>
            <th scope="col">Gas for a payment</th>
            <th scope="col">Proof</th>
          </tr>
        </thead>
        <tbody>
          {ALGORITHMS.map(({ name, choose, standard, signature, gas, payment }) => (
            <tr key={name}>
              <th scope="row">
                {name}
                <span className="muted">{choose}</span>
              </th>
              <td data-label="Standard">{standard}</td>
              <td data-label="Signature size" className="measure">
                <Measure value={signature} max={most('signature')} unit="bytes" />
              </td>
              <td data-label="Gas for a payment" className="measure">
                <Measure value={gas} max={most('gas')} />
              </td>
              <td>
                <Link href={`/proof/${payment}`}>
                  Check it<span className="visually-hidden">: the payment with {name}</span>
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Technical title="For your engineers">
        <ul className="plain">
          <li>
            <a href={REPOSITORY} target="_blank" rel="noreferrer">
              All source code
            </a>
            , with the architecture, the threat model, every design decision and the evidence for each payment.
          </li>
          <li>
            The vault with four algorithms:{' '}
            <AddressValue address="0x80C8aE18e715fcf8531344b505646708FAb4C285" label="vault address" />. It accepts only
            the four verifiers fixed in its factory. A change needs both current keys, and a signature by the new one.{' '}
            <Link href="/proof/0x49c1cf24f1826fbba0f1c77e01bdaadb689c861cd2dfccf6347cccd96a832fba">
              See such a change
            </Link>
            . The ML-DSA-65 payment in the table came from our first vault.
          </li>
          <li>
            <a href={SNAP_PAGE} target="_blank" rel="noreferrer">
              PQ Signer
            </a>
            , our signer for MetaMask, has five algorithms. All of them were compared with the independent library
            liboqs, and the three with final standards also passed NIST’s ACVP test data.{' '}
            <a href={`${REPOSITORY}/blob/main/snap/README.md`} target="_blank" rel="noreferrer">
              See the results
            </a>
          </li>
          <li>
            The verifiers come from ZKNox and Parallax Protocol, pinned to exact commits. We did not write our own
            cryptography. They are unaudited, and so are our contracts.
          </li>
          <li>
            Ethereum’s developers are{' '}
            <a href="https://pq.ethereum.org" target="_blank" rel="noreferrer">
              testing post-quantum accounts
            </a>
            . Once the network checks these signatures itself, payments should cost far less.
          </li>
        </ul>
      </Technical>
    </section>
  )
}
