import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { installSnap } from '@metamask/snaps-jest'
import { falcon512padded, falcon1024padded } from '@noble/post-quantum/falcon.js'
import { ml_dsa44, ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js'
import manifest from '../snap.manifest.json'

const SITE = 'http://localhost:8316'
const HASH = `0x${'5a'.repeat(32)}`

/** The well-known test phrase of the Ethereum tools. It holds nothing. */
const TEST_PHRASE = 'test test test test test test test test test test test junk'

/** Another public test phrase, from the BIP-39 test vectors. */
const OTHER_PHRASE = 'legal winner thank year wave sausage worth useful legal winner thank yellow'

const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex.slice(2), 'hex'))

/** The same bytes with one bit changed. */
const tampered = (original: Uint8Array) => original.map((byte, i) => (i === original.length >> 1 ? byte ^ 1 : byte))

async function verifyWithLiboqs(factory: string, publicKey: Uint8Array, hash: Uint8Array, signature: Uint8Array) {
  const hex = [publicKey, hash, signature].map((value) => Buffer.from(value).toString('hex'))
  const script = join(__dirname, 'verify-with-liboqs.mjs')
  const { stdout } = await promisify(execFile)('node', [script, factory, ...hex])
  return stdout
}

/**
 * Every algorithm of the Snap, with the lengths that its specification fixes. `keyId` is the first key of TEST_PHRASE. If it
 * changes, for example after a library update, the recovery phrase no longer restores the users' keys.
 */
const CASES = [
  {
    algorithm: 'ML-DSA-44',
    publicKeyBytes: 1312,
    signatureBytes: 2420,
    noble: ml_dsa44,
    liboqs: 'createMLDSA44',
    keyId: '0x02a4eb56c8b466fbd786ca2c79ab0602',
  },
  {
    algorithm: 'ML-DSA-65',
    publicKeyBytes: 1952,
    signatureBytes: 3309,
    noble: ml_dsa65,
    liboqs: 'createMLDSA65',
    keyId: '0xd477ca115aa78c561fa62860c9130a41',
  },
  {
    algorithm: 'SLH-DSA-SHA2-128s',
    publicKeyBytes: 32,
    signatureBytes: 7856,
    noble: slh_dsa_sha2_128s,
    liboqs: 'createSlhDsaSha2128s',
    keyId: '0x19583159ae3425df3d0a177aaf6b072a',
  },
  {
    algorithm: 'Falcon-512',
    publicKeyBytes: 897,
    signatureBytes: 666,
    noble: falcon512padded,
    liboqs: 'createFalconPadded512',
    keyId: '0x8d05acb54e4dae2c8a4cf6f0be5495df',
  },
  {
    algorithm: 'Falcon-1024',
    publicKeyBytes: 1793,
    signatureBytes: 1280,
    noble: falcon1024padded,
    liboqs: 'createFalconPadded1024',
    keyId: '0x137e61b6691397c3eea8eaf97386c560',
  },
]

type Snap = Awaited<ReturnType<typeof installSnap>>

/** TypeScript 7 reads the response type of snaps-jest as `never`. */
const responseOf = async (pending: PromiseLike<unknown>) => ((await pending) as { response: unknown }).response

/** Sends a request that opens a dialog, answers it, and returns the dialog's content and the response. */
async function answer(snap: Snap, method: string, params: Record<string, string>, approve = true) {
  const pending = snap.request({ origin: SITE, method, params })
  const dialog = await pending.getInterface()
  if (dialog.type !== 'confirmation') throw new Error(`Unexpected dialog: ${dialog.type}`)
  await (approve ? dialog.ok() : dialog.cancel())
  return { content: JSON.stringify(dialog.content), response: await responseOf(pending) }
}

// biome-ignore lint/suspicious/noExplicitAny: the tests check the shape of each result themselves
function resultOf(response: unknown): any {
  if (typeof response !== 'object' || response === null || !('result' in response)) {
    throw new Error(`Expected a result, got ${JSON.stringify(response)}`)
  }
  return response.result
}

const createKey = async (snap: Snap, algorithm: string, label = 'test key') =>
  resultOf((await answer(snap, 'pq_createKey', { algorithm, label })).response)

const listKeys = async (snap: Snap) => resultOf(await responseOf(snap.request({ origin: SITE, method: 'pq_listKeys' })))

describe.each(CASES)('$algorithm', ({ algorithm, publicKeyBytes, signatureBytes, noble, liboqs, keyId }) => {
  test('creates a key and signs a hash that both libraries accept', async () => {
    const snap = await installSnap()
    const created = await answer(snap, 'pq_createKey', { algorithm, label: 'my vault' })
    expect(created.content).toContain(SITE)
    expect(created.content).toContain(algorithm)
    expect(created.content).toContain('my vault')

    const key = resultOf(created.response)
    expect(key).toMatchObject({ algorithm, label: 'my vault' })
    expect(await listKeys(snap)).toEqual([key])

    const signed = await answer(snap, 'pq_signHash', { keyId: key.keyId, hash: HASH })
    // The dialog shows all of what the user approves, not a prefix.
    for (const shown of [SITE, algorithm, 'my vault', key.keyId, HASH]) expect(signed.content).toContain(shown)

    const result = resultOf(signed.response)
    expect(result).toMatchObject({ keyId: key.keyId, algorithm, hash: HASH })
    const signature = bytes(result.signature)
    const publicKey = bytes(key.publicKey)
    expect(publicKey).toHaveLength(publicKeyBytes)
    expect(signature).toHaveLength(signatureBytes)

    const hash = bytes(HASH)
    expect(noble.verify(signature, hash, publicKey)).toBe(true)
    expect(noble.verify(signature, tampered(hash), publicKey)).toBe(false)
    expect(noble.verify(tampered(signature), hash, publicKey)).toBe(false)

    const answers = await Promise.all([
      verifyWithLiboqs(liboqs, publicKey, hash, signature),
      verifyWithLiboqs(liboqs, publicKey, tampered(hash), signature),
      verifyWithLiboqs(liboqs, publicKey, hash, tampered(signature)),
    ])
    expect(answers).toEqual(['true', 'false', 'false'])
  })

  test('derives its keys from the recovery phrase', async () => {
    const twoKeys = async (secretRecoveryPhrase: string) => {
      const snap = await installSnap({ options: { secretRecoveryPhrase } })
      return [(await createKey(snap, algorithm, 'one')).keyId, (await createKey(snap, algorithm, 'two')).keyId]
    }
    const [first, second] = await twoKeys(TEST_PHRASE)
    expect(first).toBe(keyId)
    expect(second).not.toBe(first)
    const others = await twoKeys(OTHER_PHRASE)
    expect(others).not.toContain(first)
    expect(others).not.toContain(second)
  })
})

test('lists the algorithms with the lengths that the tests expect', async () => {
  const { request } = await installSnap()
  const algorithms = resultOf(await responseOf(request({ origin: SITE, method: 'pq_getAlgorithms' })))
  expect(algorithms).toEqual(
    CASES.map(({ algorithm, publicKeyBytes, signatureBytes }) =>
      expect.objectContaining({ algorithm, publicKeyBytes, signatureBytes }),
    ),
  )
})

test('creates and signs nothing when the user refuses', async () => {
  const snap = await installSnap()
  const refused = { error: expect.objectContaining({ code: 4001 }) }
  const creation = await answer(snap, 'pq_createKey', { algorithm: 'ML-DSA-44', label: 'no' }, false)
  expect(creation.response).toEqual(refused)
  expect(await listKeys(snap)).toEqual([])

  const { keyId } = await createKey(snap, 'ML-DSA-44')
  const signing = await answer(snap, 'pq_signHash', { keyId, hash: HASH }, false)
  expect(signing.response).toEqual(refused)
})

test('gives a key that is approved while another is being made its own index', async () => {
  const snap = await installSnap()
  const approve = async (label: string) => {
    const pending = snap.request({
      origin: SITE,
      method: 'pq_createKey',
      params: { algorithm: 'ML-DSA-44', label },
    })
    await ((await pending.getInterface()) as { ok(): Promise<void> }).ok()
    return { pending }
  }
  const requests = [await approve('one'), await approve('two')]
  const [first, second] = await Promise.all(requests.map(async ({ pending }) => resultOf(await responseOf(pending))))
  expect(first.publicKey).not.toBe(second.publicKey)
  expect(await listKeys(snap)).toHaveLength(2)
})

test.each([
  ['pq_createKey', { algorithm: 'ML-DSA-45', label: 'a' }],
  ['pq_createKey', { algorithm: 'toString', label: 'a' }],
  ['pq_createKey', { algorithm: 'ML-DSA-44' }],
  ['pq_createKey', { algorithm: 'ML-DSA-44', label: 'line\nbreak' }],
  ['pq_createKey', { algorithm: 'ML-DSA-44', label: 'a'.repeat(33) }],
  ['pq_createKey', { algorithm: 'ML-DSA-44', label: 'vault ' }],
  ['pq_createKey', { algorithm: 'ML-DSA-44', label: '\u3164' }], // a letter that is invisible
  ['pq_createKey', { algorithm: 'ML-DSA-44', label: 'v\u0430ult' }], // a Cyrillic letter that looks like an a
  ['pq_createKey', { algorithm: ['ML-DSA-44'], label: 'a' }],
  ['pq_createKey', { algorithm: 'ML-DSA-44', label: 'a', extra: 1 }],
  ['pq_signHash', { keyId: '0x00', hash: HASH }],
  ['pq_signHash', []],
])('refuses %s with %j before it asks the user', async (method, params) => {
  const { request } = await installSnap()
  const response = await request({ origin: SITE, method, params })
  expect(response).toRespondWithError(expect.objectContaining({ code: -32602 }))
})

test('signs nothing but exactly 32 bytes', async () => {
  const snap = await installSnap()
  const { keyId } = await createKey(snap, 'ML-DSA-44')
  const wrong = [
    'hello',
    '0x',
    '0x5a',
    HASH.slice(2),
    HASH.slice(0, -2),
    `${HASH}00`,
    `${HASH}\n`,
    HASH.toUpperCase(),
    7,
  ]
  for (const hash of wrong) {
    const response = await snap.request({ origin: SITE, method: 'pq_signHash', params: { keyId, hash } })
    expect(response).toRespondWithError(expect.objectContaining({ code: -32602 }))
  }
})

test('refuses a second key with the same label', async () => {
  const snap = await installSnap()
  await createKey(snap, 'ML-DSA-44', 'my vault')
  const params = { algorithm: 'SLH-DSA-SHA2-128s', label: 'my vault' }
  const response = await snap.request({ origin: SITE, method: 'pq_createKey', params })
  expect(response).toRespondWithError(expect.objectContaining({ code: -32602 }))
})

test('signs nothing with a key that the wallet no longer derives', async () => {
  const key = await createKey(await installSnap({ options: { secretRecoveryPhrase: OTHER_PHRASE } }), 'ML-DSA-44')
  const state = { keys: [{ ...key, index: 0 }] }
  const snap = await installSnap({ options: { secretRecoveryPhrase: TEST_PHRASE, state } })
  const { response } = await answer(snap, 'pq_signHash', { keyId: key.keyId, hash: HASH })
  expect(response).toEqual({ error: expect.objectContaining({ code: -32603 }) })
  expect(JSON.stringify(response)).toContain('no longer derives this key')
})

// Flask refuses every other website. The simulator does not, so this only guards the list.
test('allows the test page and the web app, and no other website', () => {
  expect(manifest.initialPermissions['endowment:rpc']).toEqual({
    allowedOrigins: [
      SITE,
      'https://harish829-stack.github.io',
      'https://pq-safe-smart-account-web.netlify.app',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
    ],
  })
})

test.each(['pq_exportSecretKey', 'pq_deleteKey'])('has no method %s', async (method) => {
  const { request } = await installSnap()
  const response = await request({ origin: SITE, method })
  expect(response).toRespondWithError(expect.objectContaining({ code: -32601 }))
})
