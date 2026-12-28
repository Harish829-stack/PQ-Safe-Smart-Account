import type { Metadata } from 'next'
import { SendScreen } from '@/components/send-screen.tsx'

export const metadata: Metadata = { title: 'Send ETH' }

export default function Page() {
  return <SendScreen />
}
