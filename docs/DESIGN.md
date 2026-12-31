# Design

How the web app and the PQ Signer page look and speak. Made on 30 December 2026.

## The idea

**Two circles, one for each signature.** Only where both are filled is there a payment. The mark, the progress of a payment,
the attack on the overview and the video all use this one picture.

| Color | Hex | It always means |
|---|---|---|
| Apricot | `#ffd3a1` | Key 1: ECDSA, in MetaMask |
| Violet | `#cdc6ff` | Key 2: post-quantum, in PQ Signer |
| Lime | `#d2fb8f` | What both keys approved: the balance, a payment, a proof |
| Red | `#ff8f8a` | Forged. A darker red marks an error, a failed check and the year in which ECDSA is no longer allowed |

Text is Rethink Sans, and addresses and hashes are IBM Plex Mono. All values are at the top of
[`globals.css`](../apps/web/app/globals.css). The PQ Signer page has a copy in [`style.css`](../snap/site/style.css).

## Rules

1. **One black button.** It is the next step. Everything else is an outline or a link.
2. **The first screen has the first step.** On the overview and on the PQ Signer page, a browser test or a look at 1280 x 720
   has to show all three steps without scrolling.
3. **One click runs everything up to the next decision.** The windows of MetaMask and PQ Signer are the review, because
   version 3 shows the amount and the recipient in both. The page shows the same values next to them.
4. **An error names who has the problem,** says whether anything was sent, and has a button that goes on. Hex and the words of
   other programs are under **Exact reason**.
5. **Never blame the vault for the node or the bundler.** The page watches both, and says so before somebody signs.
6. **The limits stay visible.** The network and "no independent audit" are at the foot of every page, and the loss of a key
   is next to the button that creates a vault. No page calls the vault safe for real money.
7. **The same navigation everywhere.** It is on top of every page, at the same place. PQ Signer is one of these pages.
8. **Every page fills the screen.** Beyond 1440 pixels the text and the cards grow with it.
9. **A click shows the next page at once.** The pages behind the navigation are fetched in advance, and all styles come with
   the first page. While values are being read, empty cards stand where the values will be.
10. **WCAG 2.2 AA.** The browser tests run axe on every screen, at 1280 and at 320 pixels, and check that nothing scrolls
    sideways.

## Clicks on the page to the first payment

| | Before | Now |
|---|---|---|
| Connect, network and signer | 3 | 1 |
| Create the vault and add test ETH | 3, and one amount to type | 1 |
| Send a payment | 4, and an address and an amount to type | 1 |
| **Together** | **10** | **3** |

The approvals in MetaMask are the same as before, because each of them protects something.

## Decisions

| Chosen | Instead of | Why, and what it costs |
|---|---|---|
| Both approvals start by themselves, one after the other | A click before each one | The visitor decides in the wallet, where it counts. If a window hides behind the browser, the page says where to find it |
| A sentence about lost keys next to the button | A checkbox | It is read at the moment of the decision. A checkbox proves consent better, and real money would need that |
| The first payment goes to the visitor's own account | An empty form | It works at once, and the page says whose account it is. Later payments start with an empty recipient |
| The payment's proof runs right after it | Only on its own page | It shows that nobody has to trust the page. It costs a few more requests to the node |
| Versions 1 and 2 keep their flow | The new flow for all | MetaMask can show their payments only as raw data, so a separate look at the hash still matters there |
| One page of CSS with custom properties | A component library | Nothing new to audit, and the strict Content Security Policy stays as it is |
| The contracts' raw answers stand open below the attack | Folded away under "What just happened, exactly" | Hidden work looked staged. It makes the section longer, but only after the click |
| Text that changes has the room of its longest version from the start | Each text as wide and high as it is | Buttons, tables and messages moved the page at every click. `apps/web/e2e/still.spec.ts` follows every frame of the main clicks and fails if anything moves |
| PQ Signer has a page in the app, `/signer` | Only the page on GitHub Pages | One look and one navigation, and it is always as new as the app. The page on GitHub Pages stays, because npm links to it |

## Two errors that this fixed

| What the page said | What was true | Now |
|---|---|---|
| `Cannot decode zero data ("0x") with ABI parameters` | A node answered without a result | The page reads again up to twice. After that: "Sepolia's node gave no complete answer. Your vault and its ETH are not affected." |
| "The vault cannot pay for this and the network fee" | The bundler's own simulation failed, with plenty of ETH in the vault | [`prepare.ts`](../packages/signing/src/prepare.ts) blames the vault only when too little ETH is left for the fee. Otherwise: "The bundler refused this one" |

`apps/web/e2e/v3.spec.ts` reproduces both.
