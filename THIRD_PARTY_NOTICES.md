# Third-party notices

`scripts/setup.sh` downloads these sources at fixed commits. We don't edit them, and they keep their licence headers.

## Code in the deployed contracts

| Project | Version | What we use | Licence |
|---|---|---|---|
| [ZKNoxHQ/ETHDILITHIUM](https://github.com/ZKNoxHQ/ETHDILITHIUM) | `72ab7438351e4157c0037ba7a983f102540c13c0` | The ML-DSA verifiers, the script that expands public keys, and in version 3 its transforms and SHAKE | MIT, © 2025 ZKNoxHQ |
| [ZKNoxHQ/InterfaceVerifier](https://github.com/ZKNoxHQ/InterfaceVerifier) | `e655a5f95d60c22218b28e708297ec20dc02c62e` | The `ISigVerifier` interface | MIT, © 2026 ZKNoxHQ |
| [fireblocks-labs/evm-ml-dsa-verifier](https://github.com/fireblocks-labs/evm-ml-dsa-verifier) | `cca262b`, as recorded by ETHDILITHIUM | The Keccak-f[1600] helper (`f1600_170.hex`) | MIT, © 2026 Fireblocks Ltd. |
| [ParallaxProtocol/slh-dsa-sha2-128s-evm](https://github.com/ParallaxProtocol/slh-dsa-sha2-128s-evm) | `779016237669f373d9aa8976cd2062149b381b73` | Version 2: the SLH-DSA verifier | MIT, © 2026 The Parallax Protocol contributors |
| [Miller-kk/solidity-pqc](https://github.com/Miller-kk/solidity-pqc) | `a3d7b0142f66a25c6ba1b122f2da2416a42e4d77` | Version 2: ZKNox's Falcon-512 verifier (from [ETHFALCON](https://github.com/ZKNoxHQ/ETHFALCON), MIT) and its Keccak helper. Version 3: `PQKeys` follows the steps of `register` in its ML-DSA-44 and Falcon-512 verifiers | MIT, © 2026 solidity-pqc contributors |
| [eth-infinitism/account-abstraction](https://github.com/eth-infinitism/account-abstraction) | v0.9.0, `b36a1ed52ae00da6f8a4c8d50181e2877e4fa410` | `BaseAccount`, its helpers and the interfaces | MIT for these files, see below |
| [OpenZeppelin/openzeppelin-contracts](https://github.com/OpenZeppelin/openzeppelin-contracts) | v5.1.0, `69c8def5f222ff96f2b5beff05dfba996368aa79` | `ECDSA`, `Create2`, and in version 3 `Clones`, `EIP712`, `Strings` and `Math` | MIT, © 2016-2024 Zeppelin Group Ltd |

The account-abstraction repository as a whole is under GPL-3.0. Every file that our contracts import from it carries
an `SPDX-License-Identifier: MIT` header. Its `EntryPoint.sol` is GPL-3.0. Only our tests compile it, and the vault
talks to the official deployment.

## Code in the signing library

`packages/signing` runs in the browser with these packages and with ZKNox's key script from the table above.

| Project | Version | Licence |
|---|---|---|
| [paulmillr/noble-post-quantum](https://github.com/paulmillr/noble-post-quantum) | 0.8.1, and 0.5.4 inside ZKNox's key script | MIT |
| [wevm/viem](https://github.com/wevm/viem) | 2.58.15 | MIT |

## Code in the web app

The PQ Signer page also uses `@noble/post-quantum` 0.8.1 from the table above.

| Project | Version | Licence |
|---|---|---|
| [vercel/next.js](https://github.com/vercel/next.js) | 16.5.3 | MIT |
| [facebook/react](https://github.com/facebook/react) | 19.3.1 | MIT |
| [wevm/wagmi](https://github.com/wevm/wagmi) | 3.7.12 | MIT |
| [TanStack/query](https://github.com/TanStack/query) | 5.109.0 | MIT |
| [colinhacks/zod](https://github.com/colinhacks/zod) | 4.6.7 | MIT |
| [Rethink Sans](https://github.com/hans-thiessen/Rethink-Sans), packaged by [Fontsource](https://github.com/fontsource/font-files) | 6.0.0 | OFL-1.1 |
| [IBM Plex Mono](https://github.com/IBM/plex), packaged by Fontsource | 6.0.1 | OFL-1.1 |

The app and the Snap's test page serve the font files unchanged from their own server. Their licence text is in each
`@fontsource` package.

## Used for tests and development only

| Project | Version | Licence |
|---|---|---|
| [foundry-rs/forge-std](https://github.com/foundry-rs/forge-std) | v1.18.0 | MIT or Apache-2.0 |
| [paulmillr/noble-hashes](https://github.com/paulmillr/noble-hashes) | 2.5.1 | MIT |
| [@quantumshield-js/snap](https://www.npmjs.com/package/@quantumshield-js/snap) | 0.1.5 | MIT |
| [pimlicolabs/alto](https://github.com/pimlicolabs/alto) | 0.0.21 | GPL-3.0-or-later, run as a separate program |
| [microsoft/TypeScript](https://github.com/microsoft/TypeScript) | 7.1.2 | Apache-2.0 |
| [vitest-dev/vitest](https://github.com/vitest-dev/vitest) | 5.1.2 | MIT |
| [microsoft/playwright](https://github.com/microsoft/playwright) | 1.66.1 | Apache-2.0 |
| [dequelabs/axe-core-npm](https://github.com/dequelabs/axe-core-npm) | 4.14.1 | MPL-2.0 |
| [biomejs/biome](https://github.com/biomejs/biome) | 2.6.12 | MIT or Apache-2.0 |

## MIT License

The text below applies to each project marked MIT, with that project's copyright line from the tables above.

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
> documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
> rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
> persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
> Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
> WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
