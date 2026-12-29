// Serves the test page on http://localhost:8316, to this machine only. The Snap accepts requests from this address alone.
import { readFile, realpath } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = 8316
const root = fileURLToPath(new URL('..', import.meta.url))
const TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.svg': 'image/svg+xml',
}

/** The noble packages, from the same install that the Snap is built from. They sit next to each other. */
const noble = join(await realpath(join(root, 'node_modules/@noble/post-quantum')), '..')

const FOLDERS = { '/noble/': noble, '/images/': join(root, 'images'), '/': join(root, 'site') }

createServer(async (request, response) => {
  const path = URL.parse(request.url ?? '/', 'http://localhost')?.pathname ?? ''
  for (const [prefix, folder] of Object.entries(FOLDERS)) {
    if (!path.startsWith(prefix)) continue
    const file = join(folder, path.slice(prefix.length) || 'index.html')
    const type = TYPES[extname(file)]
    const content = type && file.startsWith(folder + sep) ? await readFile(file).catch(() => undefined) : undefined
    if (type && content) {
      const headers = {
        'Content-Type': type,
        'Cache-Control': 'no-cache',
        // No other website may show this page in a frame and trick the user into clicking it.
        'Content-Security-Policy': "frame-ancestors 'none'",
      }
      response.writeHead(200, headers).end(content)
      return
    }
    break
  }
  response.writeHead(404).end('Not found')
}).listen(PORT, 'localhost', () => console.log(`Test page: http://localhost:${PORT}`))
