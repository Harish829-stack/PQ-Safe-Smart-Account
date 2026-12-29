// Mutation check: breaks the contracts on purpose, one change at a time, and expects the tests to fail each time.
// It edits contracts/src in place and always restores the files. Run it on a clean tree: pnpm test:mutation
import { execSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const root = new URL('../../', import.meta.url)
const VAULT = 'contracts/src/PQVault.sol'
const FACTORY = 'contracts/src/PQVaultFactory.sol'
const VAULT_V3 = 'contracts/src/v3/PQVaultV3.sol'
const FACTORY_V3 = 'contracts/src/v3/PQVaultFactoryV3.sol'
const MESSAGES_V3 = 'contracts/src/v3/VaultMessages.sol'
const KEYS_V3 = 'contracts/src/v3/PQKeys.sol'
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

  // Version 3. Its checks of the post-quantum signature's length are left out: the verifiers check it again.
  ['v3: the key commitment is not checked', VAULT_V3, ' || keccak256(pqKey) != keyId', ''],
  ['v3: either signature is enough', VAULT_V3, '!(ecdsaValid && pqValid)', '!(ecdsaValid || pqValid)'],
  ['v3: the recovered signer is not compared with the owner', VAULT_V3, ' && signer == ecdsaOwner', ''],
  [
    'v3: the keys sign the bare userOpHash',
    VAULT_V3,
    'bytes32 hash = operationHash(userOp, userOpHash);',
    'bytes32 hash = userOpHash;',
  ],
  ['v3: anyone can call the changes', VAULT_V3, '        _requireFromEntryPoint();\n', ''],
  ['v3: anyone can initialize', VAULT_V3, 'if (msg.sender != address(config)) revert NotFromFactory();', ''],
  ['v3: a vault can be initialized twice', VAULT_V3, 'if (pqKeyId != 0) revert AlreadyInitialized();', ''],
  ['v3: a zero owner is accepted', VAULT_V3, 'if (ecdsaOwner_ == address(0)) revert ZeroOwner();', ''],
  ['v3: the same key is accepted', VAULT_V3, 'if (newKeyId == pqKeyId) revert SameKey();', ''],
  ['v3: the same owner is accepted', VAULT_V3, 'if (newOwner == ecdsaOwner) revert SameOwner();', ''],
  ['v3: any answer to the new key is accepted', VAULT_V3, '!= ISigVerifier.verify.selector', '== bytes4(0)'],
  ['v3: the new owner does not have to sign', VAULT_V3, ' || signer != newOwner', ''],
  ['v3: a new key does not raise the version', VAULT_V3, 'newKeyId, ++keyVersion', 'newKeyId, keyVersion'],
  ['v3: a new owner does not raise the version', VAULT_V3, 'newOwner, ++keyVersion', 'newOwner, keyVersion'],
  ['v3: the verifier stays the old one', VAULT_V3, '        pqVerifier = newVerifier;\n', ''],
  [
    'v3: a payment does not cover the operation',
    MESSAGES_V3,
    'amount, to, fee, keyVersion, userOpHash',
    'amount, to, fee, keyVersion, uint256(0)',
  ],
  ['v3: a call without a message is accepted', MESSAGES_V3, '        revert UnknownCall();\n    }', '    }'],
  ['v3: data is shown as a payment', MESSAGES_V3, 'if (data.length == 0) return', 'if (data.length < 100) return'],
  [
    'v3: the fee is rounded down',
    MESSAGES_V3,
    'Math.ceilDiv(gas * userOp.unpackMaxFeePerGas(), unit)',
    '(gas * userOp.unpackMaxFeePerGas() / unit)',
  ],
  ['v3: the fee leaves out the verification', MESSAGES_V3, 'userOp.unpackVerificationGasLimit() + ', ''],
  ['v3: isVault is never set', FACTORY_V3, '        isVault[vault] = true;\n', ''],
  [
    'v3: the owner does not change the address',
    FACTORY_V3,
    'abi.encode(ecdsaOwner, algorithm, publicKey)',
    'abi.encode(algorithm, publicKey)',
  ],
  [
    'v3: predictVault accepts an invalid Falcon key',
    FACTORY_V3,
    'if (algorithm == Algorithm.FALCON512) pqKeys.verifierKey(algorithm, publicKey);',
    '',
  ],
  [
    'v3: a key of a wrong length is derived',
    KEYS_V3,
    'if (publicKey.length != algorithm.rawKeyBytes()) revert InvalidPublicKeyLength(publicKey.length);',
    '',
  ],
  ['v3: any Keccak helper is accepted', KEYS_V3, 'if (helper.codehash != F1600_CODEHASH) revert BadHelper();', ''],
  ['v3: Falcon coefficients are not checked', KEYS_V3, 'if (bad) revert InvalidPublicKey();', ''],
  [
    'v3: another first byte is accepted for Falcon',
    KEYS_V3,
    'if (publicKey[0] != 0x09) revert InvalidPublicKey();',
    '',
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
      // Only the tests of the version that the change is in. The others would make each run several times slower.
      [
        'test',
        ...(file.includes('/v3/')
          ? ['--match-path', 'contracts/test/v3/*']
          : ['--no-match-path', 'contracts/test/{fork,v2,v3}/*']),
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
