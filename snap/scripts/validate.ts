// Checks the algorithms themselves, apart from the Snap: noble against NIST's official test data, and against liboqs with
// random keys. It downloads about 85 MB. Usage: pnpm validate
import { randomBytes } from 'node:crypto'
import * as liboqs from '@oqs/liboqs-js'
import { ALGORITHMS, type AlgorithmName } from '../src/algorithms.ts'

const ACVP =
  'https://raw.githubusercontent.com/usnistgov/ACVP-Server/3adf0837732eab0f801b387692b2db2166687208/gen-val/json-files'
const ROUNDS = Number(process.env.ROUNDS ?? 200)

type Test = Record<string, string> & { testPassed: boolean }
type Group = { parameterSet: string; preHash?: string; signatureInterface?: string; tests: Test[] }

const bytes = (hex = '') => Uint8Array.from(Buffer.from(hex, 'hex'))
const same = (a: Uint8Array, hex = '') => Buffer.from(a).equals(Buffer.from(hex, 'hex'))

let failed = 0
function report(name: string, results: boolean[]) {
  const passed = results.filter(Boolean).length
  if (passed !== results.length || passed === 0) failed++
  console.log(`${passed === results.length && passed > 0 ? 'ok  ' : 'FAIL'} ${name}: ${passed} of ${results.length}`)
}

/** The tests for the way the Snap signs: the message as it is, not hashed first. */
async function acvp(file: string, algorithm: AlgorithmName): Promise<Test[]> {
  const response = await fetch(`${ACVP}/${file}/internalProjection.json`)
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)
  const { testGroups } = (await response.json()) as { testGroups: Group[] }
  return testGroups
    .filter((group) => group.parameterSet === algorithm && (group.preHash ?? 'pure') === 'pure')
    .flatMap((group) => group.tests)
}

for (const [algorithm, family, fips] of [
  ['ML-DSA-44', 'ML-DSA', 'FIPS204'],
  ['ML-DSA-65', 'ML-DSA', 'FIPS204'],
  ['SLH-DSA-SHA2-128s', 'SLH-DSA', 'FIPS205'],
] as const) {
  const { signer } = ALGORITHMS[algorithm]
  const [keyGen, sigGen, sigVer] = await Promise.all(
    ['keyGen', 'sigGen', 'sigVer'].map((mode) => acvp(`${family}-${mode}-${fips}`, algorithm)),
  )
  report(
    `${algorithm}, NIST key generation`,
    (keyGen ?? []).map((test) => {
      const keys = signer.keygen(bytes(test.seed ?? `${test.skSeed}${test.skPrf}${test.pkSeed}`))
      return same(keys.publicKey, test.pk) && same(keys.secretKey, test.sk)
    }),
  )
  report(
    `${algorithm}, NIST signing`,
    (sigGen ?? []).map((test) => {
      const random = test.rnd ?? test.additionalRandomness
      const options = { context: bytes(test.context), extraEntropy: random ? bytes(random) : (false as const) }
      return same(signer.sign(bytes(test.message), bytes(test.sk), options), test.signature)
    }),
  )
  report(
    `${algorithm}, NIST verification, valid and invalid`,
    (sigVer ?? []).map((test) => {
      const verify = () =>
        signer.verify(bytes(test.signature), bytes(test.message), bytes(test.pk), { context: bytes(test.context) })
      let accepted = false
      try {
        accepted = verify()
      } catch {} // noble throws on a wrong length, which is a refusal too
      return accepted === test.testPassed
    }),
  )
}

const LIBOQS = {
  'ML-DSA-44': liboqs.createMLDSA44,
  'ML-DSA-65': liboqs.createMLDSA65,
  'SLH-DSA-SHA2-128s': liboqs.createSlhDsaSha2128s,
  'Falcon-512': liboqs.createFalconPadded512,
  'Falcon-1024': liboqs.createFalconPadded1024,
}

for (const [name, create] of Object.entries(LIBOQS)) {
  const { signer } = ALGORITHMS[name as AlgorithmName]
  const other = await create()
  // SLH-DSA signs slowly.
  const rounds = Array.from({ length: name.startsWith('SLH') ? Math.ceil(ROUNDS / 20) : ROUNDS })
  const flip = (value: Uint8Array) => {
    const at = randomBytes(4).readUInt32LE() % (value.length * 8)
    return value.map((byte, i) => (i === at >> 3 ? byte ^ (1 << (at & 7)) : byte))
  }
  const ours: boolean[] = []
  const theirs: boolean[] = []
  for (const _ of rounds) {
    const hash = Uint8Array.from(randomBytes(32))
    const { publicKey, secretKey } = signer.keygen()
    const signature = signer.sign(hash, secretKey)
    ours.push(
      other.verify(hash, signature, publicKey) &&
        !other.verify(flip(hash), signature, publicKey) &&
        !signer.verify(flip(signature), hash, publicKey),
    )
    const keys = other.generateKeyPair()
    theirs.push(signer.verify(other.sign(hash, keys.secretKey), hash, keys.publicKey))
  }
  other.destroy()
  report(`${name}, signed by noble, checked by liboqs`, ours)
  report(`${name}, signed by liboqs, checked by noble`, theirs)
}

process.exitCode = failed ? 1 : 0
