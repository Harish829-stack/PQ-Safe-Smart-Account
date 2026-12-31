import Link from 'next/link'
import { Technical } from '../ui.tsx'

/** The payment that the video is drawn from. */
const PAYMENT = '0x2ceb8783b940a8d048aa55e0a80460fef67843c5cd8980ad816d7f47584463b7'

/** Made by media/render.mjs. The text in the video is also below it, for everyone who can't watch it. */
export function FlowVideo() {
  return (
    <section id="how-it-works" aria-labelledby="how-title" className="panel how">
      <div className="panel-head">
        <h2 id="how-title">How a payment works</h2>
        <p className="lede">
          You approve once with each key in MetaMask. A contract checks both signatures before any money moves. The
          video follows a real payment, and you can <Link href={`/proof/${PAYMENT}`}>check it yourself</Link>.
        </p>
      </div>
      <video
        controls
        muted
        playsInline
        preload="metadata"
        poster="/how-it-works.png"
        width={1920}
        height={1080}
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
            <strong>You approve twice.</strong> Both keys sign the same EIP-712 message, and both windows show its
            amount and recipient. MetaMask signs with ECDSA (secp256k1), and our PQ Signer Snap with a post-quantum key.
          </li>
          <li>
            <strong>The payment travels.</strong> A bundler puts it on-chain through the ERC-4337 EntryPoint v0.9.
          </li>
          <li>
            <strong>The vault checks both.</strong> It checks ECDSA itself and asks a verifier contract about the second
            signature. If either fails, nothing is paid, so a forged ECDSA signature alone is not enough.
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
