export default {
  preset: '@metamask/snaps-jest',
  // MetaMask derives a Snap's entropy from its ID, and a local ID holds the port. Fixed, so that the expected keys are too.
  testEnvironmentOptions: { server: { port: 8087 } },
  transform: { '^.+\\.[cm]?[jt]sx?$': ['@swc/jest', { jsc: { parser: { syntax: 'typescript' }, target: 'es2022' } }] },
  // Several packages ship ES modules only, and Jest runs CommonJS, so everything is transformed.
  transformIgnorePatterns: [],
}
