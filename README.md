# PQ-Safe-Smart-Account

A smart vault on Ethereum Sepolia. Every operation needs two signatures over the same hash, and the vault checks both
on-chain:

1. **ECDSA secp256k1**, from MetaMask.
2. **ML-DSA-65** (NIST FIPS 204), a post-quantum signature from the QuantumShield Snap.

> **Testnet only.** The ML-DSA-65 verifier is unaudited, and its authors say it is not for production. Losing either key
> locks the vault for good. Use Sepolia ETH only.

The full documentation is being written. Until then, see the [web app](apps/web), the
[signing library](packages/signing), the [security checklist](docs/SECURITY_CHECKLIST.md) and the
[deployed contracts](deployments/sepolia.json).

## Licence

[MIT](LICENSE). Third-party code is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
