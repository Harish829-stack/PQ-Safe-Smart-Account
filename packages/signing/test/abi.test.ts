// The ABIs in src/abi.ts are written by hand. These tests compare them with the compiled contracts (`pnpm build`).
import { type Abi, toEventSignature, toFunctionSignature } from 'viem'
import { describe, expect, test } from 'vitest'
import { readArtifact, readJson } from '../../../contracts/test/integration/local-network.ts'
import { factoryAbi, factoryV2Abi, factoryV3Abi, vaultAbi, vaultV2Abi, vaultV3Abi, verifierAbi } from '../src/index.ts'

/** Keyed by signature, without the fields that only the compiler writes. */
function describeItems(abi: Abi) {
  const items = abi.filter((item) => item.type === 'function' || item.type === 'event')
  const json = JSON.stringify(
    Object.fromEntries(
      items.map((item) => [item.type === 'event' ? toEventSignature(item) : toFunctionSignature(item), item]),
    ),
    (key, value) => (key === 'internalType' || key === 'anonymous' || value === false ? undefined : value),
  )
  return JSON.parse(json)
}

const VERIFIER_ARTIFACT = 'vendor/ETHDILITHIUM/out/ZKNOX_dilithium65.sol/ZKNOX_dilithium65.json'

describe('the ABIs match the compiled contracts', () => {
  test.each([
    ['vault', vaultAbi, readArtifact('PQVault').abi],
    ['factory', factoryAbi, readArtifact('PQVaultFactory').abi],
    ['vault of version 2', vaultV2Abi, readArtifact('PQVaultV2').abi],
    ['factory of version 2', factoryV2Abi, readArtifact('PQVaultFactoryV2').abi],
    ['vault of version 3', vaultV3Abi, readArtifact('PQVaultV3').abi],
    ['factory of version 3', factoryV3Abi, readArtifact('PQVaultFactoryV3').abi],
    ['verifier', verifierAbi, readJson(VERIFIER_ARTIFACT).abi],
  ])('%s', (_, ours, compiled) => {
    expect(describeItems(compiled as Abi)).toMatchObject(describeItems(ours))
  })
})
