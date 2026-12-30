# Version 3: readable signatures, and both keys can be replaced

Version 3 fixes three findings of the [internal audit](INTERNAL_AUDIT.md). The live contracts of versions 1 and 2 can't
change, so it has contracts of its own. Their vaults stay as they are. **Testnet only: the verifiers and these contracts
are unaudited.**

| Problem in version 2 | Version 3 |
|---|---|
| **M-01.** The caller supplied the post-quantum key twice, and nothing compared the two. An event could show an honest key while the vault used one that anybody can forge | The vault takes only the standard public key, and derives the verifier's form itself |
| **L-04.** PQ Signer showed a bare hash | Both wallets show the payment: "0.01 ETH", the recipient and the highest fee |
| **M-02.** The ECDSA owner could never be replaced | `changeOwner` replaces it. The address and the ETH stay |

It also fixes the second case of **L-01**: after any change of a key, everything signed before is worthless, also when
the old key comes back.

**State:** the contracts are live on Sepolia since 30 December 2026, with the addresses in
[`deployments/sepolia-v3.json`](../deployments/sepolia-v3.json). The first vault made two real payments that day, see
[the evidence](EVIDENCE.md#version-3-readable-messages). The web app's **Vault** page uses version 3, also on the
[live site](https://pq-safe-smart-account-web.netlify.app/vault), and `/v2` keeps the vaults of version 2. Both need
PQ Signer 0.4.0, which is on [npm](https://www.npmjs.com/package/pq-signer-snap).

| Contract | Address | Gas to deploy |
|---|---|---|
| Factory | [`0x6Df88317027055D936DFCD21141Ba07A9399c472`](https://sepolia.etherscan.io/address/0x6Df88317027055D936DFCD21141Ba07A9399c472) | 17,787,831, with the vault's code |
| Vault's code, made by the factory | [`0xdA512baAFcD9457e1e6D0034307b4565224Ecf1F`](https://sepolia.etherscan.io/address/0xdA512baAFcD9457e1e6D0034307b4565224Ecf1F) | In the line above |
| `PQKeys` | [`0xbaec71B9b9568F5eBE18C5407ac1b67E38100196`](https://sepolia.etherscan.io/address/0xbaec71B9b9568F5eBE18C5407ac1b67E38100196) | 13,373,147 |

The Keccak helper and the four verifiers are those of versions 1 and 2.

## What you sign

Both keys sign the same [EIP-712](https://eips.ethereum.org/EIPS/eip-712) message. The domain is `PQ Vault`, version `3`,
the chain and the vault.

| Message | Fields before the common ones |
|---|---|
| `Payment` | `amount`, `to` |
| `ContractCall` | `to`, `amount`, `data` |
| `Batch` | `calls`, each with `to`, `amount` and `data` |
| `ChangeAlgorithm` | `newAlgorithm`, `newKeyId` |
| `ChangeOwner` | `newOwner` |

Each ends with `maxFee`, `keyVersion` and `userOpHash`.

- **The message can't lie.** The vault builds it again from the call that it is about to run. A wallet that showed
  another amount signed another message, and the vault refuses it.
- **A call without a message can't be approved,** even with both keys.
- **`amount` is exact. `maxFee` is rounded up** to six decimals.
- **`userOpHash` covers everything else:** the gas, the nonce and the EntryPoint.
- A new key signs `BecomeVaultKey`, and a new owner signs `BecomeVaultOwner`. So a wrong key or address can't lock the
  vault.

`keyId` and `newKeyId` are the ID that PQ Signer shows for a key.

## Replacing a key

| | `changeAlgorithm` | `changeOwner` |
|---|---|---|
| Replaces | The post-quantum algorithm, its key, or both | The ECDSA owner |
| Approved by | Both current keys, and the new key | Both current keys, and the new owner |

- **Neither is a recovery.** Losing one current key still locks the vault for good (H-01).
- **`changeOwner` helps against a stolen ECDSA key, not against a quantum computer.** Every ECDSA signature reveals the
  public key that such a computer needs, and the new owner's is no exception. The post-quantum key protects against that.
- **Write down the vault's address before you change the owner.** The address comes from the first owner and the first
  key, so an app can't find the vault by the new owner. The web app remembers it in your browser, and opens any vault by
  its address. `isVault` on the factory tells whether an address is a real vault.
- **The page needs both accounts for this.** Connect the new one with **Let this page use another account**.

## Cost

Gas of the whole transaction, on a local chain with Sepolia's rules (Amsterdam) and Pimlico's open-source bundler:

| Algorithm | Create a vault | One payment | Change to it |
|---|---|---|---|
| ML-DSA-44 | 5.3 million | 1,592,216 | 5.9 to 7.2 million |
| ML-DSA-65 | 8.9 million | 2,730,904 | 9.8 to 11.1 million |
| SLH-DSA-SHA2-128s | 0.7 million | about 1.0 million | 1.2 to 3.2 million |
| Falcon-512 | 1.3 million | about 0.7 million | 1.7 to 2.9 million |

A change also pays for the check of the old key, so it costs more from ML-DSA. Deriving an ML-DSA-65 key alone takes 8.1
million. **A change of the owner costs about as much as a payment.** In version 2, a vault took 6.5 million to create,
because each one was a full copy of the code.

## How it is built

```mermaid
flowchart LR
    F[PQVaultFactoryV3] -->|creates| P[Vault, a small proxy]
    P -->|runs the code of| V[PQVaultV3]
    V -->|derives a key| K[PQKeys]
    V -->|asks about a signature| S[The four live verifiers]
```

| Contract | Job |
|---|---|
| [`PQKeys`](../contracts/src/v3/PQKeys.sol) | Derives the verifier's form of a key. It has no state |
| [`VaultMessages`](../contracts/src/v3/VaultMessages.sol) | Builds the messages |
| [`PQVaultV3`](../contracts/src/v3/PQVaultV3.sol) | The vault's code, deployed once |
| [`PQVaultFactoryV3`](../contracts/src/v3/PQVaultFactoryV3.sol) | Creates the vaults, and lists the verifiers |

- **`PQKeys` contains no cryptography of our own.** Its steps are those of `register` in solidity-pqc, and it calls
  ZKNox's transforms and SHAKE unchanged. solidity-pqc has nothing for ML-DSA-65, which takes the same steps with other
  dimensions.
- **Each vault is a minimal proxy ([ERC-1167](https://eips.ethereum.org/EIPS/eip-1167)).** Its target is part of its
  code, so nobody can upgrade it. Full copies would have cost 14 to 22 million gas each.
- **The library measures the verifier's gas once, not for each payment.** A bundler finds a gas limit by validating an
  operation about ten times inside one call, and with a real signature that can exceed the limit of a transaction. So the
  library sends it a sample that the vault refuses at once, and adds the measured gas of the algorithm to the bundler's
  answer. It does the same for versions 1 and 2.
- **OpenZeppelin stays at 5.1.0,** the copy that versions 1 and 2 share. 5.7.0 is the current release. No advisory was
  found for the parts in use.

## Deploy

The contracts are deployed. This is how to repeat it:

```sh
scripts/deploy-v3.sh <keystore-account>
scripts/verify-source-v3.sh
```

The first command sent two transactions, which used 31,160,978 gas and cost 0.00157 test ETH. It shows the cost and asks
first. A second run skips what exists. The second command puts the source on Etherscan.

The web app asks for exactly PQ Signer 0.4.0, for version 2 as well. A newer Snap has to be on npm before the web app
that asks for it goes live.

## What was checked

| Check | Result |
|---|---|
| Keys from `PQKeys` and from ZKNox's own JavaScript tools | 1,200 random keys, 300 for each algorithm, all identical |
| Messages, compared with viem's EIP-712 code | Identical for every kind of message |
| Contract tests, with the real EntryPoint, verifiers and signatures | 23, with both sets of rules |
| The attack from M-01 | Refused |
| Library with the real bundler | One vault pays with each algorithm, changes its key five times and its owner once |
| Browser tests, with a mock wallet | Both wallets get exactly the message that the page shows |
| Deliberate bugs in the contracts | 27 of 29 caught. The other two only remove a check of a signature's length, which every verifier repeats |
| Slither | [Triaged](SLITHER.md) |
| Compiler bug SOL-2026-10 | Not affected |
| Live code on Sepolia | The three code hashes that the deployment read are those of a separate build of commit `2f42075`, checked on 30 December 2026 |

**On Sepolia,** a vault and two payments with ML-DSA-44 worked with a real MetaMask Flask and Pimlico's hosted bundler.

**Unverified there:** payments with the other three algorithms, a change of the algorithm, and a change of the owner. A
change to ML-DSA-65 needs about 11 million gas, which a hosted bundler may refuse.

## Known limits

- **PQ Signer still has `pq_signHash`,** because version 2 needs it. A dishonest website that the Snap allows could send
  the hash of a version 3 payment there. The Snap then warns that it can't see what the hash approves. Refuse such a
  window for a version 3 vault, because the page never opens one there.
- **A payment that is already signed can run in the same bundle as a change,** because the EntryPoint checks all
  operations before it runs any (the first case of L-01). Both keys approved it.
- **These findings are still open:** no recovery (H-01), verifiers that can't be retired (M-03), signatures that never
  expire (L-02), and no ERC-1271 or token receivers (I-01, I-02). Each needs yet another deployment.
