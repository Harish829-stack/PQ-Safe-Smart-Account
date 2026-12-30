'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import { useDisconnect } from 'wagmi'
import { short } from '@/lib/format.ts'
import { useHealth } from '@/lib/health.ts'
import { REPOSITORY, SNAP_PAGE } from '@/lib/links.ts'
import { useSession } from '@/lib/session.tsx'
import { HomeIcon, ProofIcon, SignerIcon, VaultIcon } from './icons.tsx'
import { Seal } from './seal.tsx'

const PAGES = [
  ['/', 'Overview', HomeIcon],
  ['/vault', 'Vault', VaultIcon],
  ['/proof', 'Proof', ProofIcon],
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
          <Link href="/v2">Version 2 vaults</Link>
        </li>
        <li>
          <Link href="/v1">Version 1 vaults</Link>
        </li>
      </ul>
    </footer>
  )
}

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const isHome = pathname === '/'
  return (
    <div className="shell" data-page={isHome ? 'home' : 'app'}>
      <header className="topbar">
        <Link href="/" className="brand">
          <Seal first="signed" second="signed" />
          <span>PQ Vault</span>
        </Link>
        <nav className="nav" aria-label="Main">
          {PAGES.map(([href, label, PageIcon]) => (
            <Link
              key={href}
              href={href}
              aria-current={pathname === href || (href !== '/' && pathname.startsWith(`${href}/`)) ? 'page' : undefined}
            >
              <PageIcon />
              {label}
            </Link>
          ))}
          <a href={SNAP_PAGE} target="_blank" rel="noreferrer">
            <SignerIcon />
            PQ Signer
          </a>
        </nav>
        <div className="topbar-end">
          {!isHome && <Health />}
          <Account />
          {isHome && (
            <Link className="button secondary small" href="/vault">
              Open the vault
            </Link>
          )}
        </div>
      </header>
      <main id="content">{children}</main>
      <Footer />
    </div>
  )
}
