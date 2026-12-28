# Phase 0 feasibility spike

Sepolia testnet only, experimental. The ML-DSA-65 verifier is unaudited and its authors mark it not for production.
The contracts in `contracts/` are throwaway copies of the brief's reference vault plus a minimal factory. Phase 1 replaces them.

## Run it

Needs Node 22 or later, pnpm 10, jq, git and Foundry v1.11.0 (`foundryup --install v1.11.0`).

```bash
bash spike/scripts/setup.sh               # fetch the pinned sources and check their commits
bash spike/scripts/build.sh               # verifier with solc 0.8.30, our contracts with 0.8.39
cd spike && pnpm install --frozen-lockfile
node scripts/fork-test.mjs                # optional: full flow on a local Sepolia fork, sends nothing
bash scripts/deploy.sh <keystore-name>    # sends 3 Sepolia transactions, after you confirm the cost
node scripts/serve.mjs                    # then open http://localhost:3000 in the browser with MetaMask
```

If you do not have a keystore yet, run `cast wallet import <keystore-name> --interactive` in your own terminal.
The page works through 8 steps and writes every result to `evidence/phase0.json`.
`.env.local` or `.env` in the repository root is optional, see `.env.example`. Restart the page server after you change it.

## What is real and what is simulated

| File | Real | Simulated |
|---|---|---|
| `scripts/fork-test.mjs` | Snap bundle cryptography, verifier, EntryPoint v0.9 code | MetaMask account, Snap dialogs and storage, the chain is a local fork |
| `scripts/check-hosted.mjs` | Pimlico's hosted estimate, Sepolia state | Our contracts, supplied as state overrides |
| `test/page.mock-wallet.mjs` | The page, `deploy.sh`, a local Alto bundler | The wallet (named MOCK), the chain is a local fork |
| The page with your MetaMask | Everything | Nothing |
