# Demo script: three minutes

## Before you start

- A vault with some Sepolia ETH, made as in the [README](../README.md#try-it). Creating one live takes too long.
- The app at <http://localhost:3000>, with **Your vault** open. MetaMask is unlocked and on Sepolia.
- A second tab with the proof page of an earlier payment, in case a block takes long.
- A terminal in the project folder.

## The script

| Time | Show | Say |
|---|---|---|
| 0:00 | **Your vault** | "Ethereum accounts are protected by one signature, ECDSA. A large quantum computer could forge it. This vault needs a second one, ML-DSA-65, which NIST standardised for that case. Both, every time." |
| 0:25 | **Send ETH**. Enter an address and 0.0001, then review | "Both signatures cover this one hash. It contains the recipient, the amount, the fee and the network." |
| 0:45 | Approve in MetaMask | "The first signature is the ordinary one, from MetaMask." |
| 0:55 | Approve in the Snap. Point at the hash | "The second comes from a separate post-quantum key inside MetaMask's Snap. It shows only the start of the hash, so I compare it with the app." |
| 1:10 | **Sending the payment** | "The app has checked both signatures and simulated the payment. Now a bundler puts it on-chain, and the contract checks both again." |
| 1:35 | **Payment sent**, then its proof page | "You don't have to believe this app. The proof page reads the transaction from Sepolia and runs eight checks here in the browser." |
| 1:55 | Scroll to **Try to forge it** | "It changed one byte of the post-quantum signature. The live contract refuses it, although the ECDSA signature is still valid." |
| 2:10 | Terminal: `pnpm verify:tx <hash> --tamper` | "The same in a terminal, with tampered input. It is not proven." |
| 2:30 | **What this does and does not protect** | "What it is not: only the vault's approval is post-quantum, not Ethereum itself and not my normal account. The verifier is unaudited, so this is a testnet demo. And if I lose either key, the vault is locked forever." |
| 2:50 | The README on GitHub | "The code, the threat model and the evidence are all here." |

## Questions you may get

| Question | Answer |
|---|---|
| What does a payment cost? | About 2.7 million gas, some 130 times a normal transfer. The key and signature are 42 KB, and that size sets the price |
| Why not only ML-DSA? | It and its on-chain verifier are young. Requiring both means that a flaw in one is not enough |
| Is it safe against quantum computers? | The vault's approval stays safe if only ECDSA breaks. Ethereum's own signatures don't have that protection yet |
| Can I use it on mainnet? | No. Nothing here is audited, and the library refuses every network except Sepolia |
| What if MetaMask or the bundler fails? | You can [run your own bundler](BUNDLER.md). Without the Snap's key, the vault is locked |

## If something goes wrong

- **The payment waits for longer than 30 seconds:** continue with the proof page in the second tab, and say so.
- **The bundler refuses it:** show the error, and explain that a hosted bundler may do that.
- Never show a recorded result as if it were live.
