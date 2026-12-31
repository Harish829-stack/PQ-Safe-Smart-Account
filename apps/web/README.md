# @pq-vault/web

The web app for PQVault. **Sepolia testnet only.** Nothing here is audited.

| Page | What it is for |
|---|---|
| `/` | The overview for clients: the three steps to the first payment, the attack in one click, our algorithms with a real payment each, NIST's dates, the video and the limits. No wallet needed |
| `/vault` | From connecting MetaMask Flask to the first payment in three clicks. It uses [version 3](../../docs/VERSION_3.md): readable messages, and both keys can be replaced |
| `/signer` | PQ Signer's own page: create a key, sign and see the check, with MetaMask Flask or without |
| `/proof` | Lets anyone check a payment, without a wallet |
| `/v1` | The first version, for regular MetaMask and for existing vaults |
| `/v2` | [Version 2](../../docs/VERSION_2.md), for existing vaults |

Every page says the plain result first. The exact values are one click away, under **Technical details**.

## Run it

```sh
pnpm run setup   # once: installs the packages and downloads the pinned sources
pnpm run app     # builds and serves http://localhost:3000
```

Use Chrome with MetaMask. The keys in the repository's `.env` are optional, see [`.env.example`](../../.env.example).
Until `scripts/deploy.sh` has recorded a factory in `deployments/sepolia.json`, the app only says that it is missing.

## How it is built

- **Every decision about keys and signatures is in [`@pq-vault/signing`](../../packages/signing).** The app shows it.
- **`components/landing/break-it.tsx`** attacks a recorded real payment. The browser checks its ECDSA signature, and the
  live contracts answer for the second one. It shows a result only if every answer is the expected one.
- **`components/setup/`** has the three steps, on the overview and on the vault's page. `use-setup.ts` runs everything that
  is missing with one click: the connection, the network and PQ Signer. It asks MetaMask for nothing before that click.
- **`components/v3/`** is the main flow. `use-operation.ts` runs a whole operation with one click, from the fee to the block,
  and `operation.tsx` shows it. After an error it goes on from there, and asks for no signature twice unless the old one
  has become worthless.
- **`components/signer/`** is PQ Signer's page. With Flask, the key is made in the Snap. Without it, `lib/signer.ts` makes a
  temporary one in the page, which is never stored. It opens no vault. The page checks every signature itself.
- **`components/shell.tsx`** has the one navigation of all pages. It fetches the other pages in advance, and `app/layout.tsx`
  loads all styles at once, so a click shows the next page immediately. `components/skeleton.tsx` has the empty cards that
  stand there while values are being read.
- **`components/vault/`** is version 2, with a click for each approval.
- **`lib/errors.ts`** says who has the problem: the visitor's wallet, the node, the bundler or the vault. The exact reason
  is one click away. `lib/health.ts` asks the node and the bundler whether they work, before anybody signs.
- **`components/seal.tsx`** draws the two circles. [Design](../../docs/DESIGN.md) says what they and the colors mean.
- **`lib/session.tsx`** knows how far the user of version 1 is: wallet, network, Snap, key, vault. The key hash check in `openVault`
  has to pass before any screen shows a deposit form.
- **`components/v1/send-screen.tsx`** goes through one payment: form, review, approval 1, approval 2, submit, result. If the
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
| `pnpm test:e2e` | The production build in Chromium, on a local fork of Sepolia with the live contracts and Pimlico's open-source bundler. MetaMask is a mock with a test key, and the Snap's code is the published bundle. `e2e/navigation.spec.ts` checks that every page opens at once and fills the screen |

`pnpm test:e2e` needs Foundry, the built contracts and a browser. Run `pnpm run build` and
`pnpm --filter @pq-vault/web exec playwright install chromium` once.

## The video

`media/flow.html` draws every moment of the video from its time alone. Change its text there, look at it in a browser,
then run `node media/render.mjs`. It needs ffmpeg, and writes `public/how-it-works.mp4` and the picture before it plays.
The amount, recipient, fee, block and hash in it are those of a real version 3 payment, number 2 in
[`EVIDENCE.md`](../../docs/EVIDENCE.md#version-3-readable-messages). The first two scenes are an example.
