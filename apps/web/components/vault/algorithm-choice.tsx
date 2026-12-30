'use client'
import { ALGORITHM_NAMES, ALGORITHMS, type AlgorithmName } from '@pq-vault/signing'

/** Gas is measured with one operation in a bundle, on a local chain with Sepolia's rules. See docs/VERSION_2.md and docs/VERSION_3.md. */
const ABOUT: Record<AlgorithmName, { gas: string; text: string }> = {
  'ML-DSA-44': { gas: '1.6 million', text: 'Lattices. The smaller size of the main standard.' },
  'ML-DSA-65': { gas: '2.7 million', text: 'Lattices. The strongest one here, and the one of version 1.' },
  'SLH-DSA-SHA2-128s': { gas: '0.75 to 1 million', text: 'Hashes only, so it needs the fewest assumptions.' },
  'Falcon-512': { gas: '0.46 to 0.68 million', text: 'Lattices. The cheapest, but its standard is not final.' },
}

export function AlgorithmChoice({
  legend,
  value,
  onChange,
  disabled,
}: {
  legend: string
  value: AlgorithmName
  onChange: (algorithm: AlgorithmName) => void
  disabled?: boolean
}) {
  return (
    <fieldset disabled={disabled}>
      <legend>{legend}</legend>
      {ALGORITHM_NAMES.map((name) => (
        <label key={name} className="choice wide">
          <input type="radio" name="algorithm" value={name} checked={name === value} onChange={() => onChange(name)} />
          <span>
            <strong>{name}</strong>{' '}
            <span className="muted">
              NIST category {ALGORITHMS[name].category}, about {ABOUT[name].gas} gas per payment. {ABOUT[name].text}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

/** One line for each, for somebody who chooses for the first time. */
const SHORT: Record<AlgorithmName, string> = {
  'ML-DSA-44': 'NIST standard. A good first choice.',
  'ML-DSA-65': 'NIST standard. Stronger, and dearer to use.',
  'SLH-DSA-SHA2-128s': 'NIST standard. Relies on a hash function only.',
  'Falcon-512': 'Cheapest to use. Its standard is not final.',
}

export function AlgorithmTiles({
  legend,
  value,
  onChange,
  disabled,
  without,
}: {
  legend: string
  value: AlgorithmName
  onChange: (algorithm: AlgorithmName) => void
  disabled?: boolean
  /** The one that is in use already. */
  without?: AlgorithmName
}) {
  return (
    <fieldset className="tiles" disabled={disabled}>
      <legend>{legend}</legend>
      {ALGORITHM_NAMES.filter((name) => name !== without).map((name) => (
        <label key={name} className="tile">
          <input type="radio" name="algorithm" value={name} checked={name === value} onChange={() => onChange(name)} />
          <strong>{name}</strong>
          <span className="muted">{SHORT[name]}</span>
        </label>
      ))}
    </fieldset>
  )
}
