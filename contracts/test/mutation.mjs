// Mutation check: breaks the contracts on purpose, one change at a time, and expects the tests to fail each time.
// It edits contracts/src in place and always restores the files. Run it on a clean tree: pnpm test:mutation
import { execSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const root = new URL('../../', import.meta.url)
const VAULT = 'contracts/src/PQVault.sol'
const FACTORY = 'contracts/src/PQVaultFactory.sol'
if (execSync('git status --porcelain contracts/src', { cwd: root }).length)
  throw new Error('commit or stash contracts/src first')

const mutants = [
  ['the key commitment is not checked', VAULT, '|| keccak256(expandedPqKey) != pqKeyId', ''],
  ['either signature is enough', VAULT, '!(ecdsaValid && mldsaValid)', '!(ecdsaValid || mldsaValid)'],
  ['the ECDSA result is ignored', VAULT, '!(ecdsaValid && mldsaValid)', '!mldsaValid'],
  ['the ML-DSA result is ignored', VAULT, '!(ecdsaValid && mldsaValid)', '!ecdsaValid'],
  ['the recovered signer is not compared with the owner', VAULT, '&& signer == ecdsaOwner', ''],
  [
    'returns before the ML-DSA check when ECDSA fails',
    VAULT,
    '        // Runs even when ECDSA failed.',
    '        if (!ecdsaValid) return SIG_VALIDATION_FAILED;\n        // Runs even when ECDSA failed.',
  ],
  ['the ECDSA length is not checked', VAULT, 'ecdsaSignature.length != ECDSA_SIGNATURE_BYTES || ', ''],
  ['the ML-DSA length is not checked', VAULT, 'mldsaSignature.length != MLDSA65_SIGNATURE_BYTES\n', 'false\n'],
  ['any non-zero answer of the verifier is accepted', VAULT, '== ISigVerifier.verify.selector', '!= bytes4(0)'],
  [
    'the event is emitted and accepted without the checks',
    VAULT,
    'if (!(ecdsaValid && mldsaValid)) return SIG_VALIDATION_FAILED;',
    '',
  ],
  ['a zero owner is accepted', VAULT, 'if (ecdsaOwner_ == address(0)) revert ZeroOwner();', ''],
  ['a zero key id is accepted', VAULT, 'if (pqKeyId_ == bytes32(0)) revert ZeroPqKeyId();', ''],
  ['success is returned as failure', VAULT, 'return SIG_VALIDATION_SUCCESS;', 'return SIG_VALIDATION_FAILED;'],
  [
    'anyone can call execute',
    VAULT,
    '    /// @inheritdoc BaseAccount\n    function entryPoint',
    '    function _requireForExecute() internal view override {}\n\n    /// @inheritdoc BaseAccount\n    function entryPoint',
  ],
  ['the raw key does not change the address', FACTORY, 'keccak256(mldsaPublicKey)', 'bytes32(0)'],
  [
    'the raw key length is not checked',
    FACTORY,
    'if (mldsaPublicKey.length != MLDSA65_PUBLIC_KEY_BYTES)',
    'if (false)',
  ],
  [
    'the event is repeated for an existing vault',
    FACTORY,
    'if (vault.code.length != 0) return vault;',
    'if (vault.code.length != 0) {\n            emit VaultCreated(vault, ecdsaOwner, pqKeyId, mldsaPublicKey);\n            return vault;\n        }',
  ],
]

let survived = 0
for (const [name, file, from, to] of mutants) {
  const url = new URL(file, root)
  const original = readFileSync(url, 'utf8')
  if (!original.includes(from)) throw new Error(`text not found for: ${name}`)
  let output
  try {
    writeFileSync(url, original.replaceAll(from, to))
    const run = spawnSync(
      'forge',
      // Every change is in version 1, so the tests of version 2 would only make each run four times slower.
      [
        'test',
        '--no-match-path',
        'contracts/test/{fork,v2}/*',
        '--no-match-contract',
        'Invariant|Gas',
        '--fuzz-runs',
        '32',
      ],
      { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 },
    )
    output = run.stdout + run.stderr
  } finally {
    writeFileSync(url, original)
  }
  if (/Compiler run failed/.test(output)) throw new Error(`does not compile: ${name}`)
  const failed = new Set([...output.matchAll(/^\[FAIL.*\] (\w+)\(/gm)].map((m) => m[1]))
  if (!failed.size) survived++
  console.log(`${failed.size ? 'caught  ' : 'SURVIVED'}  ${name}  (${failed.size} tests failed)`)
}
console.log(`${mutants.length - survived} of ${mutants.length} caught`)
process.exitCode = survived ? 1 : 0
