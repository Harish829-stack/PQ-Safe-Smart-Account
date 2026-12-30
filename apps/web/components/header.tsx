'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useDisconnect } from 'wagmi'
import { short } from '@/lib/format.ts'
import { SNAP_PAGE } from '@/lib/links.ts'
import { useSession } from '@/lib/session.tsx'

const PAGES = [
  ['/', 'Overview'],
  ['/vault', 'Vault'],
  ['/proof', 'Proof'],
] as const

export function Header() {
  const pathname = usePathname()
  const { owner } = useSession()
  const { mutate: disconnect } = useDisconnect()
  return (
    <header className="site-header">
      <Link href="/" className="wordmark">
        PQ Vault
      </Link>
      <nav aria-label="Main">
        {PAGES.map(([href, label]) => (
          <Link
            key={href}
            href={href}
            aria-current={pathname === href || pathname.startsWith(`${href}/`) ? 'page' : undefined}
          >
            {label}
          </Link>
        ))}
        <a href={SNAP_PAGE} target="_blank" rel="noreferrer">
          PQ Signer
        </a>
      </nav>
      {owner && (
        <div className="account">
          <span className="mono" title={owner}>
            {short(owner)}
          </span>
          <button type="button" className="link-button" onClick={() => disconnect({})}>
            Disconnect
          </button>
        </div>
      )}
    </header>
  )
}
