# Evidence

Real operations on Sepolia, with links and measured gas. Anyone can check them without this app:

```sh
pnpm verify:tx <transaction hash>            # exit code 0: proven
pnpm verify:tx <transaction hash> --tamper   # one byte changed first. Exit code 1: not proven
```

Every operation of versions 1, 2 and 3 below passes 8 of 8 checks. Those until 29 December 2026 were also checked with one
changed byte. They then pass 5 of 8, so they are not proven. The four of 30 December were checked on the live site's
proof page, which runs the same checks in the browser.

## Version 1: payments

Made with a real MetaMask wallet and the real QuantumShield Snap, through Pimlico's hosted bundler.

| # | Transaction | Paid | Gas used | Gas charged to the vault | Fee paid by the vault |
|---|---|---|---|---|---|
| 1 | [`0xddf54224…9463cb`](https://sepolia.etherscan.io/tx/0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb), block 12429101 | 0.0001 ETH | 2,730,904 | 4,239,142 | 0.000491 ETH |
| 2 | [`0x5ed937f5…8cde0f`](https://sepolia.etherscan.io/tx/0x5ed937f5996797f158ad10f608569e91121cf8fa37387a4514d21791aa8cde0f), block 12436230 | 0.008 ETH | 2,730,904 | 4,239,218 | 0.000245 ETH |

"Gas charged" is higher than "gas used" because the bundler adds a margin. Pimlico paid 0.00081 ETH for payment 1, more
than the vault gave back. The full output of the checks is in [`evidence/phase4-proof.md`](evidence/phase4-proof.md) for
payment 1, and in [`evidence/2026-12-29-proofs.md`](evidence/2026-12-29-proofs.md) for all other operations.

**The vaults:** payment 1 came from
[`0x1FC7279694F1d11D82fe5c33837bC090d29d3520`](https://sepolia.etherscan.io/address/0x1FC7279694F1d11D82fe5c33837bC090d29d3520),
[created](https://sepolia.etherscan.io/tx/0x2f2877c03a1b442fce6d9bd5d3499d203a4ad90dd0542f151b34824817ba673a) for
4,628,341 gas and [funded](https://sepolia.etherscan.io/tx/0x18aba191e6dee2230a612312c6f75463bed76a6a0cf1cd4820d770d666cef6d7)
from MetaMask. Payment 2 came from
[`0xfD0779D40dc6082cf57eD1AA54d9038485e84438`](https://sepolia.etherscan.io/address/0xfD0779D40dc6082cf57eD1AA54d9038485e84438),
[created](https://sepolia.etherscan.io/tx/0x3e645644a1386fb0a184d2c163d43a85bb21405e0acefab74e7157d39aecccc7) for
4,447,248 gas.

## Version 2: one vault, all four algorithms

Made on 29 December 2026 on the web app's V2 page, with our [PQ Signer](../snap/README.md) Snap. The vault
[`0x80C8aE18e715fcf8531344b505646708FAb4C285`](https://sepolia.etherscan.io/address/0x80C8aE18e715fcf8531344b505646708FAb4C285)
was [created](https://sepolia.etherscan.io/tx/0xa0c13a25813cdd281cb27c435cf38a885fd8dbf1e2e9a6857881002934916a00) with
ML-DSA-44, for 6,435,908 gas. It changed its algorithm three times, kept its address, and has now paid with all four.

| # | Transaction | Signed with ECDSA and | What it did | Gas used | Gas charged to the vault | Fee paid by the vault |
|---|---|---|---|---|---|---|
| 1 | [`0x55fd0e74…2ed5ca`](https://sepolia.etherscan.io/tx/0x55fd0e749addf22533955dddb56ef41fa5d780aab4978482998d0c10312ed5ca), block 12436312 | ML-DSA-44 | Paid 0.009 ETH | 1,592,216 | 2,811,759 | 0.000244 ETH |
| 2 | [`0x49c1cf24…832fba`](https://sepolia.etherscan.io/tx/0x49c1cf24f1826fbba0f1c77e01bdaadb689c861cd2dfccf6347cccd96a832fba), block 12436334 | ML-DSA-44 | **Changed to SLH-DSA-SHA2-128s** | 2,106,264 | 3,810,430 | 0.000132 ETH |
| 3 | [`0x674766d2…05b976`](https://sepolia.etherscan.io/tx/0x674766d269f44ee53a18a121bd2f4a7ef664a4aeb39ef334a4213eb30e05b976), block 12436343 | SLH-DSA-SHA2-128s | Paid 0.001 ETH | 764,479 | 1,232,545 | 0.000143 ETH |
| 4 | [`0x5b35fcac…74f2cb`](https://sepolia.etherscan.io/tx/0x5b35fcac7f78e5ef84cb36d299cc42a2b6055a81f39ef223cf76c93b0874f2cb), block 12436451 | SLH-DSA-SHA2-128s | **Changed to Falcon-512** | 1,146,494 | 1,784,863 | 0.000104 ETH |
| 5 | [`0x57550aed…5aef9a`](https://sepolia.etherscan.io/tx/0x57550aedcd3817018c5ef9c407bd75d4a30eb0328e6108f8a6346d30dd5aef9a), block 12436458 | Falcon-512 | Paid 0.001 ETH | 483,858 | 639,468 | 0.000056 ETH |
| 6 | [`0xd7b20efc…3be8d8`](https://sepolia.etherscan.io/tx/0xd7b20efcc02dd96f6e9b06e81430bcc18256ba387a7b84a9bb3b12acd93be8d8), block 12436469 | Falcon-512 | **Changed to ML-DSA-65** | 2,997,144 | 4,773,541 | 0.000556 ETH |
| 7 | [`0x63c4b548…f8259e`](https://sepolia.etherscan.io/tx/0x63c4b548526ca3bd314afeb6b85a78be1ac78e5bf9b72b5766351ad853f8259e), block 12441090 | ML-DSA-65 | Paid 0.001 ETH | 2,730,904 | 4,131,874 | 0.000001 ETH |

A change costs more than a payment, because it also carries the new key and that key's signature. The fees also differ
because the gas price moved.

A second vault, [`0x4897439563B00A9Efb90b6273862b25cB816B1A5`](https://sepolia.etherscan.io/address/0x4897439563B00A9Efb90b6273862b25cB816B1A5),
started with ML-DSA-65. Its first payment,
[`0xa415abff…f5b41f`](https://sepolia.etherscan.io/tx/0xa415abff820d2a8f3f7680d53cfcfcaf0dd00f08079ad406f2f7ef8e52f5b41f) in block 12441217, sent
0.029 ETH for 2,730,904 gas. Pimlico first refused to estimate it, and the library now asks in a
[lighter way](ARCHITECTURE.md#a-payment).

## Version 3: readable messages

Made on 30 December 2026 with a real MetaMask Flask, PQ Signer 0.4.0 from npm and Pimlico's hosted bundler. The vault
[`0xfb6f3Ef0c60746A38D28a7E4537f3e46E12F9272`](https://sepolia.etherscan.io/address/0xfb6f3Ef0c60746A38D28a7E4537f3e46E12F9272) was
[created](https://sepolia.etherscan.io/tx/0x3a28ebf86c3126c3b9ce291b5bab75875a9abd66dcef5de060744b1af66bb90d) with ML-DSA-44, for 5,259,947 gas.

| # | Transaction | Signed with ECDSA and | What it did | Gas used | Gas charged to the vault | Fee paid by the vault |
|---|---|---|---|---|---|---|
| 1 | [`0xe8143581…eb509d`](https://sepolia.etherscan.io/tx/0xe81435819c24e9eec32cfe513a6944c7bcfcc874d05dd6781bacf1a426eb509d), block 12441226 | ML-DSA-44 | Paid 0.001 ETH | 1,592,216 | 2,828,837 | 0.000066 ETH |
| 2 | [`0x2ceb8783…4463b7`](https://sepolia.etherscan.io/tx/0x2ceb8783b940a8d048aa55e0a80460fef67843c5cd8980ad816d7f47584463b7), block 12441329 | ML-DSA-44 | Paid 0.001 ETH | 1,592,216 | 2,730,434 | 0.000066 ETH |

For payment 1, the proof page also changed one byte of the ML-DSA-44 signature. The live verifier and the live vault both
refused it. No change of a key has been made with version 3 on Sepolia so far.

## Payments from the prototype

The same wallet, Snap, verifier and EntryPoint, but a vault from an earlier factory that was replaced. Both signatures
were checked on-chain. `verify:tx` still answers **not proven**, as it should: it doesn't vouch for vaults from a factory
that it doesn't know.

| Transaction | Paid | Gas used | Gas charged to the vault | Fee paid by the vault |
|---|---|---|---|---|
| [`0x7e79e4dc…887c9e65`](https://sepolia.etherscan.io/tx/0x7e79e4dc49870b88cf0e0b714d0d640da542d81990d87de3478218c2887c9e65), block 12428353 | 0.0001 ETH | 2,730,904 | 4,837,477 | 0.000042 ETH |
| [`0x4e50e09d…711a1b8`](https://sepolia.etherscan.io/tx/0x4e50e09d558810da2f1b60655c1d2d3fc0c2eedb70339ccdc893e5df0711a1b8), block 12428835 | 0.0001 ETH | 2,730,904 | 4,741,102 | 0.000553 ETH |

## Deployment

| Version | Contract | Transaction | Gas used |
|---|---|---|---|
| 1 | Keccak helper | [`0x93961a2f…aa181d`](https://sepolia.etherscan.io/tx/0x93961a2f253f6db835e47be415c9933ef33bf22ff7b58306128f40c636aa181d) | 33,632,238 |
| 1 | ML-DSA-65 verifier | [`0x1adc55b0…7e0703`](https://sepolia.etherscan.io/tx/0x1adc55b0afcf893e99aab6a4970dacf0fc41cac406cc41899426859b1b7e0703) | 36,190,778 |
| 1 | Vault factory | [`0x2ff1260c…2da6be`](https://sepolia.etherscan.io/tx/0x2ff1260c5a855c5708d2b0229f55fe3818970e78145ca95f43710877622da6be) | 6,892,930 |
| 2 | ML-DSA-44 verifier | [`0x150903c2…f70594`](https://sepolia.etherscan.io/tx/0x150903c2c68f36bc446c196c85b4c344458bec9cd35a5f38b27f940c67f70594) | 35,495,481 |
| 2 | SLH-DSA verifier | [`0xbb5cbc2a…ab82bb`](https://sepolia.etherscan.io/tx/0xbb5cbc2a5b4d05f0db3012d57f01d7697d368035fe2b0e03f0179f69a5ab82bb) | 27,999,515 |
| 2 | Falcon Keccak helper | [`0x2bae58dc…493d13`](https://sepolia.etherscan.io/tx/0x2bae58dc93692ad8ce3bf23d281928355e0547caed27183cc5f13075ce493d13) | 37,000,673 |
| 2 | Falcon verifier | [`0x6f04db7f…37b959`](https://sepolia.etherscan.io/tx/0x6f04db7f92c767ba7aac0fa8791099b3ede67b449324c69b4ad7e6bc9137b959) | 27,466,452 |
| 2 | Falcon adapter | [`0x3ac20ce0…26108c`](https://sepolia.etherscan.io/tx/0x3ac20ce0e236b8cb7d6bbfaad3f1f6b861152535e32200debfafa86b2026108c) | 1,592,820 |
| 2 | Vault factory | [`0x69c02639…569a31`](https://sepolia.etherscan.io/tx/0x69c02639e0849fdc017702ca83ce1c2fde577ddef5b6b546001d733783569a31) | 9,272,290 |
| 3 | `PQKeys` | [`0x36cb42ce…4738c2`](https://sepolia.etherscan.io/tx/0x36cb42ceec2c4e4af91e94a8460b704c27b4deac1ccca135b51175613a4738c2) | 13,373,147 |
| 3 | Vault factory, with the vault's code | [`0x8ddf6a46…6c38c4`](https://sepolia.etherscan.io/tx/0x8ddf6a46cc7d11ccff22008337211ccad75f4f17ddab8a961216ad66486c38c4) | 17,787,831 |

- **The live factory of version 1 is this code.** `pnpm test:fork` compares its bytecode, and that of a vault it
  creates, with a fresh build. The bytecode includes a hash of the sources.
- **The source of version 1 is on Etherscan** for the
  [factory](https://sepolia.etherscan.io/address/0x0faFD4406B4b26348ce06E0f066028e96F33EF42#code) and the [verifier](https://sepolia.etherscan.io/address/0xC0172AdfDdE513115804a6a59dA0C133DD90FeC3#code). The helper is
  hand-written bytecode without Solidity source. The verifier checks its code hash.
- **Version 2:** the live code of all six contracts has the hashes in
  [`deployments/sepolia-v2.json`](../deployments/sepolia-v2.json), checked on 29 December 2026.
- **[Version 3](VERSION_3.md):** the code hashes in [`deployments/sepolia-v3.json`](../deployments/sepolia-v3.json) are
  those of a separate build of the same commit.

The raw records of each run are in [`evidence/`](evidence/README.md).
