// Measures how much verificationGasLimit the live contracts need, over fresh keys and hashes, because the work of
// ML-DSA-65 verification varies a little. It proves the minimum that the library enforces.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { bytesToHex, hexToBytes, parseEther } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type LocalNetwork, startLocalNetwork, VERIFIER } from '../../../../contracts/test/integration/local-network.ts'
import {
  createVaultTransaction,
  encodeCalls,
  encodeSignature,
  hashOperation,
  MIN_VERIFICATION_GAS,
  type Operation,
  openVault,
  simulateOperation,
} from '../../src/index.ts'

const VAULTS = 12
const STEP = 5_000n
let network: LocalNetwork

beforeAll(async () => {
  network = await startLocalNetwork()
}, 120_000)
afterAll(() => network?.stop())

test(`the enforced minimum covers ${VAULTS} vaults with a margin`, async () => {
  const { client } = network
  const { account: owner } = await network.fundedAccount()
  const deployment = { factory: (await network.deployFactory(owner)).address, verifier: VERIFIER }
  const needed: number[] = []
  for (let i = 0; i < VAULTS; i++) {
    const { publicKey, secretKey } = ml_dsa65.keygen()
    const keys = { owner: owner.address, publicKey: bytesToHex(publicKey) }
    await network.send(owner, createVaultTransaction(deployment, keys))
    const vault = await openVault(client, deployment, keys)
    await network.send(owner, { to: vault.address, value: parseEther('0.1') })

    const passes = async (verificationGasLimit: bigint) => {
      const operation: Operation = {
        sender: vault.address,
        nonce: 0n,
        callData: encodeCalls([{ to: privateKeyToAccount(generatePrivateKey()).address, value: 1n }]),
        callGasLimit: 300_000n,
        verificationGasLimit,
        preVerificationGas: 800_000n,
        maxFeePerGas: 2_000_000_000n,
        maxPriorityFeePerGas: 1_000_000_000n,
      }
      const hash = hashOperation(operation)
      const signature = encodeSignature({
        ecdsa: await owner.sign({ hash }),
        mldsa: bytesToHex(ml_dsa65.sign(hexToBytes(hash), secretKey)),
        expandedKey: vault.key.expanded,
      })
      return simulateOperation(client, { operation, hash, signature }).then(
        () => true,
        () => false,
      )
    }
    expect(await passes(MIN_VERIFICATION_GAS)).toBe(true)
    let [low, high] = [0n, MIN_VERIFICATION_GAS] // `low` fails, `high` passes
    while (high - low > STEP) {
      const middle = (low + high) / 2n
      if (await passes(middle)) high = middle
      else low = middle
    }
    needed.push(Number(high))
  }
  const highest = Math.max(...needed)
  console.log(`verificationGasLimit needed: ${needed.join(', ')}. Highest: ${highest}`)
  expect(highest * 1.2).toBeLessThanOrEqual(Number(MIN_VERIFICATION_GAS))
}, 240_000)
