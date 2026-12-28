# @pq-vault/signing

Builds, hashes, signs, checks and submits operations for a PQVault. Every operation carries two signatures: ECDSA from
MetaMask and ML-DSA-65 from the QuantumShield Snap. The library has no user interface and never sees your secret keys.

**Testnet only.** The on-chain ML-DSA verifier is unaudited, so the library refuses every chain except Sepolia.

## Use

```ts
import {
  createSnapKey, createVaultTransaction, openVault, prepareOperation, signOperation, snapHashPrefix, submitOperation,
  waitForOperation,
} from '@pq-vault/signing'

// `client` is a viem public client for Sepolia, `bundler` a viem bundler client, `provider` is MetaMask.
const { publicKey } = await createSnapKey(provider, 'my vault') // or listSnapKeys(provider)
const keys = { owner, publicKey }
createVaultTransaction(deployment, keys) // send this with MetaMask, once
const vault = await openVault(client, deployment, keys) // block deposits until this passes

const prepared = await prepareOperation({ client, bundler, vault, calls: [{ to, value }] })
// Show the operation, prepared.maxFee and snapHashPrefix(prepared.hash) to the user here.
const signed = await signOperation({ client, provider, vault, prepared, onStep })
const hash = await submitOperation({ client, bundler, vault, signed })
const result = await waitForOperation({ client, bundler, vault, hash })
```

## What it checks

| When | Check |
|---|---|
| Opening a vault | Expands the raw key itself, and compares the owner, `pqKeyId`, the verifier and the EntryPoint |
| Preparing | The call works, the vault can pay the maximum fee, and the local hash equals `EntryPoint.getUserOpHash` |
| Signing | Network, account and Snap version. The ECDSA signature is the owner's before the Snap is asked, and the ML-DSA signature is valid in `@noble/post-quantum` |
| Submitting | The operation is still the signed one, both signatures again, then a simulation against the live contracts |
| Waiting | The result comes from the transaction's own logs, not from the bundler |

Every refusal is a `VaultError` with a `code` from [`src/errors.ts`](src/errors.ts).

## Gas

- The estimate uses a real ML-DSA-65 signature by a throwaway key, and the vault's real key.
- `verificationGasLimit` is never below 1,700,000. Twelve vaults with random keys needed 1.13 to 1.14 million.
- `callGasLimit` is the higher of the bundler's and the node's estimate, plus 20%. Alto 0.0.21 leaves out the cost of
  creating the recipient's account.
- `preVerificationGas` gets no margin, because the vault pays all of it.

## Tests

| Command, from the repository root | What it runs |
|---|---|
| `pnpm test:signing` | Unit tests. The wallet, node and bundler are mocks, and the Snap's code is the published bundle |
| `pnpm test:bundler` | The whole flow on a local fork of Sepolia, with the live contracts and Pimlico's open-source bundler |
| `pnpm test:contracts` | Includes `PQVault.vectors.t.sol`, which reads the same vectors as this library |
| `pnpm vectors` | Writes `test-vectors/operations.json` again |
