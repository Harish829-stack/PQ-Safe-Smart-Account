const Card = ({ className = '' }: { className?: string }) => <div className={`card skeleton ${className}`} />

/** The vault before its values are there. The cards already stand where they will stay. */
export const VaultSkeleton = () => (
  <>
    <p className="visually-hidden" role="status">
      Reading your wallet…
    </p>
    <div className="overview-cards" aria-hidden="true">
      <Card className="paid balance-card" />
      <Card className="key-1" />
      <Card className="key-2" />
    </div>
    <div className="work" aria-hidden="true">
      <Card className="tall" />
      <Card className="tall" />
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
      <Card className="tall" />
      <Card className="tall" />
    </div>
  </>
)

/** For any page that the browser did not fetch in advance. */
export const PageSkeleton = () => (
  <div className="dash">
    <p className="visually-hidden" role="status">
      Loading the page…
    </p>
    <Card className="tall" />
    <div className="halves" aria-hidden="true">
      <Card />
      <Card />
    </div>
  </div>
)
