# Internal audit: contracts of versions 1 and 2

Verified as of 29 December 2026, at commit `bd1c918`. Sepolia only.

> **This is not an independent audit.** It was made with an AI assistant that also wrote version 2, so it can share that
> code's blind spots. Don't show it to clients as a third-party audit. Before real funds, both the contracts and the four
> verifiers need one.

## Result

**No way was found to move funds without two valid signatures by the keys that a vault committed to.** The problems are
about what happens around that rule: lost keys, keys that nobody checked, and parts that can never be replaced.

| Severity | Count | Findings |
|---|---|---|
| Critical | 0 | |
| High | 1 | H-01, accepted in the threat model |
| Medium | 3 | M-01 to M-03 |
| Low | 6 | L-01 to L-06 |
| Informational | 9 | I-01 to I-09 |

Severity is impact times likelihood, with the matrix that
[Cantina used for EntryPoint v0.9](https://github.com/eth-infinitism/account-abstraction/blob/develop/audits/ERC-4337%20Account%20Abstraction%20v0.9%20Security%20Review%20-%20Cantina.pdf).
It is rated as if the vaults held real funds. On a testnet, nothing here is urgent.

**The deployed contracts can't be changed,** so versions 1 and 2 keep every finding.

**[Version 3](VERSION_3.md), live on Sepolia since 30 December 2026, fixes M-01, M-02 and L-04, and the second case of
L-01.** Its contracts were written after this review, by the same assistant, and are not part of it. H-01, M-03, L-02,
I-01 and I-02 are open there as well.

| ID | Finding | v1 | v2 |
|---|---|---|---|
| [H-01](#h-01-losing-one-key-locks-the-funds-forever) | Losing one key locks the funds forever | ✓ | ✓ |
| [M-01](#m-01-the-published-key-is-never-compared-with-the-key-in-use) | The published key is never compared with the key in use | ✓ | ✓ |
| [M-02](#m-02-the-ecdsa-owner-can-never-be-replaced) | The ECDSA owner can never be replaced | ✓ | ✓ |
| [M-03](#m-03-the-funds-depend-on-unaudited-verifiers-that-cant-be-retired) | The funds depend on unaudited verifiers that can't be retired | ✓ | ✓ |
| [L-01](#l-01-a-key-change-doesnt-cancel-what-the-old-key-signed) | A key change doesn't cancel what the old key signed | | ✓ |
| [L-02](#l-02-signed-operations-never-expire) | Signed operations never expire | ✓ | ✓ |
| [L-03](#l-03-a-vault-can-be-created-for-keys-that-nobody-has) | A vault can be created for keys that nobody has | ✓ | ✓ |
| [L-04](#l-04-changehash-is-not-eip-712) | `changeHash` is not EIP-712 | | ✓ |
| [L-05](#l-05-most-operations-exceed-the-limits-of-the-public-mempool) | Most operations exceed the limits of the public mempool | ✓ | ✓ |
| [L-06](#l-06-the-tests-of-version-2-miss-half-of-the-deliberate-bugs) | The tests of version 2 miss half of the deliberate bugs | | ✓ |
| [I-01 to I-09](#informational) | Missing standards, and smaller points | ✓ | ✓ |

## Scope and method

**In scope:** `PQVault`, `PQVaultFactory`, `PQVaultV2`, `PQVaultFactoryV2`, `Algorithms`, `Falcon512Adapter` and the two
deployment scripts, all read line by line. The parts of `BaseAccount` and EntryPoint v0.9 that they rely on were read too.

**Tested as black boxes:** the four verifiers. Their mathematics was not reviewed.

**Out of scope:** the web app, the Snaps, the signing library, and Ethereum itself.

| Check | Result |
|---|---|
| Proof-of-concept tests, with the real EntryPoint, verifiers and signatures | 13, in [`AuditPoC.t.sol`](../contracts/test/v2/AuditPoC.t.sol). 11 show findings, 2 refute an attack |
| Malformed and mutated signatures, compared with `@noble/post-quantum` | 6,125 cases, no disagreement. Reordered, repeated and padded ML-DSA hints and unreduced Falcon coefficients are all refused |
| Genuine signatures by new keys | 1,560 of 1,560 accepted: 500 for each lattice algorithm, 60 for SLH-DSA |
| ERC-7562 opcode and storage rules, by trace | No forbidden opcode for any algorithm. Version 2 reads two slots of its own storage and nothing else |
| Compiler bug SOL-2026-10 | None of the eight contracts is affected. This includes the Falcon and SLH-DSA verifiers, which the checklist lists as not checked. See [I-08](#informational) |
| Deliberate bugs in version 2 | 15 of 29 caught. See L-06 |
| Deployed code | A fresh build has the code hashes in both deployment files, and the factory maps each algorithm to the right verifier. The build machine couldn't reach Sepolia, so the live code itself was not read again |

```sh
forge test --match-contract AuditPoC -vv
```

A proof-of-concept test passes while its finding is open. Turn it around when you fix the finding.

### The six common ERC-4337 mistakes

From [Trail of Bits' list](https://blog.trailofbits.com/2026/03/11/six-mistakes-in-erc-4337-smart-accounts/):

| Mistake | Here |
|---|---|
| Open access to `execute` | **Safe.** Only the EntryPoint can call `execute`, `executeBatch` and `changeAlgorithm`. The vault can't call them through itself either |
| Gas fields not signed | **Safe.** Both keys sign the EntryPoint's `userOpHash`, which covers them |
| State written during validation | **Safe.** Validation writes nothing |
| ERC-1271 replay | **Not applicable.** There is no ERC-1271. See I-01 |
| Relying on a revert to avoid the fee | **Known.** A payment that fails still costs its fee |
| Open `initialize` under EIP-7702 | **Safe.** There is no initializer |

## High

### H-01: Losing one key locks the funds forever

**Where:** both vaults. **Status:** accepted in the [threat model](THREAT_MODEL.md#losing-a-key).

Two keys are needed for everything, and there is no recovery, guardian or delay. So a vault is **easier to lose**
than an ordinary account, although it is harder to steal from.

- **Version 1** is the worse case. The QuantumShield Snap doesn't derive its key from the recovery phrase, and any
  connected website can ask to delete it.
- **Version 2** uses PQ Signer, which does derive its keys from the phrase. They come back only if they are created again
  in the same order.

**Common practice:** wallets for real funds have social recovery, a delayed recovery key, or more signers than needed
(2 of 3).

**Fix:** add a recovery key that can propose new keys. The change takes effect after a delay, such as 7 days, and either
current key can cancel it. The delay matters: without it, recovery is a way around the two signatures.

## Medium

### M-01: The published key is never compared with the key in use

**Where:** `createVault` in both factories, `PQVaultV2.changeAlgorithm`.
**Tests:** `test_M01_*` (3).

Both functions take the public key twice: in its standard form (`publicKey`), and in the verifier's form (`pqKeyId` or
`newKey`). **Nothing checks that they belong together**, and the events publish the first as if they did.

This matters because some keys in the verifier's form are **forgeable**: anybody can sign for them without a secret. The
tests create a vault, and change one, so that:

1. the event shows an honest ML-DSA-65 key,
2. the vault really uses a forgeable one,
3. **a stolen ECDSA key alone then takes the ETH.**

In `changeAlgorithm`, the new key's own signature doesn't help, because it can be forged as well. The comment there says
that the signature "proves that its owner holds it". For a forgeable key it doesn't.

**Who is at risk:** your web app is safe, because it derives the key itself before it allows a deposit. A changed web app,
or another tool that trusts the event, is not.

**Fix,** by algorithm:

| Algorithm | What to do |
|---|---|
| SLH-DSA | Both forms are the same 32 bytes. Compare them. This costs almost nothing |
| Falcon-512, ML-DSA-44 | Derive the verifier's form on-chain, once per key. solidity-pqc's `register` does this and also stores the key, for a published 779,525 gas (Falcon) and 6,980,946 gas (ML-DSA-44) |
| ML-DSA-65 | The same idea. No implementation was found, so the cost is unknown |

Until then, rename the event's field to `claimedPublicKey`, and correct the comment.

### M-02: The ECDSA owner can never be replaced

**Where:** `ecdsaOwner` is immutable in both vaults.

Version 2 can replace the post-quantum key but not the ECDSA key. Yet ECDSA is the one that a quantum computer breaks, and
every operation reveals its public key. After that, or after an ordinary leak, **the vault has one working layer for
good**, and a flaw in one unaudited verifier is enough to empty it.

The only way out is a new vault with a new address.

**Fix:** a `changeOwner` like `changeAlgorithm`: both current keys approve it, and the new owner signs too. This was tried
on a copy of version 2 and works.

### M-03: The funds depend on unaudited verifiers that can't be retired

**Where:** `pqVerifier` in version 1, the factory's list in version 2.

All four verifiers are unaudited, and ZKNox marks its own as not for production. If one of them:

| Fails like this | Version 1 | Version 2 |
|---|---|---|
| Accepts a false signature | Only ECDSA protects the vault | The same, until the owner changes the algorithm. **Other vaults can still change to the broken one** |
| Refuses good signatures | **Funds locked** | **Funds locked**, because a change needs the current verifier as well |

7,685 test signatures showed neither failure. That makes one less likely, and it is no replacement for an audit.

**Fix:** pay for an audit of the verifiers that you keep, and offer fewer. Each one is another part to trust. In version 3,
let the factory block **new** use of a verifier. It must never be able to change existing vaults, or it becomes an admin.

## Low

### L-01: A key change doesn't cancel what the old key signed

**Where:** `PQVaultV2.changeAlgorithm`. **Tests:** `test_L01_*` (2).

The V2 page said "The old key stops working as soon as the change is done." There are two exceptions:

1. **In the same bundle.** The EntryPoint validates all operations before it runs any. A payment signed by the old key,
   in the same bundle, runs after the change.
2. **After changing back.** From key A to B and back to A, an unused operation signed by A becomes valid again.

Both keys approved these operations, so nobody steals anything. But a user may change the key exactly to cancel something.

**Fix:** require `nonce >> 64 == changeCount` in `_validateNonce`, and use `changeCount` as the nonce key in the signing
library. This was tried and fixes case 2. Case 1 stays possible for operations that were signed for the same `changeCount`.

### L-02: Signed operations never expire

**Where:** `_validateSignature` returns 0, which means valid forever. **Test:** `test_L02_*` runs one ten years later.

ERC-4337 lets an account return a deadline (`validUntil`). Without one, a bundler that keeps a signed payment can still
send it much later, as long as its nonce is unused.

**Fix:** an `executeUntil(uint48 validUntil, Call[] calls)`. The deadline is in the signed call data, and validation returns
it to the EntryPoint. This was tried and works: a late operation is refused with `AA22`.

### L-03: A vault can be created for keys that nobody has

**Where:** both factories. **Test:** `test_L03_*`.

A wrong owner address or key hash creates a vault that looks normal, accepts ETH, and can never pay. Version 2 already
knows the answer: `changeAlgorithm` asks the new key to sign first. Creation doesn't.

**Fix:** let both keys sign a creation hash, and check it in the factory. The post-quantum check adds roughly the
validation gas in the table under L-05.

### L-04: `changeHash` is not EIP-712

**Where:** `PQVaultV2.changeHash`.

It looks like an EIP-712 struct hash, but has no `0x1901` prefix and no domain separator. A wallet can't show what it
means, so PQ Signer shows 32 bytes and the user signs blind. No replay was found: the hash covers the chain, the vault and
the number of the change.

**Fix:** use OpenZeppelin's `EIP712`. Then a wallet can show "change vault X to algorithm Y".

### L-05: Most operations exceed the limits of the public mempool

**Test:** `test_L05_*`. [ERC-7562](https://eips.ethereum.org/EIPS/eip-7562) sets 8,192 bytes per operation and 500,000 gas
for validation.

| Algorithm | Bytes | Validation gas | Within both limits |
|---|---|---|---|
| ML-DSA-44 | 24,544 | 1,242,774 | No |
| ML-DSA-65 | 42,336 | 1,653,312 | No |
| SLH-DSA-SHA2-128s | 8,800 | 682,652 | No |
| **Falcon-512** | **3,008** | **415,517** | **Yes** |

A bundler that follows the standard may refuse the first three. Pimlico accepts them today without promising to. This is
not a lock-out: any account without code can call `handleOps` itself.

**Fix:** document how to send an operation without a bundler. Storing the key on-chain would make ML-DSA operations much
smaller, at a high one-time cost ([decision 3](DECISIONS.md#3-the-ml-dsa-key-travels-in-calldata)).

### L-06: The tests of version 2 miss half of the deliberate bugs

`pnpm test:mutation` covers version 1 only, and catches 17 of 17. The same method on version 2 catches **15 of 29**.

Seven of the 14 misses are harmless, because a second check refuses the same input. **The other seven are real gaps:**

| Bug that no test notices | Why it matters |
|---|---|
| `changeHash` without the vault's address | A new key's signature could be used for another vault. `test_changeHash_isBoundToTheVaultAndTheChange` looks like it covers this, but its two vaults have different keys, so their hashes differ anyway |
| `changeHash` without the current key, or without the new algorithm | The same kind of binding |
| Validation returns early when ECDSA is wrong | Gas estimates with a sample signature become too low |
| The address ignores the raw key | Two raw keys can share one vault address |
| `VaultCreated` is emitted again for an existing vault | False history |
| The adapter accepts a core without code | A wrong deployment goes unnoticed |

Version 2 also has no fuzz or invariant tests, and the threat model doesn't cover it.

**Fix:** add tests for these seven, then add version 2 to `mutation.mjs`.

## Informational

What is missing compared with common practice for smart accounts, and smaller points.

| ID | Point | What others do |
|---|---|---|
| I-01 | **No [ERC-1271](https://eips.ethereum.org/EIPS/eip-1271).** The vault can't sign for apps, such as Permit2, Safe or a login | OpenZeppelin's account guide calls ERC-1271 regular for accounts. Add it with ERC-7739, so that a signature can't be replayed on another account |
| I-02 | **`safeTransferFrom` of an NFT to a vault fails,** and so does any ERC-1155 transfer | Inherit `ERC721Holder` and `ERC1155Holder`, as [OpenZeppelin recommends](https://docs.openzeppelin.com/contracts/5.x/accounts) |
| I-03 | **No ERC-165 and no version number on-chain.** Version 2 also dropped `securityProfile()`, so a tool can't tell the versions apart directly | `supportsInterface`, and a version through EIP-712 (ERC-5267) |
| I-04 | **Each vault is a full copy of the code.** Creating the live version 2 vault used 6,435,908 gas | Minimal clones. OpenZeppelin calls this the best practice for account factories |
| I-05 | **An own account and a fixed EntryPoint.** Every line is yours to have audited, there are no spending limits or session keys, and a flaw in EntryPoint v0.9 means moving every vault | OpenZeppelin's audited `Account` with `MultiSignerERC7913` can express "2 of 2, ECDSA and post-quantum". Its key would be stored on-chain, which costs much more for ML-DSA |
| I-06 | **`HybridSignatureVerified` can appear for an operation that never ran.** An operation can call `validateUserOp` as its own action. It needs both keys, and the proof page also requires the EntryPoint's event, so it is not fooled. The comment "once per operation, during validation" is wrong. Test: `test_I06_*` | Refuse that selector, or correct the comment |
| I-07 | **The version 2 factory can't tell its verifiers apart.** In the wrong order, they deploy without an error. The live order is right. Test: `test_I07_*` | Check one known signature per verifier when deploying |
| I-08 | **Documents and scripts to correct.** (a) `DECISIONS.md` says that no audit of EntryPoint v0.9 was found. Cantina reviewed it in November 2025: 2 low findings, both fixed. (b) `THREAT_MODEL.md` says that keys can't be rotated, which is only true for version 1. (c) `check-sol-2026-10.sh` removes comments with a greedy pattern that also deletes code between two comments on one line. That can hide a difference. A corrected comparison confirmed the script's results | |
| I-09 | **OpenZeppelin 5.1.0 is old.** The stable release is 5.7.0. No advisory was found for `ECDSA` or `Create2`, the only parts in use, so this is not a risk today | Use the current stable release in version 3. It also has the account contracts from I-01, I-02 and I-05 |

On I-08 (c): in the Falcon verifier, the optimizer step also removes one write inside a loop. That is safe. The value stays
in a variable, and the same loop pass overwrites the memory before anything reads it.

## What to do first

1. **Done:** on-chain key derivation (M-01), `changeOwner` (M-02), a rule against old signatures (L-01) and EIP-712 (L-04)
   are in [version 3](VERSION_3.md). The sentence in the web app (L-01) and the compiler check (I-08) are corrected.
2. **Without a new version:** correct the comments of version 2 (M-01, I-06), and add the seven missing tests (L-06).
3. **With another deployment:** a deadline (L-02), and ERC-1271 with the token receivers (I-01, I-02).
4. **Before any real funds:** recovery (H-01), fewer verifiers (M-03), and independent audits of the contracts and the
   verifiers.

## What this review can't tell you

- Whether the verifiers' arithmetic is right in every case. Tests can show an error, not its absence.
- Whether the live contracts still have the recorded code. `pnpm test:fork` checks this for version 1.
- Anything about the Snaps, the web app, or side channels. A changed web app is the most likely way to M-01.
