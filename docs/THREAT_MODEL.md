# Threat model

What this project protects, from whom, and where it doesn't. Written on 28 December 2026 for the contracts in
[`deployments/sepolia.json`](../deployments/sepolia.json). **Testnet only, unaudited.**

## The goal

**ETH leaves a vault only when the holder of both keys approved exactly that operation.** Breaking one of the two
signature schemes, or stealing one of the two keys, is not enough.

Outside the goal: privacy, protection of your ordinary MetaMask account, availability of the bundler, and Ethereum's own
cryptography. The bundler's transaction and Ethereum's consensus use classical signatures. Somebody who breaks those can
delay, reorder or undo transactions, but still can't approve an operation for the vault.

## What has to be trusted

| We trust | For | If it fails |
|---|---|---|
| ECDSA **or** ML-DSA-65 | Nobody forges both signatures | The vault can be emptied only if both fail |
| EntryPoint v0.9 | Calls the vault only as ERC-4337 says, and uses each nonce once | The vault can be emptied. It has no other caller and no defence against this one |
| Our two contracts, unaudited | Require both signatures | The vault can be emptied |
| ZKNox's verifier, unaudited | Refuses invalid ML-DSA signatures | One layer is lost. ECDSA still protects the vault |
| MetaMask, the Snap and the browser | Keep the keys, and show what is being signed | See threats 3 to 7 |
| The Solidity compiler | Correct code | [Known bugs](SECURITY_CHECKLIST.md#known-compiler-bugs) were checked |

## Threats

| # | Attack | What stops it | What remains |
|---|---|---|---|
| 1 | **A quantum computer computes the ECDSA key** from the owner's public key, which every operation reveals | The ML-DSA-65 signature is still needed | The attacker owns your ordinary MetaMask account. Only the vault is protected |
| 2 | **A flaw in ML-DSA-65 or its verifier** lets signatures be forged | The ECDSA signature is still needed | The vault is as safe as an ordinary account |
| 3 | **A malicious website uses the Snap.** The Snap signs whatever hash the connected site sends, and its dialog shows only 8 of the 32 bytes | Such a signature is useless without the ECDSA signature. The app shows the same first characters, to compare before you approve | A site can get an ML-DSA signature over a hash that you don't understand. **The ECDSA approval in MetaMask is then the only protection**, so read it |
| 4 | **A malicious website exports the Snap's secret key.** The Snap allows any connected site to ask, behind one dialog | You refuse the dialog. This app never asks for the export | One wrong click gives the ML-DSA key away. The ECDSA key still protects the vault, and you can move the funds to a new one |
| 5 | **A malicious website deletes the ML-DSA key.** The Snap allows any connected site to ask, and its dialog doesn't name the site | You refuse the dialog. This app never asks for a deletion | **One wrong click locks the vault forever**, because no backup exists unless you made one yourself |
| 6 | **The app itself is changed**, by its host, a dependency or an injected script | MetaMask shows the operation's fields. A strict Content Security Policy, pinned packages and no third-party scripts | The recipient is inside `callData`, which MetaMask shows as hexadecimal. **A changed app could ask you to sign a different payment.** Run the app yourself |
| 7 | **Malware on your computer** reads both keys | Nothing here. Both keys are in one browser | The vault can be emptied. Separate devices would need another Snap or wallet |
| 8 | **A dishonest ML-DSA key.** For some keys, anyone can sign anything | The vault accepts only the key it committed to. The app derives the hash from the raw key itself, and blocks deposits until it matches | Whoever creates a vault with other tools has to do this check |
| 9 | **The bundler** delays, drops or changes an operation | It can't change anything without breaking both signatures. You can use [your own](BUNDLER.md) | It can refuse service, and it takes up to the fee that you signed. Extra ABI padding can be added, without effect |
| 10 | **Griefing:** a signed operation is made to fail while the vault still pays | EntryPoint v0.9 accepts `handleOps` only from an account without code, which stops calls from inside another contract | A payment can still fail for its own reasons and cost its fee |
| 11 | **Replay** on another chain, vault or EntryPoint, or twice | The hash covers all of these, and the EntryPoint uses each nonce once | Nothing known |
| 12 | **A fake proof:** a contract that emits the vault's event | The proof needs the known factory, the live verifier, and a check by an independent library | It trusts this repository's deployment record and the node that answers |
| 13 | **A lying node** | The hash is computed locally and compared. Keys are checked locally | It can hide transactions or show a wrong balance. Use your own node |
| 14 | **Abuse of the app's server** | It has no private key. Same-origin requests, strict schemas, size and rate limits, and no request logs | Somebody can use up the bundler key's quota. Restrict that key to Sepolia at Pimlico |
| 15 | **A poisoned dependency** | Exact versions, lockfiles, commit hashes for sources and actions, no install scripts, and a check for advisories | A package could be malicious in the pinned version itself |
| 16 | **Side channels** while the Snap signs | Nothing here. JavaScript can't promise constant time, and its ML-DSA library says so | An attacker who can measure the browser closely might learn about the ML-DSA key |

## Losing a key

This is the most likely way to lose funds, more than any attack above.

- Losing **either** key locks the vault **forever**. There is no recovery, guardian or admin.
- Your MetaMask recovery phrase restores the ECDSA key. **It does not restore the ML-DSA key.** That key is gone if you
  remove the Snap, reset MetaMask or lose the browser profile.
- Keys can't be rotated. To change them, create a new vault and send the funds there while you still have both keys.
- The Snap has to keep working. MetaMask has
  [paused new Snaps from other developers](https://docs.metamask.com/snaps/how-to/get-allowlisted/) as of November 30th.
  Those that are already available can still be installed. If this one stops working, its vaults are locked.

The app asks you to confirm these risks before it creates a vault. Connect the Snap only to sites that need it: a
connected site can also read your ML-DSA public keys and their names without a dialog.

## The post-quantum part, precisely

- **It is about the vault's approval only**, not Ethereum itself, and not any other account.
- ML-DSA-65 is a NIST standard (FIPS 204, security category 3). Its security rests on lattice problems for which no
  efficient quantum attack is known. That can change, which is one reason to keep ECDSA next to it.
- `keccak256` of the key keeps enough margin against known quantum attacks on hash functions.
- Ethereum plans native post-quantum signatures with another scheme, the hash-based leanSPHINCS, through
  [EIP-8141](https://eips.ethereum.org/EIPS/eip-8141). It is listed for the
  [Hegotá upgrade](https://ethereum.org/roadmap/hegota/), without a confirmed date. Native ML-DSA is not scheduled.

## Before anyone could use this with real funds

1. Independent audits of the vault, the factory, the ML-DSA-65 verifier and the Snap.
2. A signing screen that shows the recipient and amount in both wallets, not a hash.
3. A backup and recovery design for the ML-DSA key.
4. The two keys on two devices.
