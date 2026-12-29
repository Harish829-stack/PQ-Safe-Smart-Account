'use client'
import type { SignableMessage } from '@pq-vault/signing'
import { Value } from '../ui.tsx'

/** "maxFee" becomes "Max fee", as PQ Signer writes it. */
export const toWords = (name: string) => {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Every value of a message, in the order in which the wallets show it. */
function rows(fields: Readonly<Record<string, unknown>>, prefix = ''): [name: string, value: string][] {
  return Object.entries(fields).flatMap(([name, value]) => {
    const label = prefix ? `${prefix} ${name}` : name
    if (Array.isArray(value)) return value.flatMap((item, index) => rows(item, `${label} ${index + 1}`))
    return [[toWords(label), String(value)]]
  })
}

/** What both keys sign, as MetaMask and PQ Signer show it. */
export function MessageRows({ message: { message } }: { message: SignableMessage }) {
  return rows(message).map(([name, value]) => (
    <div key={name}>
      <dt>{name}</dt>
      <dd className={name === 'Amount' ? 'amount' : undefined}>
        {value.startsWith('0x') ? <Value value={value} label={name.toLowerCase()} full={value.length <= 66} /> : value}
      </dd>
    </div>
  ))
}
