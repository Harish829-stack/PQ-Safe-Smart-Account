import './landing.css'
import type { Metadata } from 'next'
import { BreakIt } from '@/components/landing/break-it.tsx'
import { FlowVideo } from '@/components/landing/flow-video.tsx'
import { OurWork, Vision } from '@/components/landing/our-work.tsx'
import { TryIt } from '@/components/landing/try-it.tsx'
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
        <p className="set-up">
          Want to make a payment yourself? <a href="#try-it">Set up the demo in three steps</a>.
        </p>
      </header>
      <BreakIt />
      <WhyNow />
      <FlowVideo />
      <OurWork />
      <Vision />
      <TryIt />
      <Limits version={3} />
    </div>
  )
}
