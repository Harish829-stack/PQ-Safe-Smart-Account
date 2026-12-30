import './proof.css'
import type { Metadata } from 'next'
import { ProofLookup } from '@/components/proof-lookup.tsx'

export const metadata: Metadata = { title: 'Proof' }

export default function Page() {
  return <ProofLookup />
}
