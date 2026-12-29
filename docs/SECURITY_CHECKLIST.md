# Security checklist: contracts

Checked on 28 December 2026 against `PQVault` and `PQVaultFactory`, version 1. For versions [2](VERSION_2.md) and
[3](VERSION_3.md), only the Slither and compiler checks under [Tools](#tools) were done, on 29 December. **Sepolia testnet only.** The ML-DSA-65
verifier is unaudited, and its authors write "DO NOT USE IN PRODUCTION". Nobody outside this project has reviewed our
contracts either.

Every test named here is in `contracts/test`. `pnpm test:contracts`, `pnpm test:fork`, `pnpm test:bundler` and
`pnpm test:mutation` run them.

## Authorization

| # | Requirement | How it is met | Evidence |
|---|---|---|---|
| 1 | Both signatures are always required | One `if (!(ecdsaValid && mldsaValid))` decides, and there is no other path to success | `test_ecdsaOnly_fails`, `test_mldsaOnly_fails`, `test_wrongEcdsaKey_fails`, `test_wrongMldsaKey_fails`, `test_swappedSignatures_fail`, bit-flip fuzz tests |
| 2 | The key in an operation is the committed one | `keccak256(expandedPqKey) == pqKeyId` before the verifier runs | `test_forgeryUnderADishonestKey_isStoppedByTheCommitment` makes a forgery that the real verifier accepts, and the vault refuses it. Also `test_allZeroOrResizedKey_fails`, `test_otherEncodingOfTheSameKey_fails` |
| 3 | Exact lengths and one form per signature | 65 and 3,309 bytes. OpenZeppelin refuses a high `s` and an invalid `v` | `test_wrongLengths_fail`, `test_highS_fails`, `test_invalidV_fails` |
| 4 | Malformed input never succeeds | `abi.decode` reverts, and the EntryPoint refuses the operation | `test_malformedAbi_isRefused`, `testFuzz_randomEncoding_isRefused` |
| 5 | Signatures cover the whole operation | `userOpHash` is the EIP-712 digest over the chain, EntryPoint, vault, nonce, calls and gas | `test_anyChangedField_fails`, `test_anotherVault_fails`, `test_anotherChain_fails`, `test_anotherEntryPoint_fails`, fuzz tests |
| 6 | No replay | The EntryPoint uses each nonce once | `test_replay_isRefused`, bundler test |
| 7 | Only the EntryPoint can call the vault | `BaseAccount` checks `execute`, `executeBatch` and `validateUserOp` | `test_directCalls_areRefused`, `test_recipientCannotReenter` |
| 8 | A failure can't be read as an aggregator address | The vault returns only 0 or 1, and EntryPoint v0.9 refuses 1 as an aggregator | `test_aggregatorCannotAbsorbASignatureFailure` |
| 9 | No owner bypass, admin, upgrade, pause or rotation | None exists. The vault has no storage, `delegatecall` or `selfdestruct`, and every setting is immutable | Source review, `invariant_configurationIsFixed` |
| 10 | Funds move only with both signatures | Follows from 1 to 9 | `invariant_fundsMoveOnlyWithBothSignatures` (32 runs, 800 calls) |

## Evidence and gas

| # | Requirement | How it is met | Evidence |
|---|---|---|---|
| 11 | One event per approved operation, never for a refused one | Emitted after both checks | `test_bothValid_executesAndEmitsExactlyOneEvent`, `invariant_oneEventAndOneNoncePerGenuineOperation` |
| 12 | Gas estimates include the ML-DSA check | The verifier runs even when ECDSA failed | `test_sampleSignature_costsAsMuchAsARealOne`, bundler test |
| 13 | Validation follows the ERC-7562 opcode and storage rules | No forbidden opcode, and no storage access | Trace in the bundler test (322,688 steps) |

Validation does break two ERC-7562 size limits, which bundlers may enforce: about 42 KB of data (limit 8,192 bytes) and
more than 500,000 gas. Pimlico's hosted bundler accepted this on Sepolia for every payment so far, but it doesn't
promise to.

## Creation and deployment

| # | Requirement | How it is met | Evidence |
|---|---|---|---|
| 14 | The address depends on the owner, `pqKeyId`, raw key, verifier and EntryPoint | CREATE2: the salt binds the raw key, and the init code binds the rest | `test_address_isBoundToEveryInput`, `testFuzz_predictionMatchesCreation` |
| 15 | Front-running a creation is harmless | The result doesn't depend on the caller, and a second call returns the same vault | `test_createVault_isIdempotentForAnyCaller` |
| 16 | Bad arguments are refused, also when predicting | Zero owner, zero key id and wrong key length | `test_rejectsZeroOwnerZeroKeyIdAndWrongKeyLength` |
| 17 | Deployment uses the expected code | The script reuses a contract only if its code hash equals this build | `test_deployScriptRefusesOtherCode`, `test_recordedContractsHaveTheRecordedCode`, and `test_liveFactoryIsThisBuild`, which compares the live factory and its vaults with this code |
| 18 | The deployer has no power afterwards | No constructor stores it | Source review |

## Tools

| Check | Result |
|---|---|
| Deliberate bugs in version 1 (`pnpm test:mutation`) | The tests catch all 17 |
| Slither 0.11.6 | 227 findings, none needs a change. See [SLITHER.md](SLITHER.md) |
| `forge lint`, `forge fmt --check` | Clean for our code |
| ZKNox's ML-DSA-65 tests, with NIST ACVP vectors | Pass |

### Known compiler bugs

Checked against Solidity's [list of known bugs](https://docs.soliditylang.org/en/latest/bugs.html).

- **Our contracts, solc 0.8.39:** three open bugs. Two don't apply, because we don't use `type(C).runtimeCode`
  (SOL-2026-11) and we compile through the IR (SOL-2026-9). For the third, SOL-2026-10, see below.
- **ML-DSA-65 verifier, solc 0.8.30, ZKNox's pin:** `make check_sol_2026_7` passes for SOL-2026-7. It has no storage, no
  recursion and no custom storage layout, which rules out the storage, recursion and layout bugs. SOL-2026-6 needs named
  arguments in a custom error, which it doesn't use.
- **SOL-2026-10** affects every compiler from 0.8.13 to 0.9.0, and no release fixes it yet. The optimizer can remove a
  memory write that is still needed. `scripts/check-sol-2026-10.sh` rebuilds without that step, for our contracts and the
  ML-DSA verifiers. In the creation code it only removes the first write of the free memory pointer, which the constructor
  replaces before reading it. Runtime code is identical, except in `PQVaultV2.changeAlgorithm`: there it removes two
  writes of storage slot 0 that a third one replaces, with the same values and no read in between. In version 3 it also
  removes zeros that the text right after them overwrites, and writes of one storage slot that the last one replaces with
  the complete value. **Not affected.** The
  Falcon and SLH-DSA verifiers were not checked.

## Known limits

These are accepted for this demo. The threat model and the app must state them.

1. **A dishonest key at creation.** The factory can't check that `pqKeyId` belongs to the raw key, and for a malicious
   key anyone can forge the ML-DSA half. The app must expand the raw key itself, compare the hashes and block deposits
   until they match.
2. **Losing either key locks the vault forever.** There is no recovery and no rotation.
3. **The event proves that both signatures were checked, not that the transfer succeeded.** It is emitted during
   validation, so it stays even if the call fails later. Check `success` in `UserOperationEvent` as well.
4. **Any contract can emit an event that looks the same.** Trust it only from a vault created by the known factory.
5. **Bytes the contract ignores.** ABI padding inside `userOp.signature` isn't checked, so a bundler can change it. The
   operation, its hash and both signatures stay the same.
6. **Gas for a new recipient.** Alto 0.0.21 estimates too little `callGasLimit` for a transfer that creates an account
   under Sepolia's current rules. The operation is then charged and its transfer fails. `packages/signing` therefore
   also asks the node for an estimate and uses the higher of the two, plus 20%.
7. **No token hooks and no EIP-1271.** Plain ERC-20 transfers and ETH work. `safeTransferFrom` of an NFT to the vault is
   refused, and the vault can't sign messages for other contracts.
8. **Only the vault's authorization is post-quantum.** The bundler's transaction and Ethereum's consensus are not.
