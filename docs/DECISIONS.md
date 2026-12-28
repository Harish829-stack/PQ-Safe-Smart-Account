# Decisions

Each entry says what was chosen, what else was possible, and what the choice costs. Checked on 28 December 2026.

| # | Decision | Main reason |
|---|---|---|
| 1 | [EntryPoint v0.9](#1-entrypoint-v09) | Latest release, with a fix for griefing |
| 2 | [Two signatures, both required](#2-both-signatures-are-always-required) | One broken scheme must not be enough |
| 3 | [The ML-DSA key travels in calldata](#3-the-ml-dsa-key-travels-in-calldata) | Storing it costs far more to start |
| 4 | [ZKNox's verifier at a fixed commit, with its own compiler](#4-zknoxs-verifier-at-a-fixed-commit) | The version that its authors prepared for audit |
| 5 | [No key rotation, admin or upgrade](#5-no-key-rotation-admin-or-upgrade) | Every such function is a way around the two keys |
| 6 | [Our own small vault](#6-our-own-small-vault) | No existing account fits ML-DSA-65 on v0.9 |
| 7 | [The QuantumShield Snap holds the ML-DSA key](#7-the-quantumshield-snap-holds-the-ml-dsa-key) | Works in standard MetaMask |
| 8 | [Hosted bundler, with a tested fallback](#8-a-hosted-bundler-with-a-tested-fallback) | Easy to try, without depending on one company |
| 9 | [No database, and proofs from chain data only](#9-no-database-and-proofs-from-chain-data-only) | The server shouldn't have to be trusted |
| 10 | [Compiler settings](#10-compiler-settings) | Small code is cheap code |
| 11 | [Hosted on Netlify](#11-hosted-on-netlify) | Runs the server routes, and a push updates the site |

## 1. EntryPoint v0.9

**Chosen:** the official v0.9 deployment, `0x433709009B8330FDa32311DF1C2AFA402eD8D009`.

**Alternatives:** v0.7 has the widest support. v0.8 already signs operations as EIP-712 typed data, like v0.9.

**Why:** in earlier versions, somebody could run a signed operation from inside another contract, so that it failed while
the account still paid. [v0.9 prevents this](https://www.projecteleven.com/blog/erc-4337-entrypoint-v09-fixing-a-griefing-vector-in-account-abstraction)
by accepting `handleOps` only from an account without code, in a transaction of its own.

**Cost:** fewer bundlers and tools support it. A MetaMask account that was upgraded through EIP-7702 has code, so it
can't act as a bundler. We found no published audit of v0.9.

## 2. Both signatures are always required

**Chosen:** `ECDSA AND ML-DSA-65`, over the same hash, for every operation.

**Alternatives:** ML-DSA alone would be simpler, and cheaper by little. "Either signature" would survive a lost key.

**Why:** ML-DSA and its on-chain verifier are young, and ECDSA is what quantum computers threaten. Requiring both means
that an attacker needs to break both. With "either", breaking one would be enough.

**Cost:** losing either key locks the vault, and every payment needs two approvals.

## 3. The ML-DSA key travels in calldata

**Chosen:** each operation carries the expanded key of 38,112 bytes. The vault stores only its hash and compares it.

**Alternatives:** store the key on-chain once, as earlier ZKNox versions and Kohaku's account do. Or send the raw key of
1,952 bytes and expand it on-chain, for which this verifier has no function.

**Why:** ZKNox measured about 59 million gas to store one ML-DSA-65 key under Sepolia's current rules, in four
transactions. It also dropped storage from this version. A vault that only commits to a hash is simple and stateless.

**Cost:** each payment uses about 2.7 million gas, set by the size of the calldata. A stored key becomes cheaper after
some tens of payments. We estimate 50 to 65, which is not measured. **For a wallet in daily use, storing the key would
be the better choice.** The comparison of the hash is security-critical, because the verifier accepts forgeries for some
dishonest keys.

## 4. ZKNox's verifier at a fixed commit

**Chosen:** [`ZKNoxHQ/ETHDILITHIUM`](https://github.com/ZKNoxHQ/ETHDILITHIUM), branch `for-audit`, commit
`72ab7438351e4157c0037ba7a983f102540c13c0`, compiled with solc 0.8.30, its authors' settings and no edits. Our contracts
are a separate build with solc 0.8.39.

**Alternatives:** the default branch, which is an older design. Our own verifier was never an option: we don't write
cryptography.

**Why:** `for-audit` is where the authors fixed their audit preparation findings. A commit can't change later, and a
branch can. The authors checked exactly this compiler version against known optimizer bugs, so we keep it.

**Cost:** it is still unaudited, and it needs a separate helper contract for Keccak. Updating means deploying a new
verifier and factory.

## 5. No key rotation, admin or upgrade

**Chosen:** a vault's owner, key hash, verifier and EntryPoint are fixed for good. To change keys, create a new vault
and send the funds.

**Alternatives:** rotation approved by both keys, social recovery, or a proxy that can be upgraded.

**Why:** each one adds a path that has to be as safe as the two signatures. Without storage or special functions, there
is much less to get wrong.

**Cost:** no recovery from a lost key, and no fix in place for a bug.

## 6. Our own small vault

**Chosen:** `PQVault`, about 60 lines of logic on ERC-4337's `BaseAccount`, OpenZeppelin's `ECDSA` and `Create2`.

**Alternatives:** [Kohaku's post-quantum account](https://github.com/ethereum/kohaku), or a module for a modular account
such as Safe or Kernel.

**Why:** when we checked, Kohaku's published ML-DSA account used ML-DSA-44 with EntryPoint v0.7 and a stored key, and
its packages were marked as unaudited. A module inherits the owner functions and modules of its account, which can
bypass the second signature.

**Cost:** two contracts that nobody else has reviewed.

## 7. The QuantumShield Snap holds the ML-DSA key

**Chosen:** [`@quantumshield-js/snap`](https://www.npmjs.com/package/@quantumshield-js/snap), version 0.1.5 exactly.

**Alternatives:** keep the key in the web page, which exposes it to every script there. Write our own Snap, which
standard MetaMask doesn't install.

**Why:** standard MetaMask installs it, and it signs with ML-DSA-65 through `@noble/post-quantum`. The key stays outside
the website.

**Cost:** it signs any hash, shows only part of it, and can export or delete keys behind one dialog. See threats 3 to 5
in the [threat model](THREAT_MODEL.md).

## 8. A hosted bundler, with a tested fallback

**Chosen:** Pimlico's public Sepolia endpoint by default, your own Pimlico key if you have one, or any other bundler
through `BUNDLER_URL`.

**Alternatives:** only our own bundler, which every visitor would have to run and fund.

**Why:** the operations are larger than ERC-7562 allows (about 42 KB, limit 8 KB). Pimlico has accepted them so far, but
doesn't promise to. So [running Alto yourself](BUNDLER.md) is scripted and tested.

**Cost:** on Sepolia, Pimlico has paid more for our transactions than the vault gave back, so it may start to refuse
them.

## 9. No database, and proofs from chain data only

**Chosen:** the app finds vaults by their predicted address and payments by their events. The proof runs in the reader's
browser or terminal.

**Alternatives:** an indexer and a server that says "verified".

**Why:** a reader shouldn't have to trust our server. It has no private key and no say in whether a signature is valid.

**Cost:** old payments need a node that keeps old events, and the app shows no history from before its node's first
event.

## 10. Compiler settings

**Chosen:** solc 0.8.39, `via_ir`, 200 optimizer runs, `osaka`. Exact versions for everything else, stable releases
only, listed in the [third-party notices](../THIRD_PARTY_NOTICES.md).

**Why:** creating code is expensive on Sepolia (EIP-8037), and execution is cheap next to the calldata. 1,000,000 runs
would add about 900 bytes to every vault.

**Cost:** solc 0.8.39 has known bugs. We [checked](SECURITY_CHECKLIST.md#known-compiler-bugs) that they don't affect
these contracts.

## 11. Hosted on Netlify

**Chosen:** Netlify builds the app from this repository and runs its server routes. See [hosting](HOSTING.md).

**Alternatives:** Vercel, which also runs Next.js, or our own server. A static host can't hide the keys or give every
page its own nonce.

**Why:** a push updates the site, all build settings are in this repository, and nobody has to maintain a server.

**Cost:** visitors trust Netlify and us to serve the code that is in this repository. The
[threat model](THREAT_MODEL.md) says what a changed app could do. Anyone who doesn't want that trust can run the app
locally.

## What would change these decisions

- **Native signature checks in Ethereum.** [EIP-8141](https://eips.ethereum.org/EIPS/eip-8141) would verify the
  hash-based leanSPHINCS for 23,500 gas, with keys of 40 bytes and signatures of 6,772 bytes. It is a draft, listed for
  the [Hegotá upgrade](https://ethereum.org/roadmap/hegota/) in 2027 without a confirmed date. A built-in ML-DSA check
  was [declined for that upgrade](https://pq.ethereum.org/blog/pq-precompiles-eip-8051-8052/). The vault reaches its
  verifier through the `ISigVerifier` interface, so a future vault can use another scheme.
- **An audit** of the verifier or the EntryPoint, or a finding in one of them.