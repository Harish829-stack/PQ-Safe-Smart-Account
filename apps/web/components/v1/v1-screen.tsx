'use client'
import { useState } from 'react'
import { useSession } from '@/lib/session.tsx'
import { CreateForm } from './create-screen.tsx'
import { SendScreen } from './send-screen.tsx'
import { KeyChoice, SetupScreen } from './setup-screen.tsx'
import { VaultDetails } from './vault-screen.tsx'

/** The first version on one page: what is missing, then the vault, then a payment. */
export function V1Screen() {
  const { stage, vault } = useSession()
  const [isSending, setIsSending] = useState(false)
  if (isSending) return <SendScreen onClose={() => setIsSending(false)} />
  const isOpen = stage === 'ready' && vault !== undefined
  return (
    <>
      <header className="page-head">
        <h1>First version of the vault</h1>
        <p className="lede">
          It works with regular MetaMask and the QuantumShield Snap, and always uses ML-DSA-65. Existing vaults stay
          available here.
        </p>
      </header>
      {isOpen ? (
        <VaultDetails vault={vault} onSend={() => setIsSending(true)} />
      ) : stage === 'create' ? (
        <CreateForm />
      ) : (
        <SetupScreen />
      )}
      {(isOpen || stage === 'create') && (
        <section aria-labelledby="key">
          <h2 id="key">Your ML-DSA-65 key</h2>
          <KeyChoice />
        </section>
      )}
    </>
  )
}
