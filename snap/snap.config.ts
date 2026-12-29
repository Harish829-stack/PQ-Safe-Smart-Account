import type { SnapConfig } from '@metamask/snaps-cli'

const config: SnapConfig = {
  input: './src/index.tsx',
  server: { port: 8080 },
  // tsc checks the types. The code uses no Node.js built-ins, so none are bundled.
  typescript: { enabled: false },
}

export default config
