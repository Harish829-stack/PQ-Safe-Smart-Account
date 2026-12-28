import type { Metadata } from 'next'
import { CreateScreen } from '@/components/create-screen.tsx'

export const metadata: Metadata = { title: 'Create a vault' }

export default function Page() {
  return <CreateScreen />
}
