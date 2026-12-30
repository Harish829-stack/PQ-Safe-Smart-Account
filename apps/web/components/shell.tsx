'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import { useDisconnect } from 'wagmi'
import { short } from '@/lib/format.ts'
import { useHealth } from '@/lib/health.ts'
import { REPOSITORY } from '@/lib/links.ts'
import { useSession } from '@/lib/session.tsx'
import { Seal } from './seal.tsx'

const PAGES = [
  ['/', 'Overview'],
  ['/vault', 'Vault'],
  ['/proof', 'Proof'],
  ['/signer', 'PQ Signer'],
] as const

/** The network, and whether the services behind this site answer. */
function Health() {
  const { state, block, isBundlerDown } = useHealth()
  const problem = state === 'down' && (isBundlerDown ? 'payments delayed' : 'node not answering')
  return (
    <span className="chip" role="status">
      <span className="dot" data-state={state} />
      Sepolia
      {problem ? (
        <strong>{problem}</strong>
      ) : (
        block !== undefined && <span className="muted optional">block {block.toLocaleString('en-US')}</span>
      )}
    </span>
  )
}

function Account() {
  const { owner } = useSession()
  const { mutate: disconnect } = useDisconnect()
  if (!owner) return null
  return (
    <span className="chip">
      <span className="mono" title={owner}>
        {short(owner, 4)}
      </span>
      <button type="button" className="link-button" onClick={() => disconnect({})}>
        Disconnect
      </button>
    </span>
  )
}

function Footer() {
  return (
    <footer className="footer">
      <p>
        PQ Vault runs on Ethereum’s Sepolia testnet. Its contracts have had no independent audit, so use test ETH only.{' '}
        <Link href="/#limits">Security and limits</Link>
      </p>
      <ul>
        <li>
          <a href={REPOSITORY} target="_blank" rel="noreferrer">
            Source code
          </a>
        </li>
        <li>
          <Link href="/v2" prefetch={false}>
            Version 2 vaults
          </Link>
        </li>
        <li>
          <Link href="/v1" prefetch={false}>
            Version 1 vaults
          </Link>
        </li>
      </ul>
    </footer>
  )
}

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  return (
    <div className="shell">
      <header className="topbar">
        <Link href="/" className="brand" prefetch>
          <Seal first="signed" second="signed" />
          PQ Vault
        </Link>
        <nav className="nav" aria-label="Main">
          {PAGES.map(([href, label]) => (
            // The whole page is fetched in advance, so that a click shows it at once.
            <Link
              key={href}
              href={href}
              prefetch
              aria-current={pathname === href || (href !== '/' && pathname.startsWith(`${href}/`)) ? 'page' : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="topbar-end">
          <Health />
          <Account />
        </div>
      </header>
      <main id="content">{children}</main>
      <Footer />
    </div>
  )
}
