import type { SnapConfig } from '@metamask/snaps-cli'

const config: SnapConfig = {
  input: './src/index.tsx',
  server: { port: 8080 },
  // tsc checks the types.
  typescript: { enabled: false },
  // A library mentions Buffer in a part that the bundle leaves out, so the warning about it is false.
  stats: { buffer: false },
}

export default config
