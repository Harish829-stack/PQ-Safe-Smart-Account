export default {
  preset: '@metamask/snaps-jest',
  transform: { '^.+\\.[cm]?[jt]sx?$': ['@swc/jest', { jsc: { parser: { syntax: 'typescript' }, target: 'es2022' } }] },
  // Several packages ship ES modules only, and Jest runs CommonJS, so everything is transformed.
  transformIgnorePatterns: [],
}
