# Contributing

## Set up

Install Node.js (the version in `.node-version`), `pnpm` 10, [Foundry](https://getfoundry.sh) v1.11.0
(`foundryup -i v1.11.0`) and `jq`. Then:

```sh
pnpm run setup   # packages and pinned sources
pnpm run build   # both contract builds, which the tests need
```

## Check a change

| Command | What it checks |
|---|---|
| `pnpm run fmt`, `pnpm run lint`, `pnpm run typecheck` | Style and types |
| `pnpm test` | Unit tests of the contracts, the signing library and the web app |
| `pnpm test:fork` | The live contracts on a local fork, and that they are this build |
| `pnpm test:bundler`, `pnpm test:e2e` | The whole flow with a real bundler, and the app in a browser |
| `pnpm test:mutation` | That the contract tests notice 17 deliberate bugs. Commit first: it edits `contracts/src` and restores it |
| `pnpm test:verifier` | The verifier authors' own tests, including the NIST vectors |
| `pnpm run audit:deps` | [Known advisories](docs/DEPENDENCIES.md) in the packages |
| `pnpm slither` | Static analysis. Needs `pip install slither-analyzer==0.11.6 crytic-compile==0.4.2` |
| `pnpm check:compiler` | That a [known compiler bug](docs/SECURITY_CHECKLIST.md#known-compiler-bugs) doesn't affect the contracts |

CI runs all of them. `pnpm exec biome check --write` fixes most style problems.

## Rules that never change

1. **Both signatures are always required.** No path with one of them, no owner bypass, admin, upgrade or pause.
2. **The vault compares the hash of the ML-DSA key with its own** before it asks the verifier. Never remove this.
3. **No cryptography of our own, and no edits in `vendor/`.**
4. **Mocks are for tests only, and are named as mocks.** The app never shows a made-up signature, result or gas number.
5. **No private key, seed phrase or API key** in code, logs, issues or commits. The app never asks for the exported Snap
   key.
6. **Stable releases only**, with exact versions. See [how dependencies are pinned](docs/DEPENDENCIES.md).

## Deploying

`scripts/deploy.sh <keystore-account>` deploys a new factory from a Foundry encrypted keystore. It shows the cost and
asks before it sends anything. `scripts/verify-source.sh` then publishes the source on Etherscan.
