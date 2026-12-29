# Version 2: choose the post-quantum algorithm, and change it later

Every operation still needs two signatures: ECDSA, and one post-quantum algorithm that the owner picks. Version 1 stays
as it is, and its vaults can't be upgraded. **Testnet only: the verifiers and these contracts are unaudited.**

**State:** the contracts, their tests and the deployment script are ready. The web app, the signing library and the Snap
don't know version 2 yet.

| Algorithm | Standard | Gas per payment | Verifier |
|---|---|---|---|
| ML-DSA-44 | FIPS 204 | 1,592,216 | ZKNox, the commit of version 1 |
| ML-DSA-65 | FIPS 204 | 2,730,904 | Version 1's, reused |
| SLH-DSA-SHA2-128s | FIPS 205 | about 750,000 | Parallax Protocol |
| Falcon-512 | Round 3. The final standard is not published | about 460,000 | ZKNox, packaged by solidity-pqc, behind `Falcon512Adapter` |

Measured with `handleOps` on a local chain with Sepolia's rules (Amsterdam). The first payment of a vault can cost about
200,000 more.

## Changing the algorithm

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

- **Falcon goes through our adapter, not solidity-pqc's `Falcon512Verifier`.** That one reads its own storage, which
  ERC-7562 forbids during validation. The adapter only rearranges bytes. A 666-byte signature is decoded to 1,064 bytes
  before it is sent.
- **SLH-DSA comes from Parallax Protocol** because its tests include NIST's ACVP vectors.
- **Adding the files doesn't change version 1's bytecode.** This was compared before and after.
