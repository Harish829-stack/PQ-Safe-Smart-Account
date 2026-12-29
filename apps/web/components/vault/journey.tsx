import type { Vaults } from './use-vaults.ts'

const STEPS = ['Connect', 'Add the signer', 'Create the vault', 'Add test ETH', 'Send a payment'] as const

/** Where a new visitor is on the way to the first payment. It goes away after that. */
export function Journey({
  stage,
  hasVault,
  hasFunds,
  hasPaid,
}: {
  stage: Vaults['stage']
  hasVault: boolean
  hasFunds: boolean | undefined
  hasPaid: boolean | undefined
}) {
  let current = 0
  if (stage === 'snap') current = 1
  if (stage === 'ready') current = hasVault ? (hasFunds ? 4 : 3) : 2
  const isUnknown = stage === 'loading' || (stage === 'ready' && hasVault && (hasFunds ?? hasPaid) === undefined)
  if (isUnknown || hasPaid) return null
  return (
    <ol className="journey" aria-label="Steps to your first payment">
      {STEPS.map((title, index) => (
        <li
          key={title}
          data-state={index < current ? 'done' : index === current ? 'current' : 'waiting'}
          aria-current={index === current ? 'step' : undefined}
        >
          {title}
          {index < current && <span className="visually-hidden">, done</span>}
        </li>
      ))}
    </ol>
  )
}
