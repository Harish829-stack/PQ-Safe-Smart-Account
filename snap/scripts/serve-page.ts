// Serves dist-page/ on http://localhost:8316, to this machine only.
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = 8316
const folder = fileURLToPath(new URL('../dist-page', import.meta.url))
const TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

createServer(async (request, response) => {
  const path = URL.parse(request.url ?? '/', 'http://localhost')?.pathname ?? ''
  const file = join(folder, path === '/' ? 'index.html' : path)
  const type = TYPES[extname(file)]
  const content = type && file.startsWith(folder + sep) ? await readFile(file).catch(() => undefined) : undefined
  if (!type || !content) {
    response.writeHead(404).end('Not found')
    return
  }
  const headers = {
    'Content-Type': type,
    'Cache-Control': 'no-cache',
    // No other website may show this page in a frame and trick the user into clicking it.
    'Content-Security-Policy': "frame-ancestors 'none'",
  }
  response.writeHead(200, headers).end(content)
})
  .on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EADDRINUSE') throw error
    console.error(
      `Port ${PORT} is taken. Most likely "pnpm start" still runs in another window: stop it there with Ctrl+C.`,
    )
    process.exit(1)
  })
  .listen(PORT, 'localhost', () => console.log(`Test page: http://localhost:${PORT}`))
