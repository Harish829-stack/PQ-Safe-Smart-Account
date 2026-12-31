# Demo script: three minutes

The first half needs no wallet and suits everybody. The second half shows a live payment.

## Before you start

- The app's overview, at <http://localhost:3000> or on the public site.
- A vault with some Sepolia ETH, made as in the [README](../README.md#try-it), in a second tab. Creating one live takes
  too long, because it needs three approvals and two blocks. MetaMask Flask is unlocked and on Sepolia.
- A third tab with the proof page of an earlier payment, in case a block takes long.
- For engineers: a terminal in the project folder.
- If the client wants to try it too, send them [the three steps](https://pq-safe-smart-account-web.netlify.app/#try-it)
  before the meeting, and help them with Flask.

## The script

| Time | Show | Say |
|---|---|---|
| 0:00 | **Overview** | "One signature protects a crypto account today. A large quantum computer could forge it." |
| 0:10 | Click **Run the attack** | "The ordinary account asks for nothing else, so the money would be gone. Our vault asks for a second signature, and its contract on Sepolia just refused. Pick any square: every row below is a contract's own answer, with its block." |
| 0:30 | **Four post-quantum algorithms** | "One vault has paid with all four, and kept its address at every change." |
| 0:50 | **Today's signatures have an end date** | "This is why it matters now. NIST deprecates ECDSA and RSA after 2030, and disallows them after 2035." |
| 1:20 | **Vault**, then **Send 0.001 ETH**. **Use my MetaMask account** fills in the recipient | "Now a real payment on the test network, with one click." |
| 1:35 | Approve in MetaMask, then in PQ Signer. The windows open one after the other | "The first signature is the ordinary one. The second comes from a post-quantum key. Both windows show the amount and the recipient, not just a hash." |
| 2:00 | **0.001 ETH sent**, then **See the proof** | "You don't have to believe this app. The browser has just read the transaction from Sepolia and repeated eight checks." |
| 2:25 | **Change one byte and ask again**, or click a square | "One changed byte, and the live contracts refuse it. You see who was asked, the raw answer and the block." |
| 2:40 | **Security and limits** | "What it is not: only the vault's approval is post-quantum, not Ethereum itself and not my normal account. Nothing here is audited, so this is a testnet demo. And if I lose either key, the vault is locked." |

**For a client who wants to try it without installing anything,** open **PQ Signer**, then **Create the key** and **Sign the
message**. Click a square of the signature to change one bit. The browser refuses it, and so does the verifier on
Sepolia, except for Falcon-1024, which has none there. The key is real, but only the page knows it, and no vault uses it.

For engineers, open **Contracts behind this vault** and **Everything that both keys sign**, or run `pnpm verify:tx <hash> --tamper` in the terminal.

## Questions you may get

| Question | Answer |
|---|---|
| Is the attack on the overview real? | The answers are. Under **Repeat it without this website** is a command that asks the vault from your own terminal, with the same byte. Nobody can forge ECDSA today, so the test uses the valid ECDSA signature of a real payment and changes the post-quantum one. The live vault then refuses it. The ordinary account is a comparison: the browser checks that the ECDSA signature is valid, which is all that such an account asks for |
| Does NIST's date apply to Ethereum? | Not by law. [NIST IR 8547](https://csrc.nist.gov/pubs/ir/8547/final), final since October 2026, covers NIST's standards and US federal systems. But Ethereum's accounts use ECDSA too, and the same attack breaks it |
| What does a payment cost? | 0.7 to 2.7 million gas, some 30 to 130 times a normal transfer. The key and signature travel with the payment, and their size sets most of the price |
| Why not only a post-quantum signature? | These algorithms and their on-chain verifiers are young. Requiring both signatures means that a flaw in one is not enough |
| Is it safe against quantum computers? | The vault's approval stays safe if only ECDSA breaks. Ethereum's own signatures don't have that protection yet |
| Why do I need MetaMask Flask? | Regular MetaMask runs only Snaps that MetaMask has allowed, and ours is not on that list. Flask is for developers, and MetaMask advises against giving it to ordinary users. So use it for this demo only, in a separate Chrome profile with a new wallet |
| Can I use it on mainnet? | No. Nothing here is audited, and the library refuses every network except Sepolia |
| What if MetaMask or the bundler fails? | You can [run your own bundler](BUNDLER.md). Without either key, the vault is locked |

## If something goes wrong

- **The payment waits for longer than 30 seconds:** continue with the proof page in the third tab, and say so.
- **The bundler refuses it or is not answering:** the page says so, and that the vault is not affected. Look at the dot next to
  **Sepolia** before you start: it is green when the node and the bundler both answer.
- **The attack shows an error:** the Sepolia node did not answer. Click again. The page never shows a stored result.
- Never show a recorded result as if it were live.
