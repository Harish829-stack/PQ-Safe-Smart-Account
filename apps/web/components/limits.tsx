/** Everything that somebody has to know before relying on the vault, one click away on its own page. */
export const LimitsDetails = () => (
  <details className="limits-details">
    <summary>Security and limits</summary>
    <Limits version={3} />
  </details>
)

const GAS = { 1: 'about 2.7', 2: '0.46 to 2.7', 3: '0.7 to 2.7' } as const

/** What the vault protects and what it does not. The README states the same limits. */
export function Limits({ version }: { version: 1 | 2 | 3 }) {
  return (
    <section aria-labelledby="limits" className="limits panel">
      <h2 id="limits">Security and limits</h2>
      <ul>
        <li>
          <strong>Only the vault’s approval is post-quantum.</strong> The transaction that carries it, and Ethereum’s
          consensus, still use classical cryptography.
        </li>
        <li>
          <strong>Your MetaMask account is not protected.</strong> Only ETH inside the vault needs both signatures.
        </li>
        <li>
          <strong>Nothing here is audited.</strong> The contracts and the on-chain verifiers are for testing, not for
          real money.
        </li>
        {version === 1 ? (
          <>
            <li>
              <strong>Losing either key locks the vault.</strong> Your MetaMask recovery phrase does not restore the
              ML-DSA key.
            </li>
            <li>
              <strong>Keys cannot be changed.</strong> To use new keys, create a new vault and send the ETH there.
            </li>
            <li>
              <strong>The Snap signs the hash that a website gives it,</strong> and shows only its first characters.
              Compare them with this app before you approve. Refuse any request to export or delete the key. This app
              never asks for that.
            </li>
          </>
        ) : (
          <>
            <li>
              <strong>Losing either key locks the vault.</strong>{' '}
              {version === 3 ? 'Both keys can be replaced' : 'The algorithm can be changed'}, but that needs both
              current keys.
            </li>
            <li>
              <strong>One recovery phrase holds both keys.</strong> Whoever has your MetaMask Flask recovery phrase can
              sign with both.
            </li>
          </>
        )}
        <li>
          <strong>Payments use a lot of gas,</strong> {GAS[version]} million each. The post-quantum key and signature
          travel with every payment, and their size sets most of the price.
        </li>
      </ul>
    </section>
  )
}
