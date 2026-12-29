// The recorded contracts, for the scripts and tests. The web app reads the same files in apps/web/lib/deployment.ts.
import { readFileSync } from 'node:fs'
import type { KnownContracts, KnownContractsV2 } from '../src/index.ts'

const read = (name: string, override?: string) =>
  JSON.parse(readFileSync(override || new URL(`../../../deployments/${name}`, import.meta.url), 'utf8'))

export function readContracts(): KnownContracts {
  const { factory, mldsa65Verifier } = read('sepolia.json', process.env.DEPLOYMENT_FILE)
  return {
    factory: factory.address,
    fromBlock: BigInt(factory.block),
    verifier: mldsa65Verifier.address,
    verifierCodeHash: mldsa65Verifier.codeHash,
  }
}

/** Version 3 has its own factory, and the verifiers of version 2. Undefined until it is deployed. */
export function readContractsV3(): KnownContractsV2 | undefined {
  const { factory } = read('sepolia-v3.json', process.env.DEPLOYMENT_V3_FILE)
  if (!factory) return undefined
  return { factory: factory.address, fromBlock: BigInt(factory.block), verifiers: readContractsV2().verifiers }
}

/** Version 2 uses the ML-DSA-65 verifier of version 1, so its code hash is in that file. */
export function readContractsV2(): KnownContractsV2 {
  const { factory, mldsa44Verifier, slhdsaVerifier, falconAdapter } = read(
    'sepolia-v2.json',
    process.env.DEPLOYMENT_V2_FILE,
  )
  const verifier = ({ address, codeHash }: { address: `0x${string}`; codeHash: `0x${string}` }) => ({
    address,
    codeHash,
  })
  return {
    factory: factory.address,
    fromBlock: BigInt(factory.block),
    verifiers: {
      'ML-DSA-44': verifier(mldsa44Verifier),
      'ML-DSA-65': verifier(read('sepolia.json').mldsa65Verifier),
      'SLH-DSA-SHA2-128s': verifier(slhdsaVerifier),
      'Falcon-512': verifier(falconAdapter),
    },
  }
}
