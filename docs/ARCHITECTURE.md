# Architecture

PQVault is an [ERC-4337](https://eips.ethereum.org/EIPS/eip-4337) smart account. It holds ETH and moves it only when an
operation carries a valid ECDSA signature **and** a valid ML-DSA-65 signature over the same hash.

## The parts

```mermaid
flowchart TB
    subgraph Browser
        APP[Web app and<br/>signing library]
        MM[MetaMask<br/>ECDSA key]
        SNAP[QuantumShield Snap<br/>ML-DSA-65 key]
    end
    SRV[App server<br/>two routes]
    NODE[Sepolia node]
    BUN[Bundler]
    APP --> MM
    APP --> SNAP
    APP --> SRV
    SRV --> NODE
    SRV --> BUN
```

```mermaid
flowchart LR
    BUN[Bundler] --> EP[EntryPoint v0.9]
    EP --> V[PQVault]
    V --> VER[ML-DSA-65 verifier]
    VER --> K[Keccak helper]
    F[PQVaultFactory] -.->|creates| V
```

| Part | What it does | Who wrote it |
|---|---|---|
| [`PQVault`](../contracts/src/PQVault.sol) | Holds the funds and checks both signatures. No storage, admin or upgrade | This project, on ERC-4337's `BaseAccount` |
| [`PQVaultFactory`](../contracts/src/PQVaultFactory.sol) | Creates vaults at addresses that anyone can compute in advance | This project |
| ML-DSA-65 verifier, Keccak helper | Say whether an ML-DSA-65 signature is valid. They store nothing | ZKNox, Fireblocks |
| EntryPoint v0.9 | Validates, charges and executes operations | ERC-4337 team |
| [`packages/signing`](../packages/signing) | Builds, hashes, signs, checks, submits and proves operations | This project |
| [`apps/web`](../apps/web) | Shows all of this. Its two routes hide the API keys and limit requests | This project |
| MetaMask, QuantumShield Snap 0.1.5 | Hold one key each. Neither key leaves its place | MetaMask, QuantumShield |
| Bundler | Puts the operation into a transaction and pays its gas. The vault pays it back | Pimlico, hosted or [your own](BUNDLER.md) |

The server never holds a private key, and nothing trusts it on whether a signature is valid. The vault decides that.

## Creating a vault

```mermaid
sequenceDiagram
    participant A as App
    participant S as Snap
    participant M as MetaMask
    participant F as Factory
    A->>S: Create an ML-DSA-65 key
    S-->>A: Public key, 1,952 bytes
    A->>A: Expand it and hash the result (pqKeyId)
    A->>M: createVault(owner, pqKeyId, public key)
    M->>F: Normal transaction
    F-->>A: VaultCreated, with the public key
    A->>A: Check the owner, key hash and verifier, then allow deposits
```

The last step matters. The factory can't tell whether `pqKeyId` belongs to the public key, and a wrong value would lock
the funds. So the app computes it again from the raw key and offers no deposit until everything matches.

## A payment

```mermaid
sequenceDiagram
    participant A as App
    participant W as MetaMask, then Snap
    participant B as Bundler
    participant E as EntryPoint
    participant V as PQVault
    A->>A: Build the operation, hash it, compare with the EntryPoint
    A->>W: Approve this hash, twice
    W-->>A: ECDSA and ML-DSA-65 signatures
    A->>A: Check both, and simulate with the live contracts
    A->>B: Submit
    B->>E: handleOps
    E->>V: validateUserOp
    V-->>E: Both valid
    E->>V: execute: send the ETH
```

**One hash.** `userOpHash` is the EIP-712 digest of the operation. It covers the chain, the EntryPoint, the vault, the
nonce, the calls and every gas field. MetaMask signs it as typed data, and the Snap signs the same 32 bytes.

**One signature field.** `userOp.signature = abi.encode(ecdsaSignature, mldsaSignature, expandedKey)`, always 41,728
bytes:

| Part | Bytes |
|---|---|
| ECDSA signature | 65 |
| ML-DSA-65 signature | 3,309 |
| Expanded ML-DSA-65 key | 38,112 |
| ABI encoding | 242 |

**What the vault checks**, in this order:

1. The two signatures have exactly the right length, and `keccak256(expandedKey)` equals the vault's `pqKeyId`.
2. ECDSA recovers to the vault's owner.
3. The verifier answers `0x024ad318` for the key, the hash and the ML-DSA-65 signature. Any other answer is a refusal.
4. Only if all of this holds, it emits `HybridSignatureVerified` and returns 0. Otherwise it returns 1, and the
   EntryPoint refuses the operation.

Step 3 also runs when step 2 failed, so that a bundler's gas estimate with a sample signature includes it. The app
doesn't rely on that: it sends the bundler a signature that step 1 refuses, and adds the measured gas of the verifier. A
bundler repeats the validation about ten times for one estimate, and with the verifier's work in each of them, Pimlico's
failed for a new vault with ML-DSA-65.

## Proving a payment

Any contract can emit an event that looks like the vault's, so the event alone proves nothing. The proof page and
`pnpm verify:tx` take the operation out of the transaction's calldata and run
[eight checks](../packages/signing/README.md#proving-a-payment) against independent sources: the EntryPoint's event, the
vault's settings, the live verifier, the factory's event, the recorded code hash, and `@noble/post-quantum`, which shares
no code with the contracts. Then they change one byte of the ML-DSA signature and show that the live vault refuses it.

A check that can't run is never counted as passed.

## Gas

One transfer uses 2,730,904 gas, and the size of the calldata alone sets this number:
`64 × 42,436 bytes + 15,000`. Checking both signatures takes about 1.1 million gas, which is less than that floor. So a
faster verifier would not make a payment cheaper on Sepolia today. A smaller key or signature would.

The vault is charged more than the transaction uses, because the bundler adds its own margin (`preVerificationGas`). The
[evidence](EVIDENCE.md) has both numbers for real payments.

## Nodes

Without configuration, the app and the scripts read Sepolia through a public node. That node keeps events for about a
week, and refuses searches over more than 50,000 blocks. For older payments, set `SEPOLIA_RPC_URL` in `.env` to a node
that keeps all events. The app then still asks the public node when yours fails, unless `SEPOLIA_RPC_FALLBACK_URL` names
another one. Take that one from another provider, because both would fail together otherwise.

## Limits by design

- ETH and plain contract calls. The app sends ETH only. No EIP-1271 signatures, NFT hooks, paymasters or sessions.
- One owner, one ML-DSA key and one verifier per vault, fixed when it is created.
- Sepolia only. The signing library refuses every other chain.
