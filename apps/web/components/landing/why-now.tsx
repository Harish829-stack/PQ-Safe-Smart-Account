import { Technical } from '../ui.tsx'

const FIRST = 2024
const YEARS = 14

/** NIST's dates, drawn to scale: 7 years, 5 years, and the first 2 after the end. */
export function WhyNow() {
  const now = new Date()
  const year = now.getUTCFullYear() + now.getUTCMonth() / 12
  const today = Math.min(Math.max(year - FIRST, 0), YEARS)
  return (
    <section className="panel why-now" aria-labelledby="why-now">
      <div className="panel-head">
        <h2 id="why-now">Today’s signatures have an end date</h2>
        <p className="lede">
          NIST, the US standards body, has set the years in which ECDSA and RSA go out of use. Logins, payments and
          blockchains rely on them today.
        </p>
      </div>
      <figure className="timeline">
        <svg viewBox={`0 0 ${YEARS} 1`} preserveAspectRatio="none" aria-hidden="true">
          <rect className="phase-allowed" x="0" y="0" width="7" height="1" />
          <rect className="phase-deprecated" x="7" y="0" width="5" height="1" />
          <rect className="phase-disallowed" x="12" y="0" width="2" height="1" />
          <rect className="phase-today" x={today} y="0" width="0.05" height="1" />
        </svg>
        <ol>
          <li>
            <h3>Until 2030</h3>
            <p>Still allowed. The replacements have been final standards since August 2024. The dark mark is today.</p>
          </li>
          <li>
            <h3>After 2030: deprecated</h3>
            <p>Still possible, but at your own risk.</p>
          </li>
          <li>
            <h3>After 2035: disallowed</h3>
            <p>No longer allowed.</p>
          </li>
        </ol>
      </figure>
      <p className="lede">
        <strong>A blockchain can’t wait for the last year.</strong> An account shows its public key with its first
        payment, and that record stays public for good. There is no password to reset later.
      </p>
      <Technical title="Sources, and what the dates cover">
        <ul className="plain">
          <li>
            <a href="https://csrc.nist.gov/pubs/ir/8547/final" target="_blank" rel="noreferrer">
              NIST IR 8547
            </a>
            , final since October 2026, deprecates all quantum-vulnerable signatures after 2030, including ECDSA, EdDSA
            and RSA at every strength, and disallows them after 2035. Some US federal systems have earlier deadlines.
          </li>
          <li>
            The dates bind users of NIST’s standards, above all US federal agencies. They don’t bind Ethereum. But
            Ethereum’s accounts use ECDSA too, on the curve secp256k1, and Shor’s algorithm breaks it in the same way.
          </li>
          <li>
            The replacements for signatures are ML-DSA (
            <a href="https://csrc.nist.gov/pubs/fips/204/final" target="_blank" rel="noreferrer">
              FIPS 204
            </a>
            ) and SLH-DSA (
            <a href="https://csrc.nist.gov/pubs/fips/205/final" target="_blank" rel="noreferrer">
              FIPS 205
            </a>
            ). Falcon’s standard is not final yet.
          </li>
          <li>
            Nobody knows when a large enough quantum computer will exist. A{' '}
            <a href="https://arxiv.org/abs/2603.28846" target="_blank" rel="noreferrer">
              2026 paper led by Google Quantum AI
            </a>{' '}
            estimates that fewer than half a million physical qubits could break a 256-bit elliptic curve key in
            minutes. No machine today is close to that size.
          </li>
        </ul>
      </Technical>
    </section>
  )
}
