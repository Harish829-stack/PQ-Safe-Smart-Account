import { readFileSync } from 'node:fs'
import type { Address, Hash } from 'viem'
import sepolia from '../../../deployments/sepolia.json' with { type: 'json' }

/** What the browser needs to know about our contracts. */
export interface DeploymentInfo {
  factory: Address
  verifier: Address
  verifierCodeHash: Hash
  /** Event searches start at the factory's block. */
  fromBlock: number
}

/** From deployments/sepolia.json. DEPLOYMENT_FILE replaces it in the browser tests. Null until the factory is deployed. */
export function getDeployment(): DeploymentInfo | null {
  const file = process.env.DEPLOYMENT_FILE
  const { factory, mldsa65Verifier } = (file ? JSON.parse(readFileSync(file, 'utf8')) : sepolia) as {
    factory: { address: string; block: number } | null
    mldsa65Verifier: { address: string; codeHash: string }
  }
  if (!factory) return null
  return {
    factory: factory.address as Address,
    verifier: mldsa65Verifier.address as Address,
    verifierCodeHash: mldsa65Verifier.codeHash as Hash,
    fromBlock: factory.block,
  }
}
