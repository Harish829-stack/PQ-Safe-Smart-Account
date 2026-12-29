import type { Metadata } from 'next'
import { Limits } from '@/components/limits.tsx'
import { V1Screen } from '@/components/v1/v1-screen.tsx'

export const metadata: Metadata = { title: 'First version' }

export default function Page() {
  return (
    <>
      <V1Screen />
      <Limits version={1} />
    </>
  )
}
