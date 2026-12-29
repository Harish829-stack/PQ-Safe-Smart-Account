#!/usr/bin/env bash
# Deploys version 2 to Sepolia with a Foundry encrypted keystore, and records it in deployments/sepolia-v2.json.
# Version 1 stays as it is: its Keccak helper and ML-DSA-65 verifier are reused, and nothing about it changes.
# If a transaction fails, run it again: contracts that exist already are skipped.
#
# Usage: scripts/deploy-v2.sh <keystore-account-name>
set -euo pipefail
cd "$(dirname "$0")/.."
ACCOUNT=${1:?usage: scripts/deploy-v2.sh <keystore-account-name>}
OVERRIDE=${SEPOLIA_RPC_URL:-}
for f in .env .env.local; do # the later file wins
  if [ -f "$f" ]; then set -a; . "./$f"; set +a; fi
done
RPC=${OVERRIDE:-${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}}
V1=deployments/sepolia.json
OUT=${DEPLOYMENT_FILE:-deployments/sepolia-v2.json}
CREATE2=0x4e59b44847b379578588920cA78FbF26c0B4956C
NAMES=(mldsa44Verifier slhdsaVerifier falconKeccakHelper falconCore falconAdapter factory)

for tool in forge cast jq; do command -v "$tool" > /dev/null || { echo "Install $tool first." >&2; exit 1; }; done
[ "$(cast chain-id -r "$RPC")" = 11155111 ] || { echo "The RPC URL is not Sepolia." >&2; exit 1; }
[ "$(cast code "$CREATE2" -r "$RPC")" != 0x ] || { echo "The CREATE2 deployer is missing on this chain." >&2; exit 1; }
# The record names a commit, so the build has to come from that commit.
if [ -n "$(git status --porcelain -- contracts/src contracts/script foundry.toml scripts)" ]; then
  echo "Commit the changes under contracts/, scripts/ and foundry.toml first." >&2; exit 1
fi
HELPER=$(jq -re .keccakHelper.address "$V1"); MLDSA65=$(jq -re .mldsa65Verifier.address "$V1")

echo "Building..."
BUILD_LOG=$(mktemp)
bash scripts/build.sh > "$BUILD_LOG" 2>&1 || { cat "$BUILD_LOG" >&2; exit 1; }
rm -f "$BUILD_LOG"

# Explicit fees make the amount below a true upper bound.
PRIORITY=50000000 # 0.05 gwei
MAXFEE=$(( $(cast base-fee -r "$RPC") * 2 + PRIORITY ))
# --skip-simulation makes forge take every gas limit from the node, so it follows Sepolia's live rules.
script() { # send? arguments...
  local send=$1; shift
  forge script contracts/script/DeployV2.s.sol --sig 'run(address,address,bool)' "$HELPER" "$MLDSA65" "$send" \
    --rpc-url "$RPC" --hardfork amsterdam --with-gas-price "$MAXFEE" --priority-gas-price "$PRIORITY" \
    --gas-estimate-multiplier 110 "$@"
}
# The six addresses, in the order of NAMES.
ADDRESSES=$(script false --json | jq -rs '[.[] | select(.returns?)][0].returns | to_entries[0].value.value' | grep -oE '0x[0-9a-fA-F]{40}')
A=(); while read -r a; do A+=("$a"); done <<< "$ADDRESSES"
[ "${#A[@]}" = 6 ] || { echo "Could not compute the addresses." >&2; exit 1; }

# Measured on a local chain with Sepolia's rules, plus a margin.
COST=(41000000 33000000 43000000 32000000 2000000 11000000); GAS=0; TODO=0
echo; echo "Version 2 on Sepolia:"
for i in "${!NAMES[@]}"; do
  if [ "$(cast code "${A[$i]}" -r "$RPC")" = 0x ]; then state="to deploy"; GAS=$((GAS + COST[i])); TODO=$((TODO + 1)); else state="exists"; fi
  printf '  %-20s %s  %s\n' "${NAMES[$i]}" "${A[$i]}" "$state"
done

if [ "$TODO" -gt 0 ]; then
  read -rsp "Keystore password: " PW; echo
  PWFILE=$(mktemp); chmod 600 "$PWFILE"; trap 'rm -f "$PWFILE"' EXIT; printf %s "$PW" > "$PWFILE"; unset PW
  SENDER=$(cast wallet address --account "$ACCOUNT" --password-file "$PWFILE")
  NEED=$(echo "$MAXFEE * $GAS" | bc); HAVE=$(cast balance "$SENDER" -r "$RPC")
  echo "Checking the deployment without sending anything..."
  script true --sender "$SENDER" > /dev/null
  echo "Ready to send $TODO transactions from $SENDER, which has $(cast from-wei "$HAVE") Sepolia ETH."
  echo "This costs at most about $(cast from-wei "$NEED") Sepolia ETH."
  [ "$(echo "$HAVE >= $NEED" | bc)" = 1 ] || { echo "Get more Sepolia ETH for this account first." >&2; exit 1; }
  read -rp "Type 'deploy' to continue: " ok; [ "$ok" = deploy ] || exit 1
  script true --account "$ACCOUNT" --password-file "$PWFILE" --sender "$SENDER" --broadcast --skip-simulation --slow
fi

# Record what is on the chain now. Transactions of earlier runs stay in the record.
RUN=broadcast/DeployV2.s.sol/11155111/run-latest.json
[ -f "$OUT" ] || echo '{}' > "$OUT"
NEW=$(jq --arg commit "$(git rev-parse HEAD)" --arg h "$HELPER" --arg v "$MLDSA65" --argjson c "$(forge config --json | jq '{solc:.solc,viaIR:.via_ir,optimizerRuns:.optimizer_runs,evmVersion:.evm_version}')" \
  '. + {chainId:11155111,entryPoint:"0x433709009B8330FDa32311DF1C2AFA402eD8D009",keccakHelper:$h,mldsa65Verifier:$v,commit:$commit,compiler:$c}' "$OUT")
for i in "${!NAMES[@]}"; do
  a=$(cast to-check-sum-address "${A[$i]}"); hash=$(cast codehash "$a" -r "$RPC")
  [ "$(cast code "$a" -r "$RPC")" != 0x ] || { echo "${NAMES[$i]} is missing. Run this again." >&2; exit 1; }
  tx=null
  if [ "$TODO" -gt 0 ]; then
    tx=$(jq -c --arg a "$a" '[.transactions[] | select((.contractAddress // "" | ascii_downcase) == ($a | ascii_downcase)) | .hash][0]' "$RUN")
  fi
  block=null
  if [ "$tx" != null ]; then block=$(cast receipt "$(jq -r . <<<"$tx")" blockNumber -r "$RPC"); fi
  NEW=$(jq --argjson b "$block" --arg n "${NAMES[$i]}" --arg a "$a" --arg h "$hash" --argjson t "$tx" \
    '.[$n] = {address:$a,codeHash:$h,tx:($t // .[$n].tx),block:($b // .[$n].block)}' <<<"$NEW")
done
printf '%s\n' "$NEW" > "$OUT"
echo; echo "Recorded in $OUT:"
jq . "$OUT"
