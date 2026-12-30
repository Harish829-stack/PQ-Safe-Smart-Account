import { Technical } from '../ui.tsx'

/** Made by media/render.mjs. The text in the video is also below it, for everyone who can't watch it. */
export function FlowVideo() {
  return (
    <section id="how-it-works" aria-labelledby="how-title" className="panel how">
      <div className="panel-head">
        <h2 id="how-title">How a payment works</h2>
        <p className="lede">
          You approve once with each key in MetaMask. A contract checks both signatures before any money moves.
        </p>
      </div>
      <video
        controls
        muted
        playsInline
        preload="metadata"
        poster="/how-it-works.png"
        width={1280}
        height={720}
        aria-label="How a payment works, without sound. The same steps are written out below."
      >
        <source src="/how-it-works.mp4" type="video/mp4" />
      </video>
      <Technical title="The same steps in words">
        <ol className="plain">
          <li>
            <strong>Today,</strong> one ECDSA signature moves the money in an Ethereum account. A large quantum computer
            could forge it.
          </li>
          <li>
            <strong>You approve twice.</strong> MetaMask signs with ECDSA (secp256k1, EIP-712 typed data). Our PQ Signer
            Snap signs the same operation hash with a post-quantum key.
          </li>
          <li>
            <strong>The payment travels.</strong> A bundler puts it on-chain through the ERC-4337 EntryPoint v0.9.
          </li>
          <li>
            <strong>The vault checks both.</strong> It checks ECDSA itself and asks a verifier contract about the second
            signature. If either fails, nothing is paid.
          </li>
          <li>
            <strong>Anyone can repeat it.</strong> The proof page reads the transaction from Sepolia and runs eight
            checks in the browser.
          </li>
        </ol>
      </Technical>
    </section>
  )
}
