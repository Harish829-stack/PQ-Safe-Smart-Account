import './landing.css'
import type { Metadata } from 'next'
import Link from 'next/link'
import { BreakIt } from '@/components/landing/break-it.tsx'
import { FlowVideo } from '@/components/landing/flow-video.tsx'
import { OurWork, Vision } from '@/components/landing/our-work.tsx'
import { WhyNow } from '@/components/landing/why-now.tsx'
import { Limits } from '@/components/limits.tsx'

export const metadata: Metadata = { title: { absolute: 'PQ Vault: ready for the day today’s signatures break' } }

export default function Page() {
  return (
    <div className="landing">
      <header className="page-head">
        <h1>
          One signature protects your crypto. <span>A quantum computer could one day forge it.</span>
        </h1>
        <p className="lede">
          PQ Vault asks for a second one, built to resist that. See the difference in one click, without a wallet.
        </p>
      </header>
      <BreakIt />
      <WhyNow />
      <FlowVideo />
      <OurWork />
      <Vision />
      <section className="next" aria-label="Try it">
        <h2>Make a payment with two signatures</h2>
        <p>With MetaMask Flask and free test ETH. The vault guides you from the first click to the proof.</p>
        <div className="actions">
          <Link className="button primary" href="/vault">
            Open the vault
          </Link>
          <Link className="button secondary" href="/proof">
            Check a payment instead
          </Link>
        </div>
      </section>
      <Limits version={2} />
    </div>
  )
}
