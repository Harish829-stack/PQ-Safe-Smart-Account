# Phase 4 evidence: a genuine payment passes, and tampered data fails

Run on 28 December 2026 against live Sepolia. Everything here only reads the chain. Repeat it with
`pnpm verify:tx <transaction hash>`.

The payment is the first one made through the app with a real MetaMask wallet and the QuantumShield Snap:
[0xddf54224…9463cb](https://sepolia.etherscan.io/tx/0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb).

## 1. The genuine payment passes

`pnpm verify:tx 0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb`, exit code 0:

```text
Transaction 0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb
Block 12429101, 2730904 gas in total

Operation 0xfeedae8d0aebe3a8df2e72ddb8950fa57b91ba52c02008d3d9b53018a4a5d73c
Vault     0x1FC7279694F1d11D82fe5c33837bC090d29d3520
Payment   0.0001 ETH to 0x878344AF84A404439Ea37cFB9b30DeFd7938741C
Gas       4239142 charged to the vault

PASS     1. The EntryPoint ran this operation, and it succeeded
         Operation, computed from its fields  0xfeedae8d0aebe3a8df2e72ddb8950fa57b91ba52c02008d3d9b53018a4a5d73c
         Operation in the EntryPoint’s event  0xfeedae8d0aebe3a8df2e72ddb8950fa57b91ba52c02008d3d9b53018a4a5d73c
         Result in the EntryPoint’s event     success

PASS     2. The transaction carries both signatures that the vault reported
         ECDSA signature, hashed here           0xad52ffb202b0d3bf4efaf37476940b89952b65e1d1d86238f3a7cb8ab25005da
         ECDSA signature in the vault’s event   0xad52ffb202b0d3bf4efaf37476940b89952b65e1d1d86238f3a7cb8ab25005da
         ML-DSA signature, hashed here          0x625241ba5db9e41f4b341c90b1a95c4616b00eb86e5efa9c6b18c08b08a0016c
         ML-DSA signature in the vault’s event  0x625241ba5db9e41f4b341c90b1a95c4616b00eb86e5efa9c6b18c08b08a0016c

PASS     3. The signed hash belongs to exactly this operation
         Computed from the operation’s fields  0xfeedae8d0aebe3a8df2e72ddb8950fa57b91ba52c02008d3d9b53018a4a5d73c
         In the vault’s event                  0xfeedae8d0aebe3a8df2e72ddb8950fa57b91ba52c02008d3d9b53018a4a5d73c

PASS     4. The ML-DSA key is the one that this vault was created with
         Public key from the vault’s creation, expanded and hashed here  0x1d6b18b470d4b4192623f6e8f7de9f28398434355bc6aa10eb5ec4b6f3438835
         Key in the transaction, hashed here                             0x1d6b18b470d4b4192623f6e8f7de9f28398434355bc6aa10eb5ec4b6f3438835
         Key fingerprint that the vault stores                           0x1d6b18b470d4b4192623f6e8f7de9f28398434355bc6aa10eb5ec4b6f3438835

PASS     5. The ML-DSA-65 signature is valid in a library that shares no code with the contracts
         Library      @noble/post-quantum
         Signed hash  0xfeedae8d0aebe3a8df2e72ddb8950fa57b91ba52c02008d3d9b53018a4a5d73c
         Answer       valid

PASS     6. The on-chain verifier accepts the ML-DSA-65 signature
         Verifier                         0xC0172AdfDdE513115804a6a59dA0C133DD90FeC3
         Its answer now                   0x024ad318
         Its answer to a valid signature  0x024ad318

PASS     7. The ECDSA signature is by the vault’s owner
         Signer, recovered here       0x8375c615DEdf492B1B2036c786EDBcfB0801c3cb
         Owner that the vault stores  0x8375c615DEdf492B1B2036c786EDBcfB0801c3cb

PASS     8. The known factory created the vault, and the verifier’s code is the recorded one
         Sender of the operation                0x1FC7279694F1d11D82fe5c33837bC090d29d3520
         Vault in the factory’s event           0x1FC7279694F1d11D82fe5c33837bC090d29d3520
         Verifier that the vault uses           0xC0172AdfDdE513115804a6a59dA0C133DD90FeC3
         Verifier in deployments/sepolia.json   0xC0172AdfDdE513115804a6a59dA0C133DD90FeC3
         Code of the verifier, hashed here      0x57a2363b92ece18a66366a23d0ae0e4f2acce85cd2d9492ea89f2cef15517366
         Code hash in deployments/sepolia.json  0x57a2363b92ece18a66366a23d0ae0e4f2acce85cd2d9492ea89f2cef15517366

Try to forge it: byte 2496 of the ML-DSA signature changed from 0x63 to 0x9c
PASS     The verifier accepts the real ML-DSA signature (0x024ad318)
PASS     The verifier refuses the forged ML-DSA signature (0xffffffff)
PASS     The vault accepts the valid ECDSA signature with the real ML-DSA signature (0)
PASS     The vault refuses the valid ECDSA signature with the forged ML-DSA signature (1)

PROVEN: the vault checked both signatures on-chain.
```

## 2. The same payment with one changed byte fails

`pnpm verify:tx 0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb --tamper`, exit code 1. It changes one
byte of the ML-DSA signature after the download and before the checks:

```text
Transaction 0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb
Block 12429101, 2730904 gas in total

TAMPERED INPUT: byte 1001 of the ML-DSA signature changed from 0x68 to 0x97

Operation 0xfeedae8d0aebe3a8df2e72ddb8950fa57b91ba52c02008d3d9b53018a4a5d73c
Vault     0x1FC7279694F1d11D82fe5c33837bC090d29d3520
Payment   0.0001 ETH to 0x878344AF84A404439Ea37cFB9b30DeFd7938741C
Gas       4239142 charged to the vault

PASS     1. The EntryPoint ran this operation, and it succeeded
         Operation, computed from its fields  0xfeedae8d0aebe3a8df2e72ddb8950fa57b91ba52c02008d3d9b53018a4a5d73c
         Operation in the EntryPoint’s event  0xfeedae8d0aebe3a8df2e72ddb8950fa57b91ba52c02008d3d9b53018a4a5d73c
         Result in the EntryPoint’s event     success

FAIL     2. The transaction carries both signatures that the vault reported
         ECDSA signature, hashed here           0xad52ffb202b0d3bf4efaf37476940b89952b65e1d1d86238f3a7cb8ab25005da
         ECDSA signature in the vault’s event   0xad52ffb202b0d3bf4efaf37476940b89952b65e1d1d86238f3a7cb8ab25005da
         ML-DSA signature, hashed here          0x5e50cdbf2796470a1f7b50c3bdd476d3d11aa990099cd584412de106f8515887
         ML-DSA signature in the vault’s event  0x625241ba5db9e41f4b341c90b1a95c4616b00eb86e5efa9c6b18c08b08a0016c

PASS     3. The signed hash belongs to exactly this operation
         Computed from the operation’s fields  0xfeedae8d0aebe3a8df2e72ddb8950fa57b91ba52c02008d3d9b53018a4a5d73c
         In the vault’s event                  0xfeedae8d0aebe3a8df2e72ddb8950fa57b91ba52c02008d3d9b53018a4a5d73c

PASS     4. The ML-DSA key is the one that this vault was created with
         Public key from the vault’s creation, expanded and hashed here  0x1d6b18b470d4b4192623f6e8f7de9f28398434355bc6aa10eb5ec4b6f3438835
         Key in the transaction, hashed here                             0x1d6b18b470d4b4192623f6e8f7de9f28398434355bc6aa10eb5ec4b6f3438835
         Key fingerprint that the vault stores                           0x1d6b18b470d4b4192623f6e8f7de9f28398434355bc6aa10eb5ec4b6f3438835

FAIL     5. The ML-DSA-65 signature is valid in a library that shares no code with the contracts
         Library      @noble/post-quantum
         Signed hash  0xfeedae8d0aebe3a8df2e72ddb8950fa57b91ba52c02008d3d9b53018a4a5d73c
         Answer       not valid

FAIL     6. The on-chain verifier accepts the ML-DSA-65 signature
         Verifier                         0xC0172AdfDdE513115804a6a59dA0C133DD90FeC3
         Its answer now                   0xffffffff
         Its answer to a valid signature  0x024ad318

PASS     7. The ECDSA signature is by the vault’s owner
         Signer, recovered here       0x8375c615DEdf492B1B2036c786EDBcfB0801c3cb
         Owner that the vault stores  0x8375c615DEdf492B1B2036c786EDBcfB0801c3cb

PASS     8. The known factory created the vault, and the verifier’s code is the recorded one
         Sender of the operation                0x1FC7279694F1d11D82fe5c33837bC090d29d3520
         Vault in the factory’s event           0x1FC7279694F1d11D82fe5c33837bC090d29d3520
         Verifier that the vault uses           0xC0172AdfDdE513115804a6a59dA0C133DD90FeC3
         Verifier in deployments/sepolia.json   0xC0172AdfDdE513115804a6a59dA0C133DD90FeC3
         Code of the verifier, hashed here      0x57a2363b92ece18a66366a23d0ae0e4f2acce85cd2d9492ea89f2cef15517366
         Code hash in deployments/sepolia.json  0x57a2363b92ece18a66366a23d0ae0e4f2acce85cd2d9492ea89f2cef15517366

NOT PROVEN
```

## 3. A vault from an unknown factory fails

`pnpm verify:tx 0x7e79e4dc49870b88cf0e0b714d0d640da542d81990d87de3478218c2887c9e65`, exit code 1. This payment was made
in Phase 0. Both of its signatures are valid, but its vault came from a throwaway factory, so the proof does not vouch for
the vault's code. The results only:

```text
PASS     1. The EntryPoint ran this operation, and it succeeded
PASS     2. The transaction carries both signatures that the vault reported
PASS     3. The signed hash belongs to exactly this operation
FAIL     4. The ML-DSA key is the one that this vault was created with
FAIL     5. The ML-DSA-65 signature is valid in a library that shares no code with the contracts
PASS     6. The on-chain verifier accepts the ML-DSA-65 signature
PASS     7. The ECDSA signature is by the vault’s owner
FAIL     8. The known factory created the vault, and the verifier’s code is the recorded one
NOT PROVEN
```

## 4. The proof page in a browser

The production build in Chromium, without a wallet, with data from live Sepolia. For the second column, the answer to
`eth_getTransactionByHash` was changed by one byte on its way to the page.

| Check | Genuine | One byte changed |
|---|---|---|
| 1. The EntryPoint ran this operation, and it succeeded | Passed | Passed |
| 2. The transaction carries both signatures that the vault reported | Passed | Failed |
| 3. The signed hash belongs to exactly this operation | Passed | Passed |
| 4. The ML-DSA key is the one that this vault was created with | Passed | Passed |
| 5. The ML-DSA-65 signature is valid in a library that shares no code with the contracts | Passed | Failed |
| 6. The on-chain verifier accepts the ML-DSA-65 signature | Passed | Failed |
| 7. The ECDSA signature is by the vault’s owner | Passed | Passed |
| 8. The known factory created the vault, and the verifier’s code is the recorded one | Passed | Passed |

- **Genuine:** "This transfer was approved by two signatures: ECDSA and ML-DSA-65, a NIST post-quantum standard. The vault checked both on-chain before moving funds. Your browser just repeated the checks. All 8 passed."
- **One byte changed:** "This page can’t confirm that a vault checked both signatures. 5 of 8 checks passed, 3 failed and 0 did not run."

"Try to forge it" on the genuine payment, answered by the live contracts:

| Asked | ECDSA signature | ML-DSA signature | Answer |
|---|---|---|---|
| The ML-DSA verifier | Not part of this call | Real | Accepted 0x024ad318 |
| The ML-DSA verifier | Not part of this call | Changed | Refused 0xffffffff |
| The vault | Valid | Real | Accepted 0 |
| The vault | Valid | Changed | Refused 1 |

## 5. A fake event from an unknown contract is rejected

Tested on a local fork of Sepolia with `contracts/test/mocks/FakeVault.sol`, a contract that emits
`HybridSignatureVerified` without checking anything:

- in `packages/signing/test/integration/proof.test.ts`, also when the fake contract gets two valid signatures
- in `apps/web/e2e/proof.spec.ts`, on the page itself

## 6. Test run in a fresh clone

Commit `99b387f`, 28 December 2026. Everything passed:

| Tests | Result |
|---|---|
| Contracts, with the current and the coming gas rules | 51 of 51 and 48 of 48 (the three gas tests run with the current rules only) |
| Signing library, unit | 168 of 168 |
| Web app, unit | 34 of 34 |
| Live contracts on a local fork, with the current and the coming gas rules | 5 of 5 and 5 of 5 |
| Bundler, gas and proof on a local fork | 12 of 12 |
| Browser, on a local fork | 32 of 32 |
