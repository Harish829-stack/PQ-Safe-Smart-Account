// Asks the live contracts on Sepolia, like a visitor of the web app. It only reads, so it needs no key and no ETH.
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { bytesToHex, createPublicClient, http } from 'viem'
import { sepolia } from 'viem/chains'
import { describe, expect, test } from 'vitest'
import { readContractsV2 } from '../../scripts/deployments.ts'
import { ALGORITHM_NAMES, ALGORITHMS, askVerifierLive } from '../../src/index.ts'
import { flipBit } from '../test-keys.ts'

const client = createPublicClient({
  chain: sepolia,
  transport: http(process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com'),
})
const PAYMENT = '0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb'

test.each(ALGORITHM_NAMES)(
  'the verifier of %s takes a new signature and refuses it with one bit changed',
  async (name) => {
    const { signer } = ALGORITHMS[name]
    const { publicKey, secretKey } = signer.keygen()
    const hash = bytesToHex(crypto.getRandomValues(new Uint8Array(32)))
    const signature = bytesToHex(signer.sign(Buffer.from(hash.slice(2), 'hex'), secretKey))
    const ask = (signed: typeof signature) =>
      askVerifierLive(client, readContractsV2().verifiers[name].address, name, {
        hash,
        signature: signed,
        publicKey: bytesToHex(publicKey),
      })
    expect(await ask(signature)).toMatchObject({ isAccepted: true, raw: `0x024ad318${'0'.repeat(56)}` })
    // Byte 9 is part of the salt in Falcon-512, so that the changed signature still has a form for the verifier.
    expect(await ask(flipBit(signature, 9))).toMatchObject({ isAccepted: false, raw: `0xffffffff${'0'.repeat(56)}` })
  },
)

describe('scripts/try-to-forge.mjs, without our library', () => {
  const run = (...args: string[]) =>
    promisify(execFile)(process.execPath, [
      fileURLToPath(new URL('../../../../scripts/try-to-forge.mjs', import.meta.url)),
      ...args,
    ])

  test('the vault takes the real signature and refuses the changed one', async () => {
    const { stdout } = await run(PAYMENT, '--byte', '1234')
    expect(stdout).toContain('byte 1234 of 3309 in the post-quantum signature, from 0x')
    expect(stdout).toMatch(/real signature +0x0{64}\n/)
    expect(stdout).toMatch(/changed signature +0x0{63}1\n/)
    expect(stdout).toContain('REFUSED')
  })

  test('says what is wrong with its input', async () => {
    await expect(run('0x1234')).rejects.toMatchObject({ code: 2, stderr: expect.stringContaining('Usage') })
    await expect(run(PAYMENT, '--byte', '3310')).rejects.toMatchObject({ code: 2 })
  })
})
