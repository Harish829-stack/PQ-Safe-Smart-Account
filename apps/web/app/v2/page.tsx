import type { Metadata } from 'next'
import { Limits } from '@/components/limits.tsx'
import { VaultScreen } from '@/components/vault/vault-screen.tsx'

export const metadata: Metadata = { title: 'Version 2' }

export default function Page() {
  return (
    <>
      <VaultScreen />
      <Limits version={2} />
    </>
  )
}
