// Puts the test page into dist-page/ as plain files, with the noble modules and the fonts that it loads. The local server
// and GitHub Pages both serve that folder.
import { cp, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import manifest from '../snap.manifest.json' with { type: 'json' }

const root = fileURLToPath(new URL('..', import.meta.url))
const out = join(root, 'dist-page')
/** The noble packages, from the same install that the Snap is built from. They sit next to each other. */
const noble = join(await realpath(join(root, 'node_modules/@noble/post-quantum')), '..')

await rm(out, { recursive: true, force: true })
await cp(join(root, 'site'), out, { recursive: true })
await cp(join(root, 'images'), join(out, 'images'), { recursive: true })
await writeFile(join(out, 'version.mjs'), `export const SNAP_VERSION = '${manifest.version}'\n`)

for (const name of ['post-quantum', 'curves', 'hashes']) {
  await cp(await realpath(join(noble, name)), join(out, 'noble', name), {
    recursive: true,
    // The modules and their license. Not the TypeScript sources, the types or the packages' own dependencies.
    filter: (path) => (extname(path) ? extname(path) === '.js' : !['src', 'node_modules'].includes(basename(path))),
  })
}

for (const [name, file] of [
  ['@fontsource-variable/ibm-plex-sans', 'ibm-plex-sans-latin-wght-normal.woff2'],
  ['@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-400-normal.woff2'],
] as const) {
  const font = join(root, 'node_modules', name)
  await cp(join(font, 'files', file), join(out, 'fonts', file))
  await cp(join(font, 'LICENSE'), join(out, 'fonts', `${basename(name)}-LICENSE`))
}
