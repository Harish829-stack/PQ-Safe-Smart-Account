import type { Metadata } from 'next'
import { SignerScreen } from '@/components/signer/signer-screen.tsx'

export const metadata: Metadata = { title: 'PQ Signer' }

export default function Page() {
  return <SignerScreen />
}
