// Every page's styles come with the first one, so that no page can appear without them.
import './globals.css'
import './landing.css'
import './vault/vault.css'
import './proof/proof.css'
import './signer/signer.css'
import type { Metadata } from 'next'
import localFont from 'next/font/local'
import { connection } from 'next/server'
import type { ReactNode } from 'react'
import { Providers } from '@/components/providers.tsx'
import { Shell } from '@/components/shell.tsx'
import { getDeployment } from '@/lib/deployment.ts'

/** Loaded before the first text appears, so that no page starts in another font. */
const sans = localFont({
  src: '../node_modules/@fontsource-variable/rethink-sans/files/rethink-sans-latin-wght-normal.woff2',
  weight: '400 800',
  variable: '--font-sans',
})
const mono = localFont({
  src: '../node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2',
  weight: '400',
  variable: '--font-mono',
  adjustFontFallback: false,
})

export const metadata: Metadata = {
  title: { default: 'PQ Vault', template: '%s · PQ Vault' },
  description:
    'A smart vault on Ethereum’s Sepolia testnet. Every payment needs two signatures: ECDSA, and a post-quantum one.',
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection() // the security policy's nonce is new for every request
  const deployment = getDeployment()
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <a className="skip-link" href="#content">
          Skip to content
        </a>
        {deployment ? (
          <Providers deployment={deployment}>
            <Shell>{children}</Shell>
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
