import type { Metadata } from 'next'
import { Limits } from '@/components/limits.tsx'
import { V3Screen } from '@/components/v3/v3-screen.tsx'

export const metadata: Metadata = { title: 'Version 3' }

export default function Page() {
  return (
    <>
      <V3Screen />
      <Limits version={3} />
    </>
  )
}
