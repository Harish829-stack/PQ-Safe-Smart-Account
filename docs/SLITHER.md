# Slither triage

Slither 0.11.6, run on 29 December 2026 with `scripts/slither.sh`. It covers the code that ships: our contracts of
version 1 and [version 2](VERSION_2.md) with everything they import, and ZKNox's ML-DSA and Falcon-512 verifiers.

**Left out:** the SLH-DSA verifier, because it is written in Yul, which Slither can't read. Also tests, forge-std and the
EntryPoint, which is the official v0.9 deployment.

**Result: 227 findings, none of which needs a change.** Nine are rated High or Medium, and each is explained below.

## Our contracts and their imports (34)

| Impact | Finding | Where | Decision |
|---|---|---|---|
| High | `arbitrary-send-eth` | `BaseAccount._payPrefund` (account-abstraction) | **False positive.** It sends ETH to `msg.sender`, and `validateUserOp` has already required that to be the EntryPoint. ERC-4337 works this way: the account pays its own gas. `test_directCalls_areRefused` covers a direct call. |
| Medium | `unused-return` (2) | `_validateSignature` in `PQVault` and `PQVaultV2`, third value of `ECDSA.tryRecover` | **Accepted.** That value only describes the error (the bad length or `s`). The code uses the signer and the error code. |
| Informational | `low-level-calls` (1) | `BaseAccount._payPrefund` | Accepted. Ignoring the result is deliberate: the EntryPoint checks that it was paid. |
| Informational | `assembly` (8) | `Exec`, `Create2`, `ECDSA` | Accepted. Unchanged library code from pinned releases. |
| Informational | `assembly` (1) | `Falcon512Adapter.verify` | Accepted. It copies 1,024 bytes each of the signature and the key into new arrays of exactly that size, after both lengths were checked. |
| Informational | `dead-code` (10) | `Helpers.sol` (account-abstraction) | Accepted. Unused library functions, which the compiler leaves out. |
| Informational | `solc-version` (2), `pragma` (1) | Version ranges in vendored files | Accepted. Everything here is compiled with exactly 0.8.39. Known bugs in that version are covered in the [security checklist](SECURITY_CHECKLIST.md). |
| Informational | `naming-convention` (6) | `_ENTRY_POINT` in both vaults, and the four verifiers in `PQVaultFactoryV2` | Accepted. An immutable in capitals follows the Solidity style guide. |
| Informational | `too-many-digits` (2) | `predictVault` in both factories | False positive. The "literal" is the vault's creation code. |

## ML-DSA verifiers, ZKNoxHQ/ETHDILITHIUM (161)

We don't edit this code. We deploy the ML-DSA-65 and ML-DSA-44 variants. The project also contains ML-DSA-87.

| Impact | Finding | Where | Decision |
|---|---|---|---|
| High | `encode-packed-collision` (3) | `verifyInternal`, one per variant | **False positive.** It joins `tr` and `M'`. `tr` is a 64-byte slice at a fixed position, so two different inputs can't produce the same bytes. FIPS 204 defines the hash this way. |
| High | `encode-packed-collision` (3) | `verify` with a context, one per variant | **False positive.** The context's length is encoded in front of it, as FIPS 204 requires. The vaults don't use this function. |
| Informational | `dead-code` (148) | Library functions | Accepted. Reference kernels and helpers for other variants, which the compiler leaves out. |
| Informational | `naming-convention` (3), `solc-version` (2), `pragma` (1), `cyclomatic-complexity` (1) | | Accepted. Style, and version ranges. The verifiers are compiled with exactly 0.8.30. |

## Falcon-512 verifier, ZKNox's code in solidity-pqc (32)

We don't edit this code either. `Falcon512Verifier.sol` from the same folder is left out, because version 2 uses our
`Falcon512Adapter` instead.

| Impact | Finding | Decision |
|---|---|---|
| Informational | `dead-code` (29), `naming-convention` (2), `assembly` (1) | Accepted. Unused library functions, which the compiler leaves out, and style. |

Slither looks for known code patterns. It can't tell whether the arithmetic of a verifier is right. Confidence in that
comes from the verifiers' own test vectors and our tests against `@noble/post-quantum`, and neither replaces an audit.
