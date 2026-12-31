import { type Address, formatEther, type Hex, isAddress, parseEther, size, zeroAddress } from 'viem'

export const short = (value: string, start = 6, end = 4) => `${value.slice(0, start + 2)}…${value.slice(-end)}`

const MICRO = 10n ** 12n // six decimals of ETH

/** Six decimals at most. A balance is rounded down and a maximum up, so that neither looks better than it is. */
export function formatEth(wei: bigint, rounding: 'down' | 'up' = 'down'): string {
  if (wei > 0n && wei < MICRO) return 'under 0.000001 ETH'
  const micros = rounding === 'up' ? (wei + MICRO - 1n) / MICRO : wei / MICRO
  return formatExactEth(micros * MICRO)
}

/** Every decimal. For the amount that the user signs. */
export function formatExactEth(wei: bigint): string {
  const [whole, decimals] = formatEther(wei).split('.')
  return `${BigInt(whole as string).toLocaleString('en-US')}${decimals ? `.${decimals}` : ''} ETH`
}

export const formatGas = (gas: bigint) => gas.toLocaleString('en-US')
export const formatBytes = (value: Hex) => `${size(value).toLocaleString('en-US')} bytes`

export const explorer = {
  address: (address: Address) => `https://sepolia.etherscan.io/address/${address}`,
  block: (block: bigint) => `https://sepolia.etherscan.io/block/${block}`,
  transaction: (hash: Hex) => `https://sepolia.etherscan.io/tx/${hash}`,
}

export function parseAmount(text: string): { value: bigint } | { error: string } {
  if (!/^\d+(\.\d{1,18})?$/.test(text.trim())) return { error: 'Enter an amount in ETH, such as 0.01.' }
  const value = parseEther(text.trim())
  return value > 0n ? { value } : { error: 'Enter an amount above zero.' }
}

export function parseRecipient(text: string): { address: Address } | { error: string } {
  const address = text.trim()
  if (!isAddress(address)) return { error: 'Enter a full Ethereum address. Check that every character is right.' }
  if (address === zeroAddress) return { error: 'This is the zero address. Nobody can use ETH that is sent there.' }
  return { address }
}
