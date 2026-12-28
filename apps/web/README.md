# @pq-vault/web

The web app for PQVault: set up both keys, create a vault, deposit, and send ETH with two approvals. Its proof page lets
anyone check a payment, without a wallet. **Sepolia testnet only.** The ML-DSA verifier is unaudited.

## Run it

```sh
pnpm run setup   # once: installs the packages and downloads the pinned sources
pnpm run app     # builds and serves http://localhost:3000
```

Use Chrome with MetaMask. The keys in the repository's `.env` are optional, see [`.env.example`](../../.env.example).
Until `scripts/deploy.sh` has recorded a factory in `deployments/sepolia.json`, the app only says that it is missing.

## How it is built

- **Every decision about keys and signatures is in [`@pq-vault/signing`](../../packages/signing).** The app shows it.
- **`lib/session.tsx`** knows how far the user is: wallet, network, Snap, key, vault. The key hash check in `openVault`
  has to pass before any screen shows a deposit form.
- **`components/send-screen.tsx`** goes through one payment: form, review, approval 1, approval 2, submit, result. If the
  nonce or the fee changes, it prepares the payment again and collects both signatures again.
- **`components/proof-screen.tsx`** is the public page `/proof/<transaction hash>`. The browser runs the eight checks of
  `@pq-vault/signing` with data from the chain. Nothing on this server says whether a payment is genuine.
- **Two server routes and no database.** Vaults are found by their predicted address, and payments by their events.

| Route | Accepts |
|---|---|
| `/api/bundler` | Four bundler methods, our EntryPoint only, a signature of exactly 41,728 bytes, 128 KB, 90 requests a minute |
| `/api/rpc` | Eleven read-only methods, 160 KB, 300 requests a minute. Asks a public node when yours fails |

## Security

- `proxy.ts` sets a Content Security Policy with a new nonce for every page. The browser may talk to this server only.
- The routes never log a request and never return an upstream error that could hold a key.
- The rate limits are in memory, so each server process counts for itself. Behind a proxy, they trust the last address in
  `X-Forwarded-For`. For a public site, add limits at the host as well, and restrict the Pimlico key in its dashboard.
- Only the public half of the ML-DSA key is stored in the browser, to remember which key was chosen.

## Known limits

- Without your own node, the payment list goes back only about a week, because the public node drops older events. The
  app then says from which block it starts.
- For the same reason, the proof of an older payment then has checks that did not run, and the page does not call it
  proven. Set `SEPOLIA_RPC_URL` to a node that keeps old events.
- A payment that is waiting for its block is not remembered after you close the page. It still goes through, and then
  appears in the vault's payments.

## Tests

| Command, from the repository root | What it runs |
|---|---|
| `pnpm test:web` | Unit tests of the routes, errors and amounts |
| `pnpm test:e2e` | The production build in Chromium, on a local fork of Sepolia with the live contracts and Pimlico's open-source bundler. MetaMask is a mock with a test key, and the Snap's code is the published bundle |

`pnpm test:e2e` needs Foundry, the built contracts and a browser. Run `pnpm run build` and
`pnpm --filter @pq-vault/web exec playwright install chromium` once.
