import { readFileSync } from 'node:fs'
import type { AlgorithmName } from '@pq-vault/signing'
import type { Address, Hash } from 'viem'
import sepolia from '../../../deployments/sepolia.json' with { type: 'json' }
import sepoliaV2 from '../../../deployments/sepolia-v2.json' with { type: 'json' }
import sepoliaV3 from '../../../deployments/sepolia-v3.json' with { type: 'json' }

/** What the browser needs to know about our contracts. */
export interface DeploymentInfo {
  factory: Address
  verifier: Address
  verifierCodeHash: Hash
  /** Event searches start at the factory's block. */
  fromBlock: number
  /** The contract that brings a public key into the form of its verifier, for the commands that visitors can copy. */
  pqKeys: Address
  /** A public node for those commands. The page itself asks only this site's own routes. */
  publicNode: string
  v2: DeploymentV2Info
  /** Null until version 3 is deployed. */
  v3: DeploymentV2Info | null
}

/** The same for versions 2 and 3, which have a verifier for each algorithm. */
export interface DeploymentV2Info {
  factory: Address
  verifiers: Record<AlgorithmName, { address: Address; codeHash: Hash }>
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
    pqKeys: sepoliaV3.pqKeys.address as Address,
    publicNode: 'https://ethereum-sepolia-rpc.publicnode.com',
    v2: getDeploymentV2(),
    v3: getDeploymentV3(),
  }
}

/** From deployments/sepolia-v3.json. DEPLOYMENT_V3_FILE replaces it in the browser tests. It uses the verifiers of version 2. */
function getDeploymentV3(): DeploymentV2Info | null {
  const file = process.env.DEPLOYMENT_V3_FILE
  const { factory } = (file ? JSON.parse(readFileSync(file, 'utf8')) : sepoliaV3) as {
    factory: { address: string; block: number } | null
  }
  if (!factory) return null
  return { factory: factory.address as Address, fromBlock: factory.block, verifiers: getDeploymentV2().verifiers }
}

/** From deployments/sepolia-v2.json. DEPLOYMENT_V2_FILE replaces it in the browser tests. */
function getDeploymentV2(): DeploymentV2Info {
  const file = process.env.DEPLOYMENT_V2_FILE
  const recorded: typeof sepoliaV2 = file ? JSON.parse(readFileSync(file, 'utf8')) : sepoliaV2
  const verifier = ({ address, codeHash }: { address: string; codeHash: string }) => ({
    address: address as Address,
    codeHash: codeHash as Hash,
  })
  return {
    factory: recorded.factory.address as Address,
    fromBlock: recorded.factory.block,
    verifiers: {
      'ML-DSA-44': verifier(recorded.mldsa44Verifier),
      'ML-DSA-65': verifier(sepolia.mldsa65Verifier), // version 2 reuses the verifier of version 1
      'SLH-DSA-SHA2-128s': verifier(recorded.slhdsaVerifier),
      'Falcon-512': verifier(recorded.falconAdapter),
    },
  }
}
