import Link from 'next/link'
import { SNAP_PAGE } from '@/lib/links.ts'
import { AddressValue, Technical } from '../ui.tsx'

const REPOSITORY = 'https://github.com/Harish829-stack/PQ-Safe-Smart-Account'

/** Every payment is in docs/EVIDENCE.md, with the gas from its receipt. */
const ALGORITHMS = [
  {
    name: 'ML-DSA-44',
    choose: 'A first choice, with moderate sizes',
    standard: 'FIPS 204, final',
    signature: '2,420 bytes',
    gas: '1,592,216',
    payment: '0x55fd0e749addf22533955dddb56ef41fa5d780aab4978482998d0c10312ed5ca',
  },
  {
    name: 'ML-DSA-65',
    choose: 'More strength, for larger sizes',
    standard: 'FIPS 204, final',
    signature: '3,309 bytes',
    gas: '2,730,904',
    payment: '0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb',
  },
  {
    name: 'SLH-DSA-SHA2-128s',
    choose: 'The fewest assumptions: it relies only on a hash function',
    standard: 'FIPS 205, final',
    signature: '7,856 bytes',
    gas: '764,479',
    payment: '0x674766d269f44ee53a18a121bd2f4a7ef664a4aeb39ef334a4213eb30e05b976',
  },
  {
    name: 'Falcon-512',
    choose: 'The smallest signature and the cheapest payment',
    standard: 'Not final yet',
    signature: '666 bytes',
    gas: '483,858',
    payment: '0x57550aedcd3817018c5ef9c407bd75d4a30eb0328e6108f8a6346d30dd5aef9a',
  },
] as const

export function OurWork() {
  return (
    <section aria-labelledby="our-work" className="our-work">
      <h2 id="our-work">We have built this, not just read about it</h2>
      <p className="lede">
        Four post-quantum algorithms have approved real payments from our vaults on Ethereum’s Sepolia testnet. Open any
        of them, and your browser checks it again.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Algorithm</th>
            <th scope="col">Choose it for</th>
            <th scope="col">Standard</th>
            <th scope="col" className="number">
              Signature
            </th>
            <th scope="col" className="number">
              Gas used
            </th>
            <th scope="col">Proof</th>
          </tr>
        </thead>
        <tbody>
          {ALGORITHMS.map(({ name, choose, standard, signature, gas, payment }) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td data-label="Choose it for">{choose}</td>
              <td data-label="Standard">{standard}</td>
              <td data-label="Signature" className="number">
                {signature}
              </td>
              <td data-label="Gas used" className="number">
                {gas}
              </td>
              <td>
                <Link href={`/proof/${payment}`}>
                  See the payment<span className="visually-hidden"> with {name}</span>
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="built">
        <div>
          <h3>A vault that can change its algorithm</h3>
          <p>
            One vault moved through all four algorithms and kept its address and its money.{' '}
            <Link href="/proof/0x49c1cf24f1826fbba0f1c77e01bdaadb689c861cd2dfccf6347cccd96a832fba">See a change</Link>
          </p>
        </div>
        <div>
          <h3>Our own signer for MetaMask</h3>
          <p>
            PQ Signer adds five post-quantum algorithms to MetaMask Flask, and shows you the payment before it signs.{' '}
            <a href={SNAP_PAGE} target="_blank" rel="noreferrer">
              Try it in the browser
            </a>
          </p>
        </div>
        <div>
          <h3>Proof instead of promises</h3>
          <p>
            Eight checks run on your side with data from the chain, in the browser or in a terminal.{' '}
            <Link href="/proof">Check a payment</Link>
          </p>
        </div>
      </div>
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
            the four verifiers fixed in its factory. A change needs both current keys, and a signature by the new one.
          </li>
          <li>
            All five of the Snap’s algorithms were compared with the independent library liboqs, and the three with
            final standards also passed NIST’s ACVP test data.{' '}
            <a href={`${REPOSITORY}/blob/main/snap/README.md`} target="_blank" rel="noreferrer">
              See the results
            </a>
          </li>
          <li>
            The verifiers come from ZKNox and Parallax Protocol, pinned to exact commits. We did not write our own
            cryptography. They are unaudited, and so are our contracts.
          </li>
        </ul>
      </Technical>
    </section>
  )
}

export function Vision() {
  return (
    <section aria-labelledby="vision" className="vision">
      <h2 id="vision">Cryptography will change again. Your account shouldn’t have to.</h2>
      <ol>
        <li>
          <h3>Two signatures today</h3>
          <p>
            If one algorithm is broken, by a quantum computer or by a mathematician, the other still guards the money.
          </p>
        </li>
        <li>
          <h3>A new algorithm when needed</h3>
          <p>
            The address stays, the money stays, and only the key is replaced. Our second vault already does this on
            Sepolia.
          </p>
        </li>
        <li>
          <h3>Built into the network next</h3>
          <p>
            Ethereum’s developers are{' '}
            <a href="https://pq.ethereum.org" target="_blank" rel="noreferrer">
              testing post-quantum accounts
            </a>
            . Once the network checks these signatures itself, payments should cost far less. We build so that we can
            move to it.
          </p>
        </li>
      </ol>
    </section>
  )
}
