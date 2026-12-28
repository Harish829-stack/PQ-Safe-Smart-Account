import { Limits } from '@/components/limits.tsx'
import { SetupScreen } from '@/components/setup-screen.tsx'

export default function SetupPage() {
  return (
    <>
      <header className="page-head">
        <h1>Every payment needs two signatures</h1>
        <p className="lede">
          This vault moves ETH only when two different keys sign the same payment: an ECDSA key in MetaMask, and an
          ML-DSA-65 key in the QuantumShield Snap. A contract on Sepolia checks both.
        </p>
      </header>
      <SetupScreen />
      <Limits />
    </>
  )
}
