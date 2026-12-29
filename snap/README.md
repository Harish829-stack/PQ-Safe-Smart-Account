# PQ Signer

A Snap for [MetaMask Flask](https://docs.metamask.com/snaps/get-started/install-flask/), the developer version of
MetaMask. It adds post-quantum keys to the wallet and signs 32-byte hashes with them. It is **one Snap with five
algorithms**, and you pick the algorithm for each key.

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

[Version 2 of the vault](../docs/VERSION_2.md) takes keys from this Snap, for every algorithm except Falcon-1024. Version 1
uses ML-DSA-65 from another Snap and **does not accept these signatures.**

## Try it

**Without installing anything:** open <https://harish829-stack.github.io/PQ-Safe-Smart-Account/> and press **Use a
temporary key**. The page then makes real keys and signatures itself. It doesn't use the Snap, and it forgets the keys
when you reload.

**With the Snap in MetaMask Flask:** you need Node.js 22.18 or newer, pnpm 10, and Chrome with MetaMask Flask. Turn
regular MetaMask off in that Chrome profile, because the two get in each other's way.

```sh
cd snap
pnpm install
pnpm start
```

Leave it running and open <http://localhost:8316>, or the online page above, in the profile with Flask:

1. Press **Connect MetaMask Flask** and approve the connection and the permissions.
2. Choose an algorithm, press **Create the key**, and approve it in Flask.
3. Write a message and press **Sign the message**. Approve it if Flask shows the same hash as the page.

The page checks the signature itself and draws it, one square for each byte. Click a square to change one bit, and the
page checks it again and refuses it.

Flask loads the Snap from your computer, so you need `pnpm start` to install or change it. Once it is installed, the
online page works without that.

| Problem | What to do |
|---|---|
| "This browser doesn't have MetaMask Flask" | Turn Flask on in `chrome://extensions`, then reload the page |
| "MetaMask couldn't load the Snap" | Check that `pnpm start` still runs, and that nothing else uses port 8316 or 8317 |
| "Your Snap is older than this page" | Pull, run `pnpm start`, and install it again |
| "Port 8316 is taken" | `pnpm start` still runs in another window. Stop it there with Ctrl+C, then start again |
| Your code change doesn't show | Restart `pnpm start`, then press **Install the Snap again** at the bottom of the page and confirm |
| The Snap or its keys are gone | Connect, then create the keys again in the same order. You get the same keys |

## How it works

```mermaid
sequenceDiagram
    participant W as Website
    participant M as MetaMask Flask
    participant S as PQ Signer
    participant U as You
    W->>M: pq_signHash (key ID, hash)
    M->>M: Is this website in allowedOrigins?
    M->>S: The request and the website's address
    S->>U: Website, key and whole hash. Approve?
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
raise the version in `snap.manifest.json`, `package.json` and `PQ_SIGNER_VERSION` in `packages/signing`. Otherwise the web
app doesn't notice that the installed Snap is out of date.

| Method | Parameters | Returns | Asks the user |
|---|---|---|---|
| `pq_getAlgorithms` | none | The table of algorithms, as data | no |
| `pq_listKeys` | none | `[{ keyId, algorithm, label, publicKey, createdAt }]` | no |
| `pq_createKey` | `{ algorithm, label }` | The new key, in the same form | yes |
| `pq_signHash` | `{ keyId, hash }` | `{ keyId, algorithm, hash, signature }` | yes |

```js
const { signature } = await provider.request({
  method: 'wallet_invokeSnap',
  params: {
    snapId: 'local:http://localhost:8317',
    request: { method: 'pq_signHash', params: { keyId, hash } },
  },
})
```

- `hash` is exactly 32 bytes. They are signed as the message, with an empty context for ML-DSA and SLH-DSA.
- Bytes are lowercase hex strings that start with `0x`. `keyId` is the first 16 bytes of the public key's SHA-256 hash.
- A label has 1 to 32 plain letters, digits, spaces, dots, dashes or underscores, and starts and ends with a letter or
  digit. Two keys can't have the same label.
- A refusal by the user has error code 4001.

## What you should know about the keys

- **The Snap's address is part of every key.** On another port, or once published on npm, the Snap gives other keys for
  the same recovery phrase. Don't change the port while the keys protect something.
- **Any Snap served at the same address gets the same keys.** We tried it: another Snap on port 8317 derived the same
  three keys that we compared. So install only this Snap from `localhost:8317`. We moved it away from port 8080 for this
  reason, because [MetaMask's own template for new Snaps](https://github.com/MetaMask/template-snap-monorepo) uses that
  port. A published Snap has its own name on npm instead.
- **Removing the Snap deletes its list of keys**, and so does refusing to install it again. The keys come back if you
  create them again in the same order for each algorithm. The labels don't.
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
algorithms created a key and signed on the online test page. Each signature was valid and was refused after one bit was
changed. A refused window created and signed nothing. A website that is not in `allowedOrigins` was turned away. The
update from version 0.1.0 kept the keys. The web app's V2 page also installed the Snap and read its keys, at its Netlify
address in a test browser that got the page from our own computer.

**The tests notice mistakes.** We put 12 deliberate bugs into the Snap, such as signing without asking or accepting a
31-byte hash. The tests caught all 12.

**The security review** was done by an AI model that had not seen the reasoning behind the code. It is not an
independent audit. It found no way to sign without approval, to sign something other than what is shown, or to read a
secret key. It did find these:

| Severity | Finding | Now |
|---|---|---|
| Medium | Another Snap at the same local address gets the same keys, and 8080 is a common port | Reduced: own ports, and the warning above. It can't be ruled out for a local Snap |
| Low | Refusing to install the Snap again removes it and its list of keys | The page asks for it only when you press the button for it, and says what happens |
| Low | The dialog said to compare the hash, which doesn't show what the hash approves | Fixed: the dialog says so |
| Low | An address with `//` stopped the test page's server | Fixed |
| Low | The build tools in CI could read the repository's Sepolia RPC address | Fixed |
| Low | The audit of packages left out the build tools | Fixed: CI checks all of them |

**The packages** have no known high or critical vulnerability. `pnpm audit` lists 6 moderate and 1 low, all in
MetaMask's build tools. The affected packages are not in the built Snap.

**Unverified:**

- Whether an on-chain verifier accepts Falcon-1024. The verifiers of the vault's version 2 accept the other four.
- Safari, Firefox, Windows, and Macs with Apple chips. `pnpm test` compares the keys on your computer with known ones.
- Resistance to timing attacks. noble says that it does not claim to run in constant time, and that Falcon is its
  weakest part in this respect.

## Limits

- **It signs hashes, not transactions.** MetaMask still signs and sends the transaction with a normal key. A chain
  benefits from the second signature only if a contract or the chain itself checks it.
- **The Snap can't see what a hash approves.** Its dialog shows the website, the key and the whole hash. A dishonest
  website can show you one thing and send the hash of another, so sign only for websites that you trust.
- **Whatever runs on `localhost:8316` counts as the test page.** Another program there could list your public keys and
  open dialogs, but not sign without your approval.
- **The same goes for every page on `harish829-stack.github.io`**, because a browser sees all GitHub Pages of one
  account as one website.
- **Others on your network can download the Snap** while `pnpm start` runs. They get only the code, manifest and icon.
- **JavaScript can't reliably erase a secret from memory** after signing.
- **It can't go into regular MetaMask for now.** A Snap that derives keys needs MetaMask's approval, and MetaMask has
  [paused new submissions](https://docs.metamask.com/snaps/how-to/get-allowlisted/) from third-party developers.

## Develop

| Command | What it does |
|---|---|
| `pnpm start` | Builds the Snap, and serves it on port 8317 and the test page on port 8316 |
| `pnpm build:page` | Puts the test page into `dist-page` as plain files |
| `pnpm test` | Builds the Snap and runs 31 tests in MetaMask's simulator |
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

`.github/workflows/pages.yml` publishes the test page after each change to `snap/` on `main`. It needs **GitHub
Actions** as the source under **Settings > Pages** in the repository.

The tests pin the first keys that a public test phrase gives, so that a library update can't silently change anyone's
keys. The simulator does not enforce `allowedOrigins`, so check that list in Flask after changing it.

The Snap has its own `pnpm-lock.yaml`, which keeps MetaMask's build tools out of the app's install. It stays on
`@metamask/snaps-sdk` 13.0.1 because MetaMask's own tool reported that as the newest version that regular MetaMask
supports.
