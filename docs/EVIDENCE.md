# Evidence

Real operations on Sepolia, with links and measured gas. Anyone can check them without this app:

```sh
pnpm verify:tx <transaction hash>            # exit code 0: proven
pnpm verify:tx <transaction hash> --tamper   # one byte changed first. Exit code 1: not proven
```

## Payments from a vault of the current factory

Made with a real MetaMask wallet and the real QuantumShield Snap, through Pimlico's hosted bundler.

| # | Transaction | Paid | Gas used | Gas charged to the vault | Fee paid by the vault | `verify:tx` |
|---|---|---|---|---|---|---|
| 1 | [`0xddf54224…9463cb`](https://sepolia.etherscan.io/tx/0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb), block 12429101 | 0.0001 ETH | 2,730,904 | 4,239,142 | 0.000491 ETH | 8 of 8 pass. Tampered: 5 of 8 |

The full output of both runs is in [`evidence/phase4-proof.md`](evidence/phase4-proof.md). "Gas charged" is higher than
"gas used" because the bundler adds a margin. Pimlico paid 0.00081 ETH for this transaction, more than the vault gave
back.

**Its vault:** [`0x1FC7279694F1d11D82fe5c33837bC090d29d3520`](https://sepolia.etherscan.io/address/0x1FC7279694F1d11D82fe5c33837bC090d29d3520),
[created](https://sepolia.etherscan.io/tx/0x2f2877c03a1b442fce6d9bd5d3499d203a4ad90dd0542f151b34824817ba673a) for
4,628,341 gas and [funded](https://sepolia.etherscan.io/tx/0x18aba191e6dee2230a612312c6f75463bed76a6a0cf1cd4820d770d666cef6d7)
from MetaMask.

## Payments from the prototype

The same wallet, Snap, verifier and EntryPoint, but a vault from an earlier factory that was replaced. Both signatures
were checked on-chain. `verify:tx` still answers **not proven**, as it should: it doesn't vouch for vaults from a factory
that it doesn't know.

| Transaction | Paid | Gas used | Gas charged to the vault | Fee paid by the vault |
|---|---|---|---|---|
| [`0x7e79e4dc…887c9e65`](https://sepolia.etherscan.io/tx/0x7e79e4dc49870b88cf0e0b714d0d640da542d81990d87de3478218c2887c9e65), block 12428353 | 0.0001 ETH | 2,730,904 | 4,837,477 | 0.000042 ETH |
| [`0x4e50e09d…711a1b8`](https://sepolia.etherscan.io/tx/0x4e50e09d558810da2f1b60655c1d2d3fc0c2eedb70339ccdc893e5df0711a1b8), block 12428835 | 0.0001 ETH | 2,730,904 | 4,741,102 | 0.000553 ETH |

## Deployment

| Contract | Transaction | Gas used |
|---|---|---|
| Keccak helper | [`0x93961a2f…aa181d`](https://sepolia.etherscan.io/tx/0x93961a2f253f6db835e47be415c9933ef33bf22ff7b58306128f40c636aa181d) | 33,632,238 |
| ML-DSA-65 verifier | [`0x1adc55b0…7e0703`](https://sepolia.etherscan.io/tx/0x1adc55b0afcf893e99aab6a4970dacf0fc41cac406cc41899426859b1b7e0703) | 36,190,778 |
| Vault factory | [`0x2ff1260c…2da6be`](https://sepolia.etherscan.io/tx/0x2ff1260c5a855c5708d2b0229f55fe3818970e78145ca95f43710877622da6be) | 6,892,930 |

- **The live factory is this code.** `pnpm test:fork` compares its bytecode, and that of a vault it creates, with a fresh
  build. The bytecode includes a hash of the sources.
- **The source is on Etherscan** for the [factory](https://sepolia.etherscan.io/address/0x0faFD4406B4b26348ce06E0f066028e96F33EF42#code)
  and the [verifier](https://sepolia.etherscan.io/address/0xC0172AdfDdE513115804a6a59dA0C133DD90FeC3#code). The helper is
  hand-written bytecode without Solidity source. The verifier checks its code hash.

The raw records of each run are in [`evidence/`](evidence/README.md).
