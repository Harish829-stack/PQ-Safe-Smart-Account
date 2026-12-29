# Hosting the app on Netlify

The app needs a host that runs Next.js with server code: its two routes hide the RPC and bundler keys, and every page gets
its own security nonce. A static file host is not enough. [`netlify.toml`](../netlify.toml) holds all build settings.

**A public site is still a testnet demo.** The contracts are unaudited, so say so to anyone you send the link to.

## First deploy

1. Push the `main` branch to GitHub.
2. Open <https://app.netlify.com/start>, choose GitHub, and allow Netlify to read this repository only.
3. Choose the repository. If Netlify asks which site to deploy, choose `@pq-vault/web`. Leave the build settings as they
   are: `netlify.toml` decides them.
4. Deploy. Every later push to `main` updates the site.

## Settings

All of them are optional. Without them the site uses public endpoints. Add them under **Project configuration >
Environment variables**, mark each one as **Contains secret values**, and deploy again.

| Variable | Why |
|---|---|
| `SEPOLIA_RPC_URL` | Your own Sepolia node. The public one drops events after about six days, and then older payments can't be proven |
| `PIMLICO_API_KEY` | Your own bundler key. In Pimlico's dashboard, allow it only for Sepolia |

Never add a wallet key. The app and its server never need one.

## How the keys are protected

- The browser never gets them. The routes accept only the calls that the app makes, from the app's own pages.
- Netlify refuses an address after 300 requests a minute to the two routes
  ([`rate-limit.ts`](../apps/web/netlify/edge-functions/rate-limit.ts)). The bundler route also allows only 90 per
  address and 600 in total on each server. A script that imitates the app can still use your quota up to these limits.
- Netlify stops a build that would publish a value marked as secret.

## Check the live site

- Open the overview and click **Break the first signature**. The vault must refuse.
- Open `/proof/<transaction hash>` for a payment from [the evidence](EVIDENCE.md). All eight checks must pass, without a
  wallet.
- `pnpm verify:tx <transaction hash>` gives the same answer without the site.
- In the browser's network tab, the page's `Content-Security-Policy` header has a new nonce after every reload.
