# Version 2: choose the post-quantum algorithm, and change it later

Every operation still needs two signatures: ECDSA, and one post-quantum algorithm that the owner picks. Version 1 stays
as it is, and its vaults can't be upgraded. [Version 3](VERSION_3.md) also replaces the ECDSA owner, and shows readable
messages instead of a hash. **Testnet only: the verifiers and these contracts are unaudited.**

**State:** live on Sepolia since 29 December 2026, with the addresses in
[`deployments/sepolia-v2.json`](../deployments/sepolia-v2.json). The signing library, the proof page and the web app's
page `/v2` support it. New vaults belong on the **Vault** page, which has version 3. A first real vault has paid with
all four algorithms and changed its algorithm three times. The transactions and their costs are in
[the evidence](EVIDENCE.md#version-2-one-vault-all-four-algorithms). The automated tests use Pimlico's open-source
bundler on a local chain, and a mock wallet.

## Use it

You need MetaMask Flask, because our Snap, [PQ Signer](../snap/README.md), can't go into regular MetaMask. Turn regular
MetaMask off in that browser profile. Open <https://pq-safe-smart-account-web.netlify.app/v2>, or run the web app
yourself:

```sh
pnpm install && pnpm app
```

and open <http://127.0.0.1:3000/v2>. Connect, install PQ Signer, choose an algorithm and create the vault. For any other
address, see [the Snap's README](../snap/README.md#use-it-from-a-website).

## The algorithms

| Algorithm | Standard | Gas per payment | Verifier |
|---|---|---|---|
| ML-DSA-44 | FIPS 204 | 1,592,216 | ZKNox, the commit of version 1 |
| ML-DSA-65 | FIPS 204 | 2,730,904 | Version 1's, reused |
| SLH-DSA-SHA2-128s | FIPS 205 | about 750,000 | Parallax Protocol |
| Falcon-512 | Round 3. The final standard is not published | about 460,000 | ZKNox, packaged by solidity-pqc, behind `Falcon512Adapter` |

Measured with `handleOps` on a local chain with Sepolia's rules (Amsterdam). The first payment of a vault can cost about
200,000 more.

## Changing the algorithm

On the page `/v2`, **Change the algorithm** asks for four approvals: the new key, the new key's signature, ECDSA, and the
current post-quantum key. A change used 1.2 to 5.5 million gas in the tests, and the vault was charged up to 6.1 million.
On Sepolia, the first three used 1.1 to 3.0 million.

`changeAlgorithm` is an operation like any other, with these rules:

1. **Both current keys approve it.** A stolen ECDSA key can't replace the post-quantum one.
2. **The new key signs `changeHash` too.** This proves that it works, so a mistake can't lock the vault.
3. **Only the factory's four verifiers can be used.** That list is fixed, and nobody can add to it.
4. **It isn't a recovery.** Losing either current key still locks the vault for good.

The address and the funds stay. A client must derive the verifier's form of a new key from the raw key itself, as at
creation. The contracts can't check that.

## Deploy

```sh
bash scripts/setup.sh                       # the two new pinned sources
scripts/deploy-v2.sh <keystore-account>     # shows the cost, and asks before it sends anything
scripts/verify-source-v2.sh                 # optional: the source on Etherscan
```

If a transaction fails, run the deployment again. It skips what exists. The result is in `deployments/sepolia-v2.json`.

## Notes

- **The bundler doesn't estimate a change itself.** Alto runs an operation many times in one call to estimate it, and for
  a change to a large key that goes over the gas limit of a transaction. So the library asks for the estimate of an empty
  payment, and adds the call's gas from the node and 64 gas for each byte of extra data.
- **A vault is found by its first key.** That key decided the address, so PQ Signer has to list it as well as the current
  one. After removing the Snap, create the keys again in the same order. The Snap from `localhost` has other keys than the
  one from npm, so it can't open the same vaults.
- **Falcon goes through our adapter, not solidity-pqc's `Falcon512Verifier`.** That one reads its own storage, which
  ERC-7562 forbids during validation. The adapter only rearranges bytes. A 666-byte signature is decoded to 1,064 bytes
  before it is sent.
- **SLH-DSA comes from Parallax Protocol** because its tests include NIST's ACVP vectors.
- **Adding the files doesn't change version 1's bytecode.** This was compared before and after.
