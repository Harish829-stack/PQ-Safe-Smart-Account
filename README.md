# PQ-Safe-Smart-Account

[![CI](https://github.com/Harish829-stack/PQ-Safe-Smart-Account/actions/workflows/ci.yml/badge.svg)](https://github.com/Harish829-stack/PQ-Safe-Smart-Account/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A smart vault on Ethereum Sepolia that needs **two signatures for every operation**, and checks both on-chain:

1. **ECDSA secp256k1**, the signature Ethereum uses today, from MetaMask.
2. **ML-DSA-65** (NIST FIPS 204), a post-quantum signature, from the QuantumShield Snap.

Somebody who breaks one of the two still can't move the funds.

> [!WARNING]
> **Testnet only.** The ML-DSA-65 verifier is unaudited, and its authors say not to use it in production. Losing
> **either** key locks the vault forever. Use Sepolia ETH only.

```mermaid
flowchart LR
    U([You]) -->|approve twice| W[MetaMask and<br/>QuantumShield Snap]
    W -->|both signatures| B[Bundler]
    B -->|one transaction| E[EntryPoint v0.9]
    E --> V[PQVault]
    V -->|checks ECDSA itself,<br/>asks about ML-DSA| M[ML-DSA-65 verifier]
```

## Try it

You need [Git](https://git-scm.com), [Node.js](https://nodejs.org) 22.18 or newer, and Chrome with
[MetaMask Flask](https://docs.metamask.com/snaps/get-started/install-flask/), MetaMask's version for developers. Install it
in a new Chrome profile and create a new wallet there. Never enter the recovery phrase of a wallet that holds real money.
On Windows, use WSL. You don't need an API key.

To try the demo without installing the project, open the [live site](https://pq-safe-smart-account-web.netlify.app/#try-it).

The overview, the one-click attack, the PQ Signer page and the proof page work without any wallet. On the PQ Signer page you
can create a real post-quantum key and sign with it, even without MetaMask.

**1. Get Sepolia ETH** for your MetaMask account from a [faucet](https://ethereum.org/developers/docs/networks/#sepolia).
0.05 ETH is enough for a vault and many payments.

**2. Start the app:**

```sh
git clone https://github.com/Harish829-stack/PQ-Safe-Smart-Account.git
cd PQ-Safe-Smart-Account
npm install --global pnpm@10
pnpm run setup
pnpm run app
```

`setup` downloads the pinned sources and packages. `app` builds the app and serves it at <http://localhost:3000>.

**3. Make your first payment.** Open the vault at <http://localhost:3000/vault>. Three clicks on the page lead to it, and
MetaMask asks you to approve each part:

| Click | What happens |
|---|---|
| **Connect MetaMask** | MetaMask Flask connects, switches to Sepolia and adds our Snap, [PQ Signer](snap/README.md) |
| **Create the vault with 0.01 ETH** | PQ Signer makes the post-quantum key. A normal MetaMask transaction creates the vault. Once the page has checked the vault's keys, a second one adds the test ETH |
| **Send 0.001 ETH** | You approve once in MetaMask and once in PQ Signer. Both show the amount and the recipient. The recipient is filled in with your own account, and you can change it |

**With regular MetaMask,** use the [first version](http://localhost:3000/v1) of the vault. It works with the QuantumShield
Snap and ML-DSA-65 only. Its existing vaults stay available there.

**4. Prove it.** Open the payment's proof page from the result, or run this with your transaction hash. It works without
a wallet, and the hash below is a real payment:

```sh
pnpm verify:tx 0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb
```

To ask the vault about a forged signature without this project or its website, run
[`scripts/try-to-forge.mjs`](scripts/try-to-forge.mjs) with the same hash. It needs only Node.js.

Add `--tamper` to `verify:tx` to change one byte first and see the check fail. If some checks did not run because the payment is older
than a few days, set `SEPOLIA_RPC_URL` to [a node that keeps old events](docs/ARCHITECTURE.md#nodes).

### Problems

| Problem | What to do |
|---|---|
| The first step still says **Get MetaMask Flask** | Use Chrome, install Flask, turn regular MetaMask off, and load the page again |
| `pnpm run app` says that port 3000 is taken, or a page has no colors | An older start of the app still runs. Stop it with Ctrl+C, then start again |
| The bundler refuses the payment, or is not answering | Wait a few minutes, or [run your own bundler](docs/BUNDLER.md). The vault and its ETH are not affected |
| Sepolia's node gives no complete answer | Try again. If it stays, copy `.env.example` to `.env` and add your own Sepolia node |

## What this does and does not protect

- **Only the vault's approval is post-quantum.** The bundler's transaction that carries it, and Ethereum's consensus,
  still use classical cryptography.
- **Your ordinary MetaMask account is not protected.** Only ETH inside the vault needs both signatures.
- **The ML-DSA verifier is unaudited** and marked as not for production by its authors. Nobody outside this project has
  reviewed the vault either.
- **Losing either key locks the vault.** There is no recovery. Your MetaMask recovery phrase does not restore the ML-DSA
  key, which lives only in the Snap. The page says so before you create a vault. The app never asks for the Snap's
  exported secret key, and you should never paste it anywhere.
- **Keys of version 1 cannot be rotated.** To change them, create a new vault and send the funds there.
  [Version 2](docs/VERSION_2.md) can change its post-quantum key, and [version 3](docs/VERSION_3.md) both keys.
- **Payments use a lot of gas**, about 2.7 million each. The ML-DSA key and signature travel with every payment, and
  their size sets the price. Ethereum has no scheduled native support for ML-DSA. The verifier is behind an interface, so
  a future vault can use another scheme, such as leanSPHINCS.
- **The Snap signs whatever hash the connected website sends**, and shows only part of it. Compare it with the app
  before you approve. Refuse any request to export or delete the key. See the [threat model](docs/THREAT_MODEL.md).

## Deployed on Sepolia

| Contract | Address | Source |
|---|---|---|
| Vault factory | [`0x0faFD4406B4b26348ce06E0f066028e96F33EF42`](https://sepolia.etherscan.io/address/0x0faFD4406B4b26348ce06E0f066028e96F33EF42#code) | [`PQVaultFactory.sol`](contracts/src/PQVaultFactory.sol) |
| ML-DSA-65 verifier | [`0xC0172AdfDdE513115804a6a59dA0C133DD90FeC3`](https://sepolia.etherscan.io/address/0xC0172AdfDdE513115804a6a59dA0C133DD90FeC3#code) | [ZKNoxHQ/ETHDILITHIUM](https://github.com/ZKNoxHQ/ETHDILITHIUM/tree/72ab7438351e4157c0037ba7a983f102540c13c0) |
| Keccak helper | [`0x305407fA59519Eb3fF6C4D9800A5b09645F1cD72`](https://sepolia.etherscan.io/address/0x305407fA59519Eb3fF6C4D9800A5b09645F1cD72) | Bytecode from [fireblocks-labs/evm-ml-dsa-verifier](https://github.com/fireblocks-labs/evm-ml-dsa-verifier) |
| EntryPoint v0.9 | [`0x433709009B8330FDa32311DF1C2AFA402eD8D009`](https://sepolia.etherscan.io/address/0x433709009B8330FDa32311DF1C2AFA402eD8D009#code) | [eth-infinitism/account-abstraction](https://github.com/eth-infinitism/account-abstraction/tree/v0.9.0) |

Transactions, code hashes and compiler settings are in [`deployments/sepolia.json`](deployments/sepolia.json). These are
the contracts of version 1. For the others, see [`sepolia-v2.json`](deployments/sepolia-v2.json) and
[`sepolia-v3.json`](deployments/sepolia-v3.json).

## Documentation

| Document | What it answers |
|---|---|
| [Architecture](docs/ARCHITECTURE.md) | What are the parts, and how does a payment go through them? |
| [Threat model](docs/THREAT_MODEL.md) | Who could attack this, what stops them, and what doesn't? |
| [Decisions](docs/DECISIONS.md) | Why is it built this way, and what were the alternatives? |
| [Evidence](docs/EVIDENCE.md) | Which real payments prove that it works, and what did they cost? |
| [Security checklist](docs/SECURITY_CHECKLIST.md), [Slither triage](docs/SLITHER.md), [dependencies](docs/DEPENDENCIES.md) | How were the contracts and packages checked? |
| [Internal audit](docs/INTERNAL_AUDIT.md) | Which weaknesses do versions 1 and 2 have, and which does version 3 fix? |
| [Your own bundler](docs/BUNDLER.md) | What if no hosted bundler takes the payments? |
| [PQ Signer Snap](snap/README.md) | How do I try ML-DSA-44, SLH-DSA and Falcon in MetaMask Flask? |
| [Version 2](docs/VERSION_2.md) | How do I choose the post-quantum algorithm, and change it later? |
| [Version 3](docs/VERSION_3.md) | How do I read what I sign, and replace the ECDSA key too? |
| [Design](docs/DESIGN.md) | How does the app look and speak, and why? |
| [Hosting](docs/HOSTING.md) | How do I put the app on Netlify? |
| [Demo script](docs/DEMO_SCRIPT.md) | How do I show this in three minutes? |
| [Security policy](SECURITY.md), [contributing](CONTRIBUTING.md) | How do I report a problem or change something? |

## Repository

```text
apps/web            The web app and its two server routes (Next.js)
contracts           PQVault, PQVaultFactory, the deploy script and their tests (Foundry)
packages/signing    Builds, signs, submits and proves operations (TypeScript, no user interface)
deployments         The contracts on Sepolia, written by the deploy script
docs                Everything in the table above, and the raw evidence
snap                PQ Signer, our Snap for MetaMask Flask with five algorithms. Versions 2 and 3 of the vault use it
scripts             Setup, build, deploy, verification and checks
test-vectors        Known answers that the contracts and the TypeScript code are both tested against
vendor              Pinned third-party sources, downloaded by the setup and never edited
```

## Develop

Working on the contracts or running every test also needs [Foundry](https://getfoundry.sh) v1.11.0
(`foundryup -i v1.11.0`) and `jq`.

```sh
pnpm run setup && pnpm run build
pnpm test            # contracts, signing library and web app
pnpm test:fork       # against the live contracts, on a local fork of Sepolia
pnpm test:bundler    # the whole flow with Pimlico's open-source bundler, on a local fork
pnpm test:e2e        # the app in a browser, on a local fork
```

None of these sends anything to Sepolia. [CONTRIBUTING.md](CONTRIBUTING.md) has the other commands.

## Licence

[MIT](LICENSE). Third-party code and its licences are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
