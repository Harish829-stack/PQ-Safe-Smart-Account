// Puts the test page and the noble modules that it loads into dist-page/, as plain files for GitHub Pages.
import { cp, realpath, rm } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const out = join(root, 'dist-page')
/** The noble packages, from the same install that the Snap is built from. They sit next to each other. */
const noble = join(await realpath(join(root, 'node_modules/@noble/post-quantum')), '..')

await rm(out, { recursive: true, force: true })
await cp(join(root, 'site'), out, { recursive: true })
await cp(join(root, 'images'), join(out, 'images'), { recursive: true })
for (const name of ['post-quantum', 'curves', 'hashes']) {
  await cp(await realpath(join(noble, name)), join(out, 'noble', name), {
    recursive: true,
    // The modules and their license. Not the TypeScript sources, the types or the packages' own dependencies.
    filter: (path) => (extname(path) ? extname(path) === '.js' : !['src', 'node_modules'].includes(basename(path))),
  })
}
console.log(`Test page: ${out}`)
