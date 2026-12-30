import '../proof.css'
import type { Metadata } from 'next'
import { isHash } from 'viem'
import { ProofLookup } from '@/components/proof-lookup.tsx'
import { ProofScreen } from '@/components/proof-screen.tsx'

export const metadata: Metadata = { title: 'Proof' }

export default async function Page({ params }: { params: Promise<{ txHash: string }> }) {
  const { txHash } = await params
  return isHash(txHash) ? <ProofScreen key={txHash} hash={txHash} /> : <ProofLookup refused={txHash} />
}
