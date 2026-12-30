import './landing.css'
import type { Metadata } from 'next'
import { Algorithms } from '@/components/landing/algorithms.tsx'
import { BreakIt } from '@/components/landing/break-it.tsx'
import { FlowVideo } from '@/components/landing/flow-video.tsx'
import { WhyNow } from '@/components/landing/why-now.tsx'
import { Limits } from '@/components/limits.tsx'
import { Seal } from '@/components/seal.tsx'
import { StartSteps } from '@/components/setup/start-steps.tsx'

export const metadata: Metadata = { title: { absolute: 'PQ Vault: payments with a post-quantum signature' } }

export default function Page() {
  return (
    <div className="landing">
      <header className="hero" id="try-it">
        <div className="hero-text">
          <h1>
            Two signatures guard every payment. <span>One is post-quantum.</span>
          </h1>
          <p className="lede">
            A large quantum computer could forge ECDSA, the signature behind every Ethereum account. PQ Vault asks for a
            second one that is built to resist it, and a contract checks both.
          </p>
        </div>
        <div className="hero-seal">
          <Seal first="signed" second="signed" label="Two overlapping circles, one for each signature" />
          <p className="seal-label-1">ECDSA</p>
          <p className="seal-label-2">Post-quantum</p>
        </div>
        <div className="hero-start">
          <h2>Make your first payment in three steps</h2>
          <p className="phone-only">
            These steps need Chrome on a computer. On a phone, you can <a href="#break-it">run the attack</a> or{' '}
            <a href="#algorithms">check a real payment</a>.
          </p>
          <StartSteps on="overview" />
        </div>
      </header>
      <BreakIt />
      <Algorithms />
      <WhyNow />
      <FlowVideo />
      <Limits version={3} />
    </div>
  )
}
