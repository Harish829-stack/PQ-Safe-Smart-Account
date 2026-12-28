# Security policy

**This is an unaudited testnet demo. Don't use it with real funds.** The ML-DSA-65 verifier is marked by its authors as
not for production, and nobody outside this project has reviewed the vault.

## Reporting a problem

Report a vulnerability in private with GitHub's
[**Report a vulnerability**](https://github.com/Harish829-stack/PQ-Safe-Smart-Account/security/advisories/new) form.
Please don't open a public issue for it. Tell us what an attacker can do, and how to reproduce it. A failing test is the
most useful report.

Never send a private key, a seed phrase or an exported Snap key, not even for a test account.

## What counts

| In scope | Report elsewhere |
|---|---|
| An operation that the vault accepts without two valid signatures over it | [ZKNoxHQ/ETHDILITHIUM](https://github.com/ZKNoxHQ/ETHDILITHIUM): the ML-DSA-65 verifier and its key script |
| A key that differs from the committed one, or a proof page that calls a false payment proven | [eth-infinitism/account-abstraction](https://github.com/eth-infinitism/account-abstraction): the EntryPoint |
| The app showing something other than what gets signed | [quantumshield-xyz/snap](https://github.com/quantumshield-xyz/snap): the Snap |
| A leaked server key, or a server route that can be abused | [MetaMask](https://github.com/MetaMask/metamask-extension/security): the wallet |

If a problem in one of those projects puts this vault at risk, we would like to know as well.

The [threat model](docs/THREAT_MODEL.md) lists the limits that are already known, such as losing a key or the short hash
in the Snap's dialog.

## Versions

Only the `main` branch is maintained. The contracts can't be changed or paused. A fix means a new factory, and the owners
of a vault move their funds themselves.
