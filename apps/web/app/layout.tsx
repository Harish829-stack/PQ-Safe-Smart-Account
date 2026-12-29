import '@fontsource-variable/ibm-plex-sans/wght.css'
import '@fontsource/ibm-plex-mono/400.css'
import './globals.css'
import type { Metadata } from 'next'
import { connection } from 'next/server'
import type { ReactNode } from 'react'
import { Header } from '@/components/header.tsx'
import { Providers } from '@/components/providers.tsx'
import { getDeployment } from '@/lib/deployment.ts'

export const metadata: Metadata = {
  title: { default: 'PQ Vault', template: '%s · PQ Vault' },
  description:
    'A smart vault on the Sepolia testnet that needs two signatures for every payment: today’s ECDSA and a post-quantum one.',
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection() // the security policy's nonce is new for every request
  const deployment = getDeployment()
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#content">
          Skip to content
        </a>
        <p className="testnet-banner">Sepolia testnet, experimental. The contracts are unaudited. Use test ETH only.</p>
        {deployment ? (
          <Providers deployment={deployment}>
            <Header />
            <main id="content">{children}</main>
          </Providers>
        ) : (
          <main id="content">
            <h1>The vault factory is not deployed yet</h1>
            <p>
              Run <code>scripts/deploy.sh</code>. It records the factory in <code>deployments/sepolia.json</code>. Then
              start this app again.
            </p>
          </main>
        )}
      </body>
    </html>
  )
}
