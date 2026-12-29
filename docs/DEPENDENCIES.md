# Dependencies

How the project's dependencies are pinned, and why each known advisory is accepted. Checked on 28 December 2026.

## Pinning

| What | How it is pinned |
|---|---|
| Solidity sources (`vendor/`) | Fixed commits. `scripts/setup.sh` stops if a commit or a file differs |
| npm packages | Exact versions and `pnpm-lock.yaml`. CI installs with `--frozen-lockfile`. No package may run an install script |
| pnpm, Node.js, Foundry | `packageManager` in `package.json`, `.node-version`, and the version in the setup action |
| GitHub Actions | Commit hashes |
| QuantumShield Snap | Version 0.1.5 exactly. The signing library refuses any other |

## Advisories

`pnpm run audit:deps` compares every npm package with the GitHub Advisory Database. CI runs it on each push and every
Monday. It fails on any advisory outside the two sources below, and on any new high or critical one inside them.

**The packages that the web app installs have no known advisory** (`pnpm audit --prod`).

### Pimlico's bundler, `@pimlico/alto` 0.0.21

This is the latest stable release. Its own dependencies are old, and we can't update them without changing the bundler.
It runs in our tests, on a local fork with throwaway keys. It also runs on your machine if you choose to
[run your own bundler](BUNDLER.md). The app only talks to it over HTTP and never loads its code.

| Advisory | Package | Needs | Decision |
|---|---|---|---|
| [GHSA-jx2c-rxcm-jvmq](https://github.com/advisories/GHSA-jx2c-rxcm-jvmq), [GHSA-667r-xxjv-c9mm](https://github.com/advisories/GHSA-667r-xxjv-c9mm), [GHSA-hwr6-493r-vm6h](https://github.com/advisories/GHSA-hwr6-493r-vm6h), [GHSA-9q9j-q6p8-xq58](https://github.com/advisories/GHSA-9q9j-q6p8-xq58) | fastify | Routes that validate requests with Fastify schemas | Not reachable. Alto declares none and checks requests itself |
| [GHSA-p68q-wchp-6fh7](https://github.com/advisories/GHSA-p68q-wchp-6fh7) | fastify | Routes behind authentication | Not reachable. Alto has no authentication |
| [GHSA-c96f-x56v-gq3h](https://github.com/advisories/GHSA-c96f-x56v-gq3h) | find-my-way | HTTP/2 | Not reachable. Alto serves HTTP/1.1 |
| [GHSA-45rx-2jwx-cxfr](https://github.com/advisories/GHSA-45rx-2jwx-cxfr) | @opentelemetry/propagator-jaeger | Tracing with the Jaeger format | Not reachable. It is off unless `OTEL_PROPAGATORS=jaeger` is set |
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | zod 3 | Large requests from an attacker | Accepted. At worst the bundler runs out of memory. Keep its port closed to others |

The 10 moderate and low advisories come through the same package. They concern availability, Fastify schemas, spoofed
host headers, and database drivers and job queues that this setup does not use.

### The PQ Signer Snap, `snap/`

The Snap has its own lockfile, which `audit:deps` does not read. Its CI job runs `pnpm audit --audit-level high` on the
whole tree, with the build and test tools. On 29 December 2026 that found no high or critical advisory, 6 moderate and 1
low. All 7 are in MetaMask's packages, and none of the affected code is in the built Snap.

### ZKNox's JavaScript tools in `vendor/ETHDILITHIUM/js`

The script expands ML-DSA public keys, in the browser and in our tests. It imports `ethers` for one hex conversion.

| Advisory | Package | Needs | Decision |
|---|---|---|---|
| [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr), [GHSA-96hv-2xvq-fx4p](https://github.com/advisories/GHSA-96hv-2xvq-fx4p) (high), [GHSA-58qx-3vcg-4xpx](https://github.com/advisories/GHSA-58qx-3vcg-4xpx) (moderate) | ws, through ethers | An open WebSocket connection | Not reachable. The script opens none, and `ws` is not in the app's browser files, because `ethers` uses the browser's own WebSocket there |

We don't change ZKNox's lockfile, because the key script has to stay the version that its authors tested with the
verifier.

## When something changes

1. Read the advisory and check whether our use reaches it.
2. If there is a stable release with a fix, update to it and run all tests.
3. Otherwise add the reason here and the identifier to `scripts/audit.ts`.
