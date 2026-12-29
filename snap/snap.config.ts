import type { SnapConfig } from '@metamask/snaps-cli'

const config: SnapConfig = {
  input: './src/index.tsx',
  // MetaMask derives the keys from this address. Other Snaps often use 8080, and one that did would get the same keys.
  server: { port: 8317 },
  // tsc checks the types.
  typescript: { enabled: false },
  // A library mentions Buffer in a part that the bundle leaves out, so the warning about it is false.
  stats: { buffer: false },
}

export default config
