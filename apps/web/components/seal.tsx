/** What a signature's circle shows: nothing yet, being asked for, given, forged, or refused by its check. */
export type SealState = 'empty' | 'waiting' | 'signed' | 'forged' | 'failed'

/**
 * Two circles, one for each signature. Only where both are filled is there something that the vault accepts. It is the
 * mark of the product, and it shows how far a payment is.
 */
export function Seal({
  first,
  second,
  isPaid = first === 'signed' && second === 'signed',
  label,
}: {
  first: SealState
  second?: SealState
  /** Whether the vault has accepted both. Until then, two signatures are only two signatures. */
  isPaid?: boolean
  label?: string
}) {
  const areBothSigned = first === 'signed' && second === 'signed'
  return (
    <svg
      className="seal"
      viewBox={second ? '0 0 200 128' : '36 0 128 128'}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <circle className="seal-1" data-state={first} cx={second ? 66 : 100} cy="64" r="60" />
      {second && (
        <>
          <circle className="seal-2" data-state={second} cx="134" cy="64" r="60" />
          <path
            className="seal-both"
            data-state={isPaid ? 'paid' : areBothSigned ? 'signed' : undefined}
            d="M100 14.56A60 60 0 0 1 100 113.44A60 60 0 0 1 100 14.56Z"
          />
          {second === 'failed' && <path className="seal-cross" d="M136 50l28 28M164 50l-28 28" />}
          {isPaid && <path className="seal-check" d="M88 65l9 9 16-18" />}
        </>
      )}
    </svg>
  )
}
