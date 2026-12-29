# Evidence files

Records of real runs, kept as they were written. [`docs/EVIDENCE.md`](../EVIDENCE.md) sums them up.

| File | What it records | Where it ran |
|---|---|---|
| `phase0-local-fork.json` | The first feasibility test of the whole flow | Local fork of Sepolia, with a test key |
| `phase0-pimlico-estimate.json` | Pimlico's gas estimate for a hybrid operation | Sepolia, nothing sent |
| `phase0-wallet-run.json` | The first run with a real MetaMask and QuantumShield Snap | Sepolia |
| `phase0-sepolia.json` | Independent checks of that run's payment | Sepolia, read only |
| `phase1-bundler.json` | The production contracts with Pimlico's open-source bundler | Local fork of Sepolia, with a test key |
| `phase3-sepolia.json` | Independent checks of the first payment through the app | Sepolia, read only |
| `phase4-proof.md` | `pnpm verify:tx` on that payment, and on a tampered copy | Sepolia, read only |
| `2026-12-29-proofs.md` | `pnpm verify:tx` on the second payment of version 1, and on all six operations of the first version 2 vault | Sepolia, read only |

The Phase 0 files belong to a prototype whose factory (`0x977D3dBDcD94016512bBA9728D978A4a1CE6cD4e`) was replaced. Its
code was removed from the repository and stays in the git history. Its verifier and Keccak helper are the ones in use.
