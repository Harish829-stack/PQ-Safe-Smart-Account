import { ALGORITHMS, type AlgorithmName } from '@pq-vault/signing'
import type { Address, Hash, Hex } from 'viem'
import { REPOSITORY } from './links.ts'

// What a visitor can paste into a terminal, to ask the same contracts without this website.

const RAW = REPOSITORY.replace('github.com', 'raw.githubusercontent.com')

/**
 * Needs Node.js only. The script reads the payment from Sepolia itself, so nothing in it comes from this page.
 * Without a position it picks a byte itself.
 */
export const forgeCommand = (transaction: Hash, position: number | undefined) =>
  `curl -fsSO ${RAW}/main/scripts/try-to-forge.mjs\nnode try-to-forge.mjs ${transaction}${position === undefined ? '' : ` --byte ${position + 1}`}`

/** Needs Foundry only. The first call makes the verifier's form of the key, with a contract of ours on Sepolia. */
export const verifyCommand = ({
  node,
  algorithm,
  pqKeys,
  verifier,
  publicKey,
  hash,
  signature,
}: {
  node: string
  algorithm: AlgorithmName
  pqKeys: Address
  verifier: Address
  publicKey: Hex
  hash: Hash
  /** In the verifier's form. */
  signature: Hex
}) =>
  [
    `RPC=${node}`,
    `KEY=$(cast call ${pqKeys} "verifierKey(uint8,bytes)(bytes)" ${ALGORITHMS[algorithm].id} ${publicKey} --rpc-url $RPC)`,
    `cast call ${verifier} "verify(bytes,bytes32,bytes)(bytes4)" $KEY ${hash} ${signature} --rpc-url $RPC`,
  ].join('\n')
