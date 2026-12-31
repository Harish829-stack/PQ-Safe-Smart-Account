'use client'

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <h1>This page stopped working</h1>
      <p>
        Your vault is not affected. If a payment was already submitted, check the vault's history before sending again.
      </p>
      <button type="button" className="button primary" onClick={reset}>
        Load the page again
      </button>
    </>
  )
}
