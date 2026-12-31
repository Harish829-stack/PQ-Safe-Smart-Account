# PQ Signer

A Snap for [MetaMask Flask](https://docs.metamask.com/snaps/get-started/install-flask/), the developer version of
MetaMask. It adds post-quantum keys to the wallet and signs 32-byte hashes with them. It is **one Snap with five
algorithms**, and you pick the algorithm for each key. On npm it is
[`pq-signer-snap`](https://www.npmjs.com/package/pq-signer-snap).

> [!WARNING]
> **For testing only.** Nobody independent has audited this Snap or `@noble/post-quantum`, the library that does its
> cryptography. The [checks below](#what-was-checked) found no way to sign without your approval, but no check can prove
> that there are no vulnerabilities. Use a Flask wallet whose recovery phrase holds nothing of value.

- [The five algorithms](#the-five-algorithms)
- [Try it](#try-it)
- [How it works](#how-it-works)
- [Use it from a website](#use-it-from-a-website)
- [What you should know about the keys](#what-you-should-know-about-the-keys)
- [What was checked](#what-was-checked)
- [Limits](#limits)
- [Develop](#develop)

## The five algorithms

| Algorithm | Standard | NIST category | Public key | Signature |
|---|---|---|---|---|
| ML-DSA-44 | [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final), final | 2 | 1,312 bytes | 2,420 bytes |
| ML-DSA-65 | [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final), final | 3 | 1,952 bytes | 3,309 bytes |
| SLH-DSA-SHA2-128s | [FIPS 205](https://csrc.nist.gov/pubs/fips/205/final), final | 1 | 32 bytes | 7,856 bytes |
| Falcon-512, padded | Falcon Round 3, not final | 1 | 897 bytes | 666 bytes |
| Falcon-1024, padded | Falcon Round 3, not final | 5 | 1,793 bytes | 1,280 bytes |

NIST's categories go from 1 (as hard to break as AES-128) to 5 (AES-256). Which one to try is our judgment:

- **ML-DSA-44** is the one to start with. Its standard is final, and its sizes are moderate.
- **ML-DSA-65** is the same algorithm with larger sizes and one category more.
- **SLH-DSA-SHA2-128s** relies only on a hash function, SHA-256, so it needs the fewest assumptions. Its signatures are
  the largest.
- **Falcon-512** has the smallest signatures, which matters where data is expensive, as on Ethereum. It is the hardest
  one to implement safely, because signing samples random numbers in a way that is difficult to protect.
- **Falcon-1024** is Falcon in the highest category.

NIST is still [changing the plan for
FN-DSA](https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/7z-y5qp-W2Y/m/a11CmUsuBQAJ), the standard that Falcon
becomes. Expect today's Falcon signatures not to fit it.

[Version 2 of the vault](https://github.com/Harish829-stack/PQ-Safe-Smart-Account/blob/main/docs/VERSION_2.md) and [version 3](https://github.com/Harish829-stack/PQ-Safe-Smart-Account/blob/main/docs/VERSION_3.md) take keys from this Snap, for every algorithm except Falcon-1024. Version 1
uses ML-DSA-65 from another Snap and **does not accept these signatures.**

## Try it

**Without installing anything:** open <https://harish829-stack.github.io/PQ-Safe-Smart-Account/>, then press
**Create the key** and **Sign the message**. The page makes a real key and signature itself. It doesn't use the Snap, and
it forgets the key when you reload. The vault's web app has the same three steps on its
[PQ Signer page](https://pq-safe-smart-account-web.netlify.app/signer).

**With the Snap in MetaMask Flask:** you need Chrome with MetaMask Flask. Turn regular MetaMask off in that Chrome
profile, because the two get in each other's way. Then open the same page:

1. Choose an algorithm and press **Create the key**. Flask gets the Snap from npm if it is missing, and asks you to approve
   it. Then it asks you to approve the key. With **Use a key I have**, you take one from before.
2. Write a message and press **Sign the message**. Approve it if Flask shows the same hash as the page.

The page checks the signature itself and draws it, one square for each byte. Click a square to change one bit, and the
page checks it again and refuses it. The live verifier on Sepolia gets the same question each time, and the page shows its
raw answer and the block. For that, a public Sepolia node gets the public key, the signature and the hash, but not the
message. Falcon-1024 has no verifier on Sepolia, so only the page checks it.

| Problem | What to do |
|---|---|
| The first step still says **Get MetaMask Flask** | Turn Flask on in `chrome://extensions`, then reload the page |
| "MetaMask couldn't get the Snap from npm" | Check your internet connection, then try again |
| The Snap or its keys are gone | Create the keys again in the same order. You get the same keys |
| Flask lists PQ Signer twice | One is from `localhost:8317`, for development. It has other keys |

## How it works

```mermaid
sequenceDiagram
    participant W as Website
    participant M as MetaMask Flask
    participant S as PQ Signer
    participant U as You
    W->>M: pq_signTypedData (key ID, message)
    M->>M: Is this website in allowedOrigins?
    M->>S: The request and the website's address
    S->>S: Check the message and hash it
    S->>U: Website, key and every value of the message. Approve?
    U->>S: Approve
    S->>M: snap_getEntropy
    M->>S: Secret for this Snap, from the recovery phrase
    S->>S: Derive the key, sign, verify the signature
    S->>W: The signature
```

- **The Snap stores no secret.** It derives the key again for each signature: `snap_getEntropy` gives 32 bytes that
  depend on the recovery phrase, the Snap's address, the algorithm and the number of the key. HKDF-SHA256 stretches them
  to the seed that the algorithm needs.
- **It stores only public data:** each key's ID, algorithm, label, public key and creation date.
- **It checks itself.** Before it signs, it checks that the wallet still derives the same public key. Before it returns
  a signature, it verifies that signature.
- **It can't reach the internet.** It has permission to derive keys, show dialogs, store its list, and answer the
  websites in `allowedOrigins`. It has no network permission.

## Use it from a website

Only the addresses in `allowedOrigins` in `snap.manifest.json` can call the Snap. Today those are the test page's two
addresses, and the web app on Netlify, `localhost:3000` and `127.0.0.1:3000`. To add your site, put its address there and
[release a new version](#release-a-new-version).

| Method | Parameters | Returns | Asks the user |
|---|---|---|---|
| `pq_getAlgorithms` | none | The table of algorithms, as data | no |
| `pq_listKeys` | none | `[{ keyId, algorithm, label, publicKey, createdAt }]` | no |
| `pq_createKey` | `{ algorithm, label }` | The new key, in the same form | yes |
| `pq_signTypedData` | `{ keyId, typedData }` | `{ keyId, algorithm, hash, signature }` | yes, and shows every value |
| `pq_signHash` | `{ keyId, hash }` | `{ keyId, algorithm, hash, signature }` | yes, but can only show the hash |

```js
const { signature } = await provider.request({
  method: 'wallet_invokeSnap',
  params: {
    snapId: 'npm:pq-signer-snap',
    request: { method: 'pq_signTypedData', params: { keyId, typedData } },
  },
})
```

- **Use `pq_signTypedData` whenever you can.** The user sees what they approve, such as "Amount: 0.01 ETH".
- `typedData` is [EIP-712](https://eips.ethereum.org/EIPS/eip-712) typed data with `domain`, `types`, `primaryType` and
  `message`. The Snap hashes it itself, and signs and returns that hash. It is strict, so that nothing stays hidden:
  - The domain has exactly `name`, `version`, `chainId` and `verifyingContract`. `types` leaves out `EIP712Domain`.
  - The message has exactly the fields of its type. Texts have 1 to 200 plain characters.
  - Numbers are decimal strings, and only `uint` types are supported. `bytes` hold up to 4,096 bytes.
- `hash` is exactly 32 bytes. They are signed as the message, with an empty context for ML-DSA and SLH-DSA.
- Bytes are lowercase hex strings that start with `0x`. `keyId` is the first 16 bytes of the public key's SHA-256 hash.
- A label has 1 to 32 plain letters, digits, spaces, dots, dashes or underscores, and starts and ends with a letter or
  digit. Two keys can't have the same label.
- A refusal by the user has error code 4001.

## What you should know about the keys

- **The Snap's name on npm is part of every key.** Under another name, or from `localhost`, the Snap gives other keys for
  the same recovery phrase. So the package must never be renamed.
- **During development, any Snap served at the same address gets the same keys.** We tried it: another Snap on port 8317
  derived the same three keys that we compared. We moved ours away from port 8080, because [MetaMask's own template for
  new Snaps](https://github.com/MetaMask/template-snap-monorepo) uses that port.
- **Removing the Snap deletes its list of keys.** They come back if you create them again in the same order for each
  algorithm. The labels don't. Updating the Snap keeps the list, and so does refusing an update.
- **Whoever has the recovery phrase has all the keys**, the wallet's normal ones and these. Breaking a normal ECDSA key
  alone does not reveal the phrase.
- **A 12-word phrase holds 128 bits**, so it limits how strong Falcon-1024 can be here. A 24-word phrase avoids that.
- **Only the wallet's main recovery phrase is used**, also if you have added others.
- **No method exports or deletes a key.**

## What was checked

On 29 December 2026, on the code in this folder.

**The signatures are right.** `pnpm validate` repeats this part:

| Algorithm | NIST test data: keys, signing, verifying | noble and liboqs accept each other's signatures |
|---|---|---|
| ML-DSA-44 | 25 of 25, 30 of 30, 15 of 15 | 200 of 200 each way |
| ML-DSA-65 | 25 of 25, 30 of 30, 15 of 15 | 200 of 200 each way |
| SLH-DSA-SHA2-128s | 10 of 10, 14 of 14, 14 of 14 | 10 of 10 each way |
| Falcon-512 | None used, since the standard isn't final | 200 of 200 each way |
| Falcon-1024 | None used, since the standard isn't final | 200 of 200 each way |

The NIST data comes from its [ACVP server](https://github.com/usnistgov/ACVP-Server).
[liboqs](https://github.com/open-quantum-safe/liboqs) is a separate library, written in C.

**It works in a real wallet.** In MetaMask Flask 13.61.1, with Chromium on Linux and a throwaway wallet, all five
algorithms created a key and signed. Each signature was valid and was refused after one bit was changed. A refused
window created and signed nothing. A website that is not in `allowedOrigins` was turned away. An update kept the keys,
also when it was refused first. For the npm version, a stand-in on our computer answered for npm with the package's files,
and both websites came from our disk at their real addresses.

**The new method** `pq_signTypedData` gives the hash of the example in EIP-712 itself. The tests use MetaMask's simulator.
In a real MetaMask Flask, it signed the first two [payments of a version 3 vault](../docs/EVIDENCE.md#version-3-readable-messages)
on Sepolia.

**The tests notice mistakes.** Before version 0.4.0, we put 12 deliberate bugs into the Snap, such as signing without asking or accepting a
31-byte hash. The tests caught all 12.

**The security review** was done by an AI model that had not seen the reasoning behind the code. It is not an
independent audit. It found no way to sign without approval, to sign something other than what is shown, or to read a
secret key. It did find these:

| Severity | Finding | Now |
|---|---|---|
| Medium | Another Snap at the same local address gets the same keys, and 8080 is a common port | Fixed for the npm version, whose name belongs to one package. For development: own ports, and the warning above |
| Low | Refusing to install the Snap again removes it and its list of keys | Only during development. The npm version stays when you refuse an update |
| Low | The dialog said to compare the hash, which doesn't show what the hash approves | Fixed: the dialog says so |
| Low | An address with `//` stopped the test page's server | Fixed |
| Low | The build tools in CI could read the repository's Sepolia RPC address | Fixed |
| Low | The audit of packages left out the build tools | Fixed: CI checks all of them |

**The packages** have no known high or critical vulnerability. `pnpm audit` lists 6 moderate and 1 low, all in
MetaMask's build tools. The affected packages are not in the built Snap.

**Unverified:**

- Whether an on-chain verifier accepts Falcon-1024. The verifiers of the vault's versions 2 and 3 accept the other four.
- Safari, Firefox, Windows, and Macs with Apple chips. `pnpm test` compares the keys on your computer with known ones.
- Resistance to timing attacks. noble says that it does not claim to run in constant time, and that Falcon is its
  weakest part in this respect.

## Limits

- **It signs hashes, not transactions.** MetaMask still signs and sends the transaction with a normal key. A chain
  benefits from the second signature only if a contract or the chain itself checks it.
- **With `pq_signHash`, the Snap can't see what a hash approves.** Its dialog shows the website, the key and the whole
  hash, and warns you. A dishonest website can show you one thing and send the hash of another, also the hash of a message
  that `pq_signTypedData` would show. So sign hashes only for websites that you trust.
- **Whatever runs on ports 3000 and 8316 of your own computer counts as one of our websites.** Another program there
  could list your public keys and open dialogs, but not sign without your approval.
- **The same goes for every page on `harish829-stack.github.io`**, because a browser sees all GitHub Pages of one
  account as one website.
- **Others on your network can download the Snap** while `pnpm start` runs. They get only the code, manifest and icon.
- **JavaScript can't reliably erase a secret from memory** after signing.
- **It can't go into regular MetaMask for now.** A Snap that derives keys needs MetaMask's approval, and MetaMask has
  [paused new submissions](https://docs.metamask.com/snaps/how-to/get-allowlisted/) from third-party developers.

## Develop

| Command | What it does |
|---|---|
| `pnpm start` | Builds the Snap, and serves it on port 8317 and the test page on port 8316. That page uses this Snap, not the one from npm |
| `pnpm build:page` | Puts the test page into `dist-page` as plain files |
| `pnpm test` | Builds the Snap and runs 56 tests in MetaMask's simulator |
| `pnpm validate` | Checks the algorithms against NIST's data and liboqs. Downloads about 85 MB |
| `pnpm typecheck` | Checks the types |

```text
src/index.tsx       The four methods
src/params.ts       Refuses every parameter that is not exactly as expected
src/keys.ts         Derives keys, signs and stores the list
src/algorithms.ts   The five algorithms, from @noble/post-quantum
src/dialogs.tsx     What the user sees before approving
site                The test page, in the vault app's style
scripts             The test page's server and build, and the validation
test                The tests
```

After a code change, restart `pnpm start` and press **Install the Snap again** at the bottom of
<http://localhost:8316>. If you refuse in Flask, it removes the local Snap and its list of keys. "Port 8316 is taken" means
that `pnpm start` still runs in another window.

### Release a new version

Both live websites ask for exactly the version in this repository. So publish first, and push after that:

1. Raise the version in `package.json`, `snap.manifest.json` and `PQ_SIGNER_VERSION` in `packages/signing`, and commit.
2. Run `npm publish` in this folder. It first runs the type check and the tests.
3. When `npm view pq-signer-snap version` shows the new version, run `git push`.

`.github/workflows/pages.yml` publishes the test page after each change to `snap/` on `main`. It needs **GitHub
Actions** as the source under **Settings > Pages** in the repository.

The tests pin the first keys that a public test phrase gives, so that a library update can't silently change anyone's
keys. The simulator does not enforce `allowedOrigins`, so check that list in Flask after changing it.

The Snap has its own `pnpm-lock.yaml`, which keeps MetaMask's build tools out of the app's install. It stays on
`@metamask/snaps-sdk` 13.0.1 because MetaMask's own tool reported that as the newest version that regular MetaMask
supports.
