import type { ReactNode } from 'react'

const Icon = ({ children }: { children: ReactNode }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    {children}
  </svg>
)

export const HomeIcon = () => (
  <Icon>
    <path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" />
  </Icon>
)
export const VaultIcon = () => (
  <Icon>
    <rect x="3.5" y="4.5" width="17" height="14" rx="2.5" />
    <circle cx="12" cy="11.5" r="3" />
    <path d="M12 8.5v-1M12 15.5v-1M9 11.5H8M16 11.5h-1M7 18.5v1.5M17 18.5v1.5" />
  </Icon>
)
export const ProofIcon = () => (
  <Icon>
    <path d="M12 3.5l7 2.5v5.5c0 4.3-2.9 7.5-7 9-4.1-1.5-7-4.7-7-9V6z" />
    <path d="M9 11.8l2.2 2.2 4-4.2" />
  </Icon>
)
export const SignerIcon = () => (
  <Icon>
    <circle cx="8" cy="12" r="4" />
    <path d="M12 12h8.5M17.5 12v3.5M14.5 12v2.5" />
  </Icon>
)
export const CheckIcon = () => (
  <Icon>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Icon>
)
