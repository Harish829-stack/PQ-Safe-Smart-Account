#!/usr/bin/env bash
# Runs Pimlico's open-source bundler (Alto) on this machine, for when no hosted bundler takes the vault's operations.
# It sends real Sepolia transactions, paid by the given keystore account. See docs/BUNDLER.md.
#
# Usage: scripts/bundler.sh <keystore-account-name>
# Then set BUNDLER_URL=http://127.0.0.1:4337/rpc in .env and start the app again.
set -euo pipefail
cd "$(dirname "$0")/.."
ACCOUNT=${1:?usage: scripts/bundler.sh <keystore-account-name>}
SHELL_RPC=${SEPOLIA_RPC_URL:-}
for f in .env .env.local; do # the later file wins, and the shell wins over both
  if [ -f "$f" ]; then . "./$f"; fi
done
RPC=${SHELL_RPC:-${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}}
PORT=${BUNDLER_PORT:-4337}
ENTRY_POINT=$(jq -re .entryPoint.address deployments/sepolia.json)
ALTO=contracts/node_modules/@pimlico/alto/esm/cli/alto.js

[ -f "$ALTO" ] || { echo "Run pnpm run setup first." >&2; exit 1; }
[ "$(cast chain-id -r "$RPC")" = 11155111 ] || { echo "The RPC URL is not Sepolia." >&2; exit 1; }

# The key is only ever in the environment of this script and of Alto, never in an argument, a file or the output.
read -rsp "Keystore password: " PW; echo
KEY=$(CAST_UNSAFE_PASSWORD=$PW cast wallet decrypt-keystore "$ACCOUNT" | grep -oE '0x[0-9a-fA-F]{64}'); unset PW
ADDRESS=$(cd contracts && KEY=$KEY node -e 'import("viem/accounts").then((m) => console.log(m.privateKeyToAddress(process.env.KEY)))')

# EntryPoint v0.9 accepts handleOps only from an account without code. EIP-7702 gives MetaMask accounts code.
if [ "$(cast code "$ADDRESS" -r "$RPC")" != 0x ]; then
  echo "$ADDRESS has code (an EIP-7702 delegation), so the EntryPoint would refuse it. Use an account that was never upgraded." >&2; exit 1
fi
BALANCE=$(cast balance "$ADDRESS" -r "$RPC")
[ "$BALANCE" != 0 ] || { echo "$ADDRESS has no Sepolia ETH to pay for transactions." >&2; exit 1; }
echo "The bundler sends from $ADDRESS, which has $(cast from-wei "$BALANCE") Sepolia ETH."
echo "At its first start with this account it deploys four helper contracts, about 125 million gas. At the current base fee"
echo "that is $(cast from-wei $(($(cast base-fee -r "$RPC") * 125000000))) Sepolia ETH, plus the tip. After that it pays for each operation, and the vault pays it back."
read -rp "Type 'start' to continue: " ok; [ "$ok" = start ] || exit 1

# One account does both jobs, so nothing has to be refilled. safe-mode is off because a hybrid operation is larger than
# the ERC-7562 limits: the vault itself keeps to the opcode and storage rules (docs/SECURITY_CHECKLIST.md, line 13).
export ALTO_EXECUTOR_PRIVATE_KEYS=$KEY ALTO_UTILITY_PRIVATE_KEY=$KEY ALTO_RPC_URL=$RPC; unset KEY
exec node --import ./scripts/listen-locally.mjs "$ALTO" run \
  --entrypoints "$ENTRY_POINT" --port "$PORT" --safe-mode false --refilling-wallets false --min-executor-balance 0 \
  --block-time 12000 --block-polling-interval 2000 --log-level "${BUNDLER_LOG_LEVEL:-info}"
