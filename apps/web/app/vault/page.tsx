import type { Metadata } from 'next'
import { VaultScreen } from '@/components/vault-screen.tsx'

export const metadata: Metadata = { title: 'Vault' }

export default function Page() {
  return <VaultScreen />
}
