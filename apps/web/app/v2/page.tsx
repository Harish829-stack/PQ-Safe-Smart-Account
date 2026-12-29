import type { Metadata } from 'next'
import { V2Screen } from '@/components/v2/v2-screen.tsx'

export const metadata: Metadata = { title: 'Version 2' }

export default function Page() {
  return <V2Screen />
}
