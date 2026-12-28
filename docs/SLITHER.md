# Slither triage

Slither 0.11.6, run on 28 December 2026 with `scripts/slither.sh`. It covers the code that ships: `PQVault` and
`PQVaultFactory` with everything they import, and the vendored ML-DSA-65 verifier project. Tests, forge-std and the
EntryPoint are left out. The EntryPoint is the official v0.9 deployment, and we don't compile or change it.

**Result: 187 findings, none of which needs a change.** Eight are rated High or Medium, and each is explained below.

## Our contracts and their imports (26)

| Impact | Finding | Where | Decision |
|---|---|---|---|
| High | `arbitrary-send-eth` | `BaseAccount._payPrefund` (account-abstraction) | **False positive.** It sends ETH to `msg.sender`, and `validateUserOp` has already required that to be the EntryPoint. ERC-4337 works this way: the account pays its own gas. `test_directCalls_areRefused` covers a direct call. |
| Medium | `unused-return` | `PQVault._validateSignature`, third value of `ECDSA.tryRecover` | **Accepted.** That value only describes the error (the bad length or `s`). The code uses the signer and the error code. |
| Informational | `low-level-calls` (1) | `BaseAccount._payPrefund` | Accepted. Ignoring the result is deliberate: the EntryPoint checks that it was paid. |
| Informational | `assembly` (8) | `Exec`, `Create2`, `ECDSA` | Accepted. Unchanged library code from pinned releases. |
| Informational | `dead-code` (10) | `Helpers.sol` (account-abstraction) | Accepted. Unused library functions, which the compiler leaves out. |
| Informational | `solc-version` (2), `pragma` (1) | Version ranges in vendored files | Accepted. Everything here is compiled with exactly 0.8.39. Known bugs in that version are covered in the [security checklist](SECURITY_CHECKLIST.md). |
| Informational | `naming-convention` (1) | `PQVault._ENTRY_POINT` | Accepted. An immutable in capitals follows the Solidity style guide. |
| Informational | `too-many-digits` (1) | `PQVaultFactory.predictVault` | False positive. The "literal" is the vault's creation code. |

## ML-DSA-65 verifier, ZKNoxHQ/ETHDILITHIUM (161)

We don't edit this code. The project also contains the ML-DSA-44 and ML-DSA-87 variants, which we don't deploy.

| Impact | Finding | Where | Decision |
|---|---|---|---|
| High | `encode-packed-collision` (3) | `verifyInternal`, one per variant | **False positive.** It joins `tr` and `M'`. `tr` is a 64-byte slice at a fixed position, so two different inputs can't produce the same bytes. FIPS 204 defines the hash this way. |
| High | `encode-packed-collision` (3) | `verify` with a context, one per variant | **False positive.** The context's length is encoded in front of it, as FIPS 204 requires. The vault doesn't use this function. |
| Informational | `dead-code` (148) | Library functions | Accepted. Reference kernels and helpers for other variants, which the compiler leaves out. |
| Informational | `naming-convention` (3), `solc-version` (2), `pragma` (1), `cyclomatic-complexity` (1) | | Accepted. Style, and version ranges. The verifier is compiled with exactly 0.8.30. |

Slither looks for known code patterns. It can't tell whether the ML-DSA arithmetic is right. Confidence in that comes
from ZKNox's NIST test vectors and our tests against `@noble/post-quantum`, and neither replaces an audit.
