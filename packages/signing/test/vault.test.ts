import { decodeFunctionData } from 'viem'
import { describe, expect, test } from 'vitest'
import { createVaultTransaction, ENTRY_POINT, factoryAbi, openVault } from '../src/index.ts'
import { mockNode } from './mock-network.ts'
import { stranger } from './test-keys.ts'
import { vectors } from './vectors.ts'

const deployment = { factory: vectors.factory, verifier: vectors.verifier }
const keys = { owner: vectors.owner, publicKey: vectors.key.raw }

const open = (changed: Record<string, unknown> = {}, code = '0x6001') =>
  openVault(
    mockNode(
      {
        'vault.predictVault': vectors.vault,
        'vault.ecdsaOwner': vectors.owner,
        'vault.pqKeyId': vectors.key.id,
        'vault.pqVerifier': vectors.verifier,
        'vault.entryPoint': ENTRY_POINT,
        ...changed,
      },
      { eth_getCode: () => code },
    ).client,
    deployment,
    keys,
  )

describe('opening a vault', () => {
  test('returns it when everything matches', async () => {
    expect(await open()).toEqual({ address: vectors.vault, owner: vectors.owner, key: vectors.key, version: 1 })
  })

  test('says when it does not exist yet', async () => {
    await expect(open({}, '0x')).rejects.toMatchObject({ code: 'VAULT_NOT_FOUND' })
  })

  test.each([
    ['vault.ecdsaOwner', stranger.address],
    ['vault.pqKeyId', vectors.valid[0].hash],
    ['vault.pqVerifier', stranger.address],
    ['vault.entryPoint', stranger.address],
  ])('refuses it when %s is different', async (name, value) => {
    await expect(open({ [name]: value })).rejects.toMatchObject({ code: 'VAULT_MISMATCH' })
  })
})

test('the transaction that creates a vault commits to the key that the library expanded', () => {
  const { to, data } = createVaultTransaction(deployment, keys)
  expect(to).toBe(deployment.factory)
  expect(decodeFunctionData({ abi: factoryAbi, data })).toEqual({
    functionName: 'createVault',
    args: [vectors.owner, vectors.key.id, vectors.key.raw],
  })
})
