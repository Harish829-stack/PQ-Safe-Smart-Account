import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { NextConfig } from 'next'

const root = join(import.meta.dirname, '../..')

// The keys live in the repository's own .env or .env.local, next to the deploy scripts. The first file that sets a
// value wins, and a value from the shell wins over both.
for (const file of ['.env.local', '.env']) if (existsSync(join(root, file))) process.loadEnvFile(join(root, file))

const securityHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
}

export default {
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@pq-vault/signing'],
  // The signing library and ZKNox's key script are outside this folder.
  turbopack: { root },
  outputFileTracingRoot: root,
  // The pages before version 1 and version 2 became one flow each. Old links keep working.
  redirects: async () => [
    { source: '/v2', destination: '/vault', permanent: false },
    { source: '/create', destination: '/v1', permanent: false },
    { source: '/send', destination: '/v1', permanent: false },
  ],
  headers: async () => [
    { source: '/:path*', headers: Object.entries(securityHeaders).map(([key, value]) => ({ key, value })) },
  ],
} satisfies NextConfig
