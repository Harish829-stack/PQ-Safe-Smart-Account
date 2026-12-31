// Puts the test page into dist-page/ as plain files, with the noble modules and the fonts that it loads. The local server
// and GitHub Pages both serve that folder.
import { cp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { basename, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import v1 from '../../deployments/sepolia.json' with { type: 'json' }
import v2 from '../../deployments/sepolia-v2.json' with { type: 'json' }
import v3 from '../../deployments/sepolia-v3.json' with { type: 'json' }
import manifest from '../snap.manifest.json' with { type: 'json' }

const root = fileURLToPath(new URL('..', import.meta.url))
const out = join(root, 'dist-page')
/** The noble packages, from the same install that the Snap is built from. They sit next to each other. */
const noble = join(await realpath(join(root, 'node_modules/@noble/post-quantum')), '..')

await rm(out, { recursive: true, force: true })
await cp(join(root, 'site'), out, { recursive: true })
await cp(join(root, 'images'), join(out, 'images'), { recursive: true })
await writeFile(join(out, 'version.mjs'), `export const SNAP_VERSION = '${manifest.version}'\n`)

// The live contracts, by the numbers that the contract PQKeys gives the algorithms. Sepolia has none for Falcon-1024.
const contracts = {
  pqKeys: v3.pqKeys.address,
  verifiers: {
    'ML-DSA-44': { id: 0, address: v2.mldsa44Verifier.address },
    'ML-DSA-65': { id: 1, address: v1.mldsa65Verifier.address },
    'SLH-DSA-SHA2-128s': { id: 2, address: v2.slhdsaVerifier.address },
    'Falcon-512': { id: 3, address: v2.falconAdapter.address },
  },
}
await writeFile(join(out, 'contracts.mjs'), `export const CONTRACTS = ${JSON.stringify(contracts, null, 2)}\n`)
// The signing library's own code for Falcon's on-chain form. It imports nothing.
const falcon = await readFile(join(root, '../packages/signing/src/falcon.ts'), 'utf8')
await writeFile(join(out, 'falcon.mjs'), stripTypeScriptTypes(falcon))

for (const name of ['post-quantum', 'curves', 'hashes']) {
  await cp(await realpath(join(noble, name)), join(out, 'noble', name), {
    recursive: true,
    // The modules and their license. Not the TypeScript sources, the types or the packages' own dependencies.
    filter: (path) => (extname(path) ? extname(path) === '.js' : !['src', 'node_modules'].includes(basename(path))),
  })
}

for (const [name, file] of [
  ['@fontsource-variable/rethink-sans', 'rethink-sans-latin-wght-normal.woff2'],
  ['@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-400-normal.woff2'],
] as const) {
  const font = join(root, 'node_modules', name)
  await cp(join(font, 'files', file), join(out, 'fonts', file))
  await cp(join(font, 'LICENSE'), join(out, 'fonts', `${basename(name)}-LICENSE`))
}
