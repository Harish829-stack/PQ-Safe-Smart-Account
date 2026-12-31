'use client'
import {
  type AlgorithmName,
  createVaultV3Transaction,
  isVaultV3,
  openVaultV3,
  predictVaultV3,
  sendTransaction,
  VaultError,
} from '@pq-vault/signing'
import { useMutation, useQuery } from '@tanstack/react-query'
import { type FormEvent, type ReactNode, useState } from 'react'
import { type Address, formatEther, isAddressEqual, parseEther } from 'viem'
import { readAgain } from '@/lib/errors.ts'
import { formatEth, parseRecipient } from '@/lib/format.ts'
import { useHealth } from '@/lib/health.ts'
import { FAUCETS } from '@/lib/links.ts'
import { useSession } from '@/lib/session.tsx'
import { confirmTransaction } from '@/lib/transaction.ts'
import { Seal } from '../seal.tsx'
import { AddressValue, Button, ErrorNotice, Notice } from '../ui.tsx'
import { AlgorithmTiles } from '../vault/algorithm-choice.tsx'
import { unusedKey } from '../vault/use-vaults.ts'
import type { V3 } from './use-v3.ts'

/** What goes into a new vault. A payment of 0.001 ETH and its fee need a small part of the smallest one. */
const AMOUNTS = ['0.005', '0.01', '0.05', '0'] as const
/** Room for creating a vault with any of the algorithms, and for the deposit after it. */
const CREATION_GAS = 14_000_000n

const PARTS = ['key', 'vault', 'block', 'fund', 'fund-block'] as const
type Part = (typeof PARTS)[number]
const BUTTON: Record<Part, string> = {
  key: 'Create the key in PQ Signer…',
  vault: 'Confirm the vault in MetaMask…',
  block: 'Creating the vault on Sepolia…',
  fund: 'Confirm the test ETH in MetaMask…',
  'fund-block': 'Adding the test ETH…',
}

function useOwnerBalance() {
  const { client, owner } = useSession()
  return useQuery({
    queryKey: ['owner-balance', owner],
    queryFn: () => client.getBalance({ address: owner as Address }),
    enabled: owner !== undefined,
    refetchInterval: 8_000, // so that the page goes on when the faucet's ETH arrives
  })
}

/** One click: the post-quantum key, the vault, the check of its keys, and the first test ETH. */
export function CreateVault({ v3, onDone, children }: { v3: V3; onDone: () => void; children?: ReactNode }) {
  const { client, provider, owner } = useSession()
  const { fees } = useHealth()
  const balance = useOwnerBalance()
  const [algorithm, setAlgorithm] = useState<AlgorithmName>('ML-DSA-44')
  const [chosen, setChosen] = useState<string>()
  const [part, setPart] = useState<Part>('key')

  const reserve = CREATION_GAS * (fees?.maxFeePerGas ?? 0n)
  const left = balance.data === undefined ? undefined : balance.data - reserve
  const amount = chosen ?? (left !== undefined && left < parseEther('0.01') ? '0.005' : '0.01')
  const value = parseEther(amount)
  const isShort = left !== undefined && left < value

  const create = useMutation({
    mutationFn: async () => {
      if (!provider || !owner) return
      setPart('key')
      const key = await unusedKey(provider, algorithm, v3.vaults, v3.vault)
      const address = await readAgain(() => predictVaultV3(client, v3.deployment, owner, key))
      // An earlier try can have created it, and then lost the connection.
      if (!(await readAgain(() => isVaultV3(client, v3.deployment, address)))) {
        setPart('vault')
        const hash = await sendTransaction(provider, owner, createVaultV3Transaction(v3.deployment, owner, key))
        setPart('block')
        await confirmTransaction(client, hash)
      }
      // Checks the key, the verifier and the EntryPoint. No ETH goes to the vault before this passes.
      const vault = await readAgain(() => openVaultV3(client, v3.deployment, address, [key]))
      if (!isAddressEqual(vault.owner, owner)) throw new VaultError('VAULT_MISMATCH', 'The vault has another owner.')
      v3.select(address)
      if (value > 0n)
        try {
          setPart('fund')
          const sent = await sendTransaction(provider, owner, { to: address, value })
          setPart('fund-block')
          await confirmTransaction(client, sent)
        } catch {
          // The vault exists all the same. Its page asks for the test ETH again.
        }
      await v3.refresh()
    },
    onSuccess: onDone,
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!create.isPending && balance.data !== 0n) create.mutate()
  }
  const isAt = (first: Part, last: Part) =>
    create.isPending && PARTS.indexOf(part) >= PARTS.indexOf(first) && PARTS.indexOf(part) <= PARTS.indexOf(last)
  return (
    <form onSubmit={submit} className="create">
      <div className="card create-form">
        <h2>Create your vault</h2>
        <AlgorithmTiles
          legend="Your second key"
          value={algorithm}
          onChange={setAlgorithm}
          disabled={create.isPending}
        />
        <fieldset className="pills" disabled={create.isPending}>
          <legend>Test ETH to put in</legend>
          {AMOUNTS.map((option) => (
            <label key={option} className="tile">
              <input type="radio" name="amount" checked={option === amount} onChange={() => setChosen(option)} />
              {option === '0' ? 'Later' : `${option} ETH`}
            </label>
          ))}
        </fieldset>
        {balance.data === 0n && owner ? (
          <Notice kind="warning">
            <div>
              <p className="notice-title">Your MetaMask account has no test ETH yet.</p>
              <p>
                It pays the network fee. A faucet gives it away for free. Send it to{' '}
                <AddressValue address={owner} label="your address" />, and this page goes on by itself.
              </p>
            </div>
            <a className="button primary" href={FAUCETS} target="_blank" rel="noreferrer">
              Get test ETH
            </a>
          </Notice>
        ) : (
          isShort && (
            <Notice kind="warning">
              <p>
                Your MetaMask account has {formatEth(balance.data ?? 0n)}. That may not be enough for{' '}
                {formatEther(value)} ETH and the network fee. Choose less, or{' '}
                <a href={FAUCETS} target="_blank" rel="noreferrer">
                  get more test ETH
                </a>
                .
              </p>
            </Notice>
          )
        )}
        <p className="muted">
          Every payment needs both keys. If you lose either one, nobody can recover the ETH in the vault. Use test ETH
          only.
        </p>
        <Button
          type="submit"
          pending={create.isPending}
          waiting={BUTTON[part]}
          waits={Object.values(BUTTON)}
          disabled={balance.data === 0n}
        >
          {value > 0n ? `Create the vault with ${amount} ETH` : 'Create the vault'}
        </Button>
        <ErrorNotice error={create.error} />
        {children}
      </div>
      <div className="card create-seal">
        <Seal
          first={
            create.isPending && PARTS.indexOf(part) > 0 ? (isAt('vault', 'vault') ? 'waiting' : 'signed') : 'empty'
          }
          second={isAt('key', 'key') ? 'waiting' : create.isPending ? 'signed' : 'empty'}
          isPaid={false}
        />
        <div className="create-keys">
          <p>
            <strong>ECDSA</strong>
            MetaMask account
          </p>
          <p>
            <strong>{algorithm}</strong>
            New key in PQ Signer
          </p>
        </div>
        <p className="muted">
          One click starts it. PQ Signer makes the key, and MetaMask confirms the vault
          {value > 0n && ' and its first ETH'}. The windows open one after the other.
        </p>
      </div>
    </form>
  )
}

/** For a vault that this browser does not know, for example after a change of the owner on another computer. */
export function OpenByAddress({ v3, onDone }: { v3: V3; onDone: () => void }) {
  const { client } = useSession()
  const [address, setAddress] = useState('')
  const [invalid, setInvalid] = useState<string>()
  const open = useMutation({
    mutationFn: async (vault: Address) => {
      if (!(await readAgain(() => isVaultV3(client, v3.deployment, vault))))
        throw new VaultError('VAULT_NOT_FOUND', 'There is no version 3 vault at this address.')
      v3.select(vault)
      await v3.refresh()
    },
    onSuccess: onDone,
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (open.isPending) return
    const parsed = parseRecipient(address)
    setInvalid('error' in parsed ? parsed.error : undefined)
    if ('address' in parsed) open.mutate(parsed.address)
  }
  return (
    <form onSubmit={submit} className="card open-by-address" noValidate>
      <h2>Open a vault by its address</h2>
      <p>You need this only if the vault got a new ECDSA owner. This page finds every other vault by its keys.</p>
      <div className="field">
        <label htmlFor="vault-address">Vault address</label>
        <input
          id="vault-address"
          className="mono"
          autoComplete="off"
          spellCheck={false}
          placeholder="0x…"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? 'vault-address-error' : undefined}
        />
        {invalid && (
          <p id="vault-address-error" className="field-error" role="alert">
            {invalid}
          </p>
        )}
      </div>
      <div className="actions">
        <Button type="submit" pending={open.isPending} waiting="Reading the vault…">
          Open the vault
        </Button>
        <Button variant="secondary" disabled={open.isPending} onClick={onDone}>
          Go back
        </Button>
      </div>
      <ErrorNotice error={open.error} />
    </form>
  )
}
