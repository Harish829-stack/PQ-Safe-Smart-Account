# @pq-vault/signing

Builds, hashes, signs, checks and submits operations for a PQVault. Every operation carries two signatures: ECDSA from
MetaMask and ML-DSA-65 from the QuantumShield Snap. The library has no user interface and never sees your secret keys.

**Testnet only.** The on-chain ML-DSA verifier is unaudited, so the library refuses every chain except Sepolia.

## Use

```ts
import {
  approveWithMetaMask, approveWithSnap, createSnapKey, createVaultTransaction, isCurrent, openVault, prepareOperation,
  snapHashPrefix, submitOperation, waitForOperation,
} from '@pq-vault/signing'

// `client` is a viem public client for Sepolia, `bundler` a viem bundler client, `provider` is MetaMask.
const { publicKey } = await createSnapKey(provider, 'my vault') // or listSnapKeys(provider)
const keys = { owner, publicKey }
createVaultTransaction(deployment, keys) // send this with MetaMask, once
const vault = await openVault(client, deployment, keys) // block deposits until this passes

const prepared = await prepareOperation({ client, bundler, vault, calls: [{ to, value }] })
// Show the operation, prepared.maxFee and snapHashPrefix(prepared.hash) to the user here.
if (!(await isCurrent({ client, bundler, prepared }))) throw new Error('prepare it again')
const ecdsa = await approveWithMetaMask({ client, provider, vault, prepared }) // approval 1 of 2
const signed = await approveWithSnap({ provider, vault, prepared, ecdsa }) // approval 2 of 2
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

## Proving a payment

An event proves nothing by itself, because any contract can emit it. So the proof reads the transaction and compares it
with other sources. It needs no wallet.

```sh
pnpm verify:tx <transaction hash>            # the eight checks, then an attempt to forge the ML-DSA signature
pnpm verify:tx <transaction hash> --tamper   # changes one byte first, to show that the checks notice it
```

Without this repository, [`scripts/try-to-forge.mjs`](../../scripts/try-to-forge.mjs) makes the forgery attempt alone. It is
one file, needs only Node.js, and uses none of our code:

```sh
node try-to-forge.mjs <transaction hash> --byte 1234
```

For `verify:tx`, exit code 0 means proven, 1 not proven, and 2 that the transaction could not be read. The proof page of the
[web app](../../apps/web) runs the same code in the browser:

```ts
const transaction = await readTransaction(client, transactionHash)
for (const operation of transaction.operations) {
  const { checks, isProven } = await proveOperation(client, contracts, transaction, operation)
  const { isAsExpected } = await tryToForge(client, contracts, operation) // only reads
}
```

| # | What has to be true |
|---|---|
| 1 | The EntryPoint ran this operation, and it succeeded |
| 2 | The transaction carries both signatures that the vault reported |
| 3 | The signed hash belongs to exactly this operation |
| 4 | The ML-DSA key is the one that the vault was created with |
| 5 | The ML-DSA-65 signature is valid in `@noble/post-quantum`, which shares no code with the contracts |
| 6 | The on-chain verifier accepts it as well |
| 7 | The ECDSA signature is by the vault's owner |
| 8 | The known factory created the vault, and the verifier's code is the recorded one |

- A check that could not run, for example because the node did not answer, is `not-run`. Then the payment is not proven.
- The proof trusts [`deployments/sepolia.json`](../../deployments/sepolia.json) and the node that answers. Set
  `SEPOLIA_RPC_URL` to use your own. It has to keep events since the vault's creation. The public node drops them after
  about a week.

## Gas

- The estimate uses a real ML-DSA-65 signature by a throwaway key, and the vault's real key.
- `verificationGasLimit` is never below 1,700,000. Twelve vaults with random keys needed 1.13 to 1.14 million.
- `callGasLimit` is the higher of the bundler's and the node's estimate, plus 20%. Alto 0.0.21 leaves out the cost of
  creating the recipient's account.
- `maxFeePerGas` is 20% above the bundler's price, so that the base fee can rise while the user signs. It is a limit: the
  vault still pays the real price.
- `preVerificationGas` gets no margin, because the vault pays all of it.

## Tests

| Command, from the repository root | What it runs |
|---|---|
| `pnpm test:signing` | Unit tests. The wallet, node and bundler are mocks, and the Snap's code is the published bundle |
| `pnpm test:bundler` | The whole flow on a local fork of Sepolia, with the live contracts and Pimlico's open-source bundler. Also the proof, against contracts that only pretend to check signatures, and [`scripts/bundler.sh`](../../docs/BUNDLER.md) |
| `pnpm test:contracts` | Includes `PQVault.vectors.t.sol`, which reads the same vectors as this library |
| `pnpm vectors` | Writes `test-vectors/operations.json` again |

`test-vectors/sepolia-payment.json` is a real payment on Sepolia. The unit tests of the proof replay it.
