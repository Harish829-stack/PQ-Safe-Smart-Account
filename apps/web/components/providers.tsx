'use client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { http } from 'viem'
import { sepolia } from 'viem/chains'
import { createConfig, WagmiProvider } from 'wagmi'
import type { DeploymentInfo } from '@/lib/deployment.ts'
import { SessionProvider } from '@/lib/session.tsx'

/** Wallets announce themselves (EIP-6963), so no wallet SDK is needed. */
const createWagmiConfig = () =>
  createConfig({
    chains: [sepolia],
    transports: { [sepolia.id]: http('/api/rpc') },
    ssr: true,
  })

export function Providers({ deployment, children }: { deployment: DeploymentInfo; children: ReactNode }) {
  const [config] = useState(createWagmiConfig)
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000 } } }),
  )
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <SessionProvider deployment={deployment}>{children}</SessionProvider>
      </QueryClientProvider>
    </WagmiProvider>
  )
}
