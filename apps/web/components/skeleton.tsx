export const CardSkeleton = ({ className = '' }: { className?: string }) => (
  <div className={`card skeleton ${className}`} />
)

/** The vault before its values are there. The cards already stand where they will stay. */
export const VaultSkeleton = () => (
  <>
    <p className="visually-hidden" role="status">
      Reading your wallet…
    </p>
    <div className="overview-cards" aria-hidden="true">
      <CardSkeleton className="paid balance-card" />
      <CardSkeleton className="key-1" />
      <CardSkeleton className="key-2" />
    </div>
    <div className="work" aria-hidden="true">
      <CardSkeleton className="tall" />
      <CardSkeleton className="tall" />
    </div>
  </>
)

export const ProofSkeleton = () => (
  <>
    <p className="visually-hidden" role="status">
      Reading the transaction from Sepolia…
    </p>
    <div className="card paid skeleton" aria-hidden="true" />
    <div className="halves" aria-hidden="true">
      <CardSkeleton className="tall" />
      <CardSkeleton className="tall" />
    </div>
  </>
)

/** For any page that the browser did not fetch in advance. */
export const PageSkeleton = () => (
  <div className="dash">
    <p className="visually-hidden" role="status">
      Loading the page…
    </p>
    <CardSkeleton className="tall" />
    <div className="halves" aria-hidden="true">
      <CardSkeleton />
      <CardSkeleton />
    </div>
  </div>
)
