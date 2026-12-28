/** What the vault protects and what it does not. The README states the same limits. */
export function Limits() {
  return (
    <section aria-labelledby="limits" className="limits">
      <h2 id="limits">What this does and does not protect</h2>
      <ul>
        <li>
          <strong>Only the vault’s approval is post-quantum.</strong> The transaction that carries it, and Ethereum’s
          consensus, still use classical cryptography.
        </li>
        <li>
          <strong>Your MetaMask account is not protected.</strong> Only ETH inside the vault needs both signatures.
        </li>
        <li>
          <strong>The ML-DSA verifier is unaudited.</strong> Its authors say it is not for production.
        </li>
        <li>
          <strong>Losing either key locks the vault.</strong> Your MetaMask recovery phrase does not restore the ML-DSA
          key.
        </li>
        <li>
          <strong>Keys cannot be changed.</strong> To use new keys, create a new vault and send the ETH there.
        </li>
        <li>
          <strong>Payments use a lot of gas,</strong> about 2.7 million each. The ML-DSA key and signature travel with
          every payment, and their size sets the price. Ethereum has no date yet for a built-in ML-DSA check.
        </li>
        <li>
          <strong>The Snap signs the hash that a website gives it,</strong> and shows only its first characters. Compare
          them with this app before you approve. Refuse any request to export or delete the key. This app never asks for
          that.
        </li>
      </ul>
    </section>
  )
}
