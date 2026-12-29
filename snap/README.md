# PQ Signer

A Snap for [MetaMask Flask](https://docs.metamask.com/snaps/get-started/install-flask/) that keeps post-quantum keys and
signs 32-byte hashes with them. One Snap covers four algorithms, and the user picks one per key.

> [!WARNING]
> **For testing in Flask only.** `@noble/post-quantum`, which does the cryptography, has had no independent audit and
> does not claim to run in constant time. The vault in this repository does not accept these signatures yet.

| Algorithm | Standard | NIST category | Public key | Signature |
|---|---|---|---|---|
| ML-DSA-44 | FIPS 204 | 2 | 1,312 bytes | 2,420 bytes |
| SLH-DSA-SHA2-128s | FIPS 205 | 1 | 32 bytes | 7,856 bytes |
| Falcon-512, padded | Round 3. The final standard, FN-DSA, is not published | 1 | 897 bytes | 666 bytes |
| Falcon-1024, padded | The same | 5 | 1,793 bytes | 1,280 bytes |

## Try it

You need Node.js 22.18 or newer, pnpm 10, and Chrome with MetaMask Flask. Turn regular MetaMask off in that Chrome
profile, because the two get in each other's way.

```sh
cd snap
pnpm install
pnpm start
```

Leave it running, open <http://localhost:8000> in the profile with Flask, and follow the three steps on the page. Flask
asks you to scroll through a notice about third-party software, then to connect, and then to confirm the permissions.

After a change to the Snap, stop and start the command, then press **Connect MetaMask Flask** again. Your keys stay.

## Use it from a website

Only the addresses in `allowedOrigins` in `snap.manifest.json` can call the Snap. Today that is the test page alone.

| Method | Parameters | Returns | Asks the user |
|---|---|---|---|
| `pq_getAlgorithms` | none | The table above, as data | no |
| `pq_listKeys` | none | `[{ keyId, algorithm, label, publicKey, createdAt }]` | no |
| `pq_createKey` | `{ algorithm, label }` | The new key, in the same form | yes |
| `pq_signHash` | `{ keyId, hash }` | `{ keyId, algorithm, hash, signature }` | yes |

The 32 bytes of the hash are the message that is signed, with an empty context for ML-DSA and SLH-DSA. Bytes are hex
strings that start with `0x`. `keyId` is the first 16 bytes of the SHA-256 hash of the public key.

## How keys work

- **The Snap stores no secret.** It derives a key from the recovery phrase each time it signs (`snap_getEntropy`, then
  HKDF-SHA256 to the seed length of the algorithm). It stores only the public keys and their labels.
- **The recovery phrase restores the keys** if you create them again in the same order for each algorithm. Only the
  labels are lost.
- **The Snap's address is part of every key.** `local:http://localhost:8080` and a published Snap have different keys,
  also with the same phrase. Never move this Snap to another port or package name while its keys protect something.
- **Whoever has the recovery phrase has both keys of a hybrid wallet**, the ECDSA one and the post-quantum one. Breaking
  the ECDSA key alone does not reveal the phrase.
- **No method exports or deletes a key.** Removing the Snap from Flask deletes its list of keys.
- **The Snap can't see what a hash approves.** Its dialog shows the website, the key and the whole hash, so compare the
  hash with the website before you approve.

## Test it

```sh
pnpm typecheck
pnpm test
```

The tests build the Snap and run it in MetaMask's simulator. They check each signature with noble and with
[liboqs](https://github.com/open-quantum-safe/liboqs-js), a separate C library, and check that a changed hash or
signature is refused. They also pin the first key that a public test phrase gives, so that a library update can't
silently change the users' keys.

Checked by hand on 29 December 2026 in MetaMask Flask 13.61.1 with Chromium on Linux: adding the Snap, creating a key and
signing with all four algorithms, the same keys as in the simulator, and a refusal for a connected website that is not in
`allowedOrigins`. The simulator does not enforce that list, so check it in Flask after changing it.

**Unverified:** whether the on-chain verifiers for these algorithms accept the signatures. Falcon verifiers differ
between Round 3 and drafts of FN-DSA, so check the version first.

The Snap has its own `pnpm-lock.yaml`, which keeps MetaMask's build tools out of the app's install.
