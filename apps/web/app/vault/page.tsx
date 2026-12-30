import './vault.css'
import type { Metadata } from 'next'
import { V3Screen } from '@/components/v3/v3-screen.tsx'

export const metadata: Metadata = { title: 'Vault' }

export default function Page() {
  return <V3Screen />
}
