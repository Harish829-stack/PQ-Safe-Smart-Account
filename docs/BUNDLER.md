# Your own bundler

A bundler puts the vault's operation into an ordinary transaction and pays its gas. The app uses Pimlico's hosted one.
Its operations are larger than the ERC-4337 rules for bundlers allow, so a hosted bundler may refuse them one day. Then
you can run Pimlico's open-source bundler, [Alto](https://github.com/pimlicolabs/alto) 0.0.21, on your machine.

**What it can do:** delay or refuse your payments. **What it can't do:** change them or spend from the vault. The vault
still checks both signatures.

## What you need

- The project, set up as in the [README](../README.md#try-it), [Foundry](https://getfoundry.sh) v1.11.0 and `jq`.
- **A new Sepolia account that you use for nothing else**, in a Foundry keystore. Don't use your MetaMask account. If
  MetaMask has upgraded it to a smart account (EIP-7702), the EntryPoint refuses transactions from it.
- Some Sepolia ETH in it. The first start deploys four helper contracts and uses about 125 million gas, once per account.
  That is 0.13 ETH at a gas price of 1 gwei. Later it needs enough for one payment at a time, about 2.7 million gas.

```sh
cast wallet new ~/.foundry/keystores bundler   # asks for a password, prints only the address
```

## Run it

```sh
bash scripts/bundler.sh bundler
```

It asks for the password, checks the account, shows its balance and the cost, and waits until you type `start`. Leave it
running. Then add this line to `.env`, and start the app again in another terminal:

```sh
BUNDLER_URL=http://127.0.0.1:4337/rpc
```

`pnpm run app` now sends every operation to your bundler. Remove the line to go back to Pimlico.

## How it is kept safe

- The key is decrypted into the memory of the script and of Alto. It is not written to a file, printed, or visible in the
  list of processes. Other programs that run as your user could still read it, so keep little ETH there.
- Alto listens on every network interface by default. The script limits it to your own machine.
- `--safe-mode false` turns off Alto's check of the ERC-7562 rules, because the size of our operations breaks two of
  them. **Don't offer this bundler to other people:** an attacker could make it pay for operations that fail.
- Alto's own dependencies have [known advisories](DEPENDENCIES.md#pimlicos-bundler-pimlicoalto-0021). None can be reached
  from outside in this setup.

## Checked

`pnpm test:bundler` runs this script on a local fork of Sepolia. It makes a keystore account, sends a hybrid payment
through the bundler, and checks that only the local machine can reach it, that the key is never printed, and that an
account without ETH or with code is refused. On live Sepolia, only the refusal of an account without ETH was tested, so
that nothing was spent.
