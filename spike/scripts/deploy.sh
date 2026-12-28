#!/usr/bin/env bash
# Phase 0 deployment to Sepolia. Run by the owner, with a Foundry encrypted keystore.
# Usage: scripts/deploy.sh <keystore-account-name>
# Sends 3 transactions after showing the estimated cost and asking for confirmation.
set -euo pipefail
cd "$(dirname "$0")/.."
ACCOUNT=${1:?usage: deploy.sh <keystore-account-name>}
for f in ../.env ../.env.local; do # the later file wins
  if [ -f "$f" ]; then set -a; . "$f"; set +a; fi
done
RPC=${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}
EP=0x433709009B8330FDa32311DF1C2AFA402eD8D009
OUT=${DEPLOYMENT_FILE:-deployment.json}
[ "$(cast chain-id -r "$RPC")" = 11155111 ] || { echo "RPC is not Sepolia" >&2; exit 1; }
[ ! -e "$OUT" ] || { echo "$OUT already exists; move it away to deploy again" >&2; exit 1; }

RUNTIME=$(tr -d '\n' < ../vendor/ETHDILITHIUM/test/f1600_170.hex); RUNTIME=${RUNTIME#0x}
HELPER_INIT=0x61$(printf %04x $((${#RUNTIME}/2)))8061000b5f395ff3$RUNTIME
VERIFIER_CODE=$(jq -r .bytecode.object ../vendor/ETHDILITHIUM/out/ZKNOX_dilithium65.sol/ZKNOX_dilithium65.json)
FACTORY_CODE=$(jq -r .bytecode.object contracts/out/SpikeVault.sol/SpikeVaultFactory.json)
HELPER_HASH=0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b

# Explicit fees, so that the amount shown is a true upper bound.
PRIORITY=50000000 # 0.05 gwei
MAXFEE=$(( $(cast base-fee -r "$RPC") * 2 + PRIORITY ))
echo "About to send 3 deployment transactions on Sepolia, about 78M gas in total."
echo "They cost at most about $(cast from-wei $((MAXFEE * 86000000))) Sepolia ETH (this includes the 10% gas margin)."
read -rp "Type 'deploy' to continue: " ok; [ "$ok" = deploy ] || exit 1
read -rsp "Keystore password: " PW; echo
PWFILE=$(mktemp); chmod 600 "$PWFILE"; trap 'rm -f "$PWFILE"' EXIT; printf %s "$PW" > "$PWFILE"; unset PW
FROM=$(cast wallet address --account "$ACCOUNT" --password-file "$PWFILE")

create() { # label init-code -> sets ADDR TX GAS
  local est; est=$(cast estimate -r "$RPC" --from "$FROM" --create "$2") # the node's estimate, under live Sepolia rules
  echo "$1: node estimate $est gas"
  local r; r=$(cast send -r "$RPC" --account "$ACCOUNT" --password-file "$PWFILE" --gas-limit $((est * 11 / 10)) \
    --gas-price "$MAXFEE" --priority-gas-price "$PRIORITY" --json --create "$2")
  [ "$(jq -r .status <<<"$r")" = 0x1 ] || { echo "$1 failed: $(jq -r .transactionHash <<<"$r")" >&2; exit 1; }
  ADDR=$(cast to-check-sum-address "$(jq -r .contractAddress <<<"$r")"); TX=$(jq -r .transactionHash <<<"$r")
  GAS=$(cast to-dec "$(jq -r .gasUsed <<<"$r")"); BLOCK=$(cast to-dec "$(jq -r .blockNumber <<<"$r")")
  echo "$1: $ADDR  gas $GAS  https://sepolia.etherscan.io/tx/$TX"
}
entry() { jq -n --arg a "$ADDR" --arg t "$TX" --argjson g "$GAS" --argjson b "$BLOCK" --arg h "$(cast codehash "$ADDR" -r "$RPC")" '{address:$a,tx:$t,gasUsed:$g,block:$b,codeHash:$h}'; }

create "Keccak helper" "$HELPER_INIT"; H=$ADDR; JH=$(entry)
[ "$(jq -r .codeHash <<<"$JH")" = "$HELPER_HASH" ] || { echo "helper code hash mismatch" >&2; exit 1; }
create "ML-DSA-65 verifier" "$VERIFIER_CODE$(cast abi-encode 'c(address)' "$H" | cut -c3-)"; V=$ADDR; JV=$(entry)
create "Factory" "$FACTORY_CODE$(cast abi-encode 'c(address,address)' $EP "$V" | cut -c3-)"; JF=$(entry)
jq -n --argjson h "$JH" --argjson v "$JV" --argjson f "$JF" --arg ep $EP \
  '{chainId:11155111,entryPoint:$ep,keccakHelper:$h,mldsa65Verifier:$v,factory:$f}' > "$OUT"
echo "Wrote $OUT"
