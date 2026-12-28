#!/usr/bin/env bash
# Deploys the factory to Sepolia with a Foundry encrypted keystore, and records it in deployments/sepolia.json.
# The helper and the verifier in that file are reused when their code is identical to this build.
#
# Usage: scripts/deploy.sh <keystore-account-name> [--fresh]
#   --fresh  deploy a new helper and verifier as well (about 70M gas more)
set -euo pipefail
cd "$(dirname "$0")/.."
ACCOUNT=${1:?usage: scripts/deploy.sh <keystore-account-name> [--fresh]}
for f in .env .env.local; do # the later file wins
  if [ -f "$f" ]; then set -a; . "./$f"; set +a; fi
done
RPC=${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}
OUT=${DEPLOYMENT_FILE:-deployments/sepolia.json}
ZERO=0x0000000000000000000000000000000000000000

[ "$(cast chain-id -r "$RPC")" = 11155111 ] || { echo "The RPC URL is not Sepolia." >&2; exit 1; }
[ "$(jq -r '.factory.address // empty' "$OUT")" = "" ] || { echo "$OUT already has a factory. Set \"factory\" to null to deploy another." >&2; exit 1; }
# The record names a commit, so the build has to come from that commit.
if [ -n "$(git status --porcelain -- contracts/src contracts/script foundry.toml scripts)" ]; then
  echo "Commit the changes under contracts/, scripts/ and foundry.toml first." >&2; exit 1
fi

HELPER=$(jq -r .keccakHelper.address "$OUT"); VERIFIER=$(jq -r .mldsa65Verifier.address "$OUT"); FRESH=false
if [ "${2:-}" = --fresh ]; then HELPER=$ZERO; VERIFIER=$ZERO; FRESH=true; fi

bash scripts/build.sh > /dev/null

# Explicit fees make the amount below a true upper bound.
PRIORITY=50000000 # 0.05 gwei
MAXFEE=$(( $(cast base-fee -r "$RPC") * 2 + PRIORITY ))
# --skip-simulation makes forge take every gas limit from the node, so it follows Sepolia's live rules.
script() {
  forge script contracts/script/Deploy.s.sol --sig 'run(address,address)' "$HELPER" "$VERIFIER" --rpc-url "$RPC" \
    --hardfork amsterdam --with-gas-price "$MAXFEE" --priority-gas-price "$PRIORITY" --gas-estimate-multiplier 110 "$@"
}

read -rsp "Keystore password: " PW; echo
PWFILE=$(mktemp); chmod 600 "$PWFILE"; trap 'rm -f "$PWFILE"' EXIT; printf %s "$PW" > "$PWFILE"; unset PW
SENDER=$(cast wallet address --account "$ACCOUNT" --password-file "$PWFILE")
echo "Checking the deployment without sending anything..."
script --sender "$SENDER" > /dev/null
GAS=8000000; $FRESH && GAS=90000000
echo "Ready to deploy $($FRESH && echo 'the helper, the verifier and the factory' || echo 'the factory') from $SENDER."
echo "This costs at most about $(cast from-wei $((MAXFEE * GAS))) Sepolia ETH."
read -rp "Type 'deploy' to continue: " ok; [ "$ok" = deploy ] || exit 1
script --account "$ACCOUNT" --password-file "$PWFILE" --sender "$SENDER" --broadcast --skip-simulation --slow

RUN=broadcast/Deploy.s.sol/11155111/run-latest.json
entry() { # receipt-index -> {address, tx, block, gasUsed, codeHash}
  local r a; r=$(jq -c ".receipts[$1]" "$RUN"); a=$(cast to-check-sum-address "$(jq -r .contractAddress <<<"$r")")
  [ "$(jq -r .status <<<"$r")" = 0x1 ] || { echo "Transaction $(jq -r .transactionHash <<<"$r") failed." >&2; exit 1; }
  jq -n --arg a "$a" --arg t "$(jq -r .transactionHash <<<"$r")" --argjson b "$(cast to-dec "$(jq -r .blockNumber <<<"$r")")" \
    --argjson g "$(cast to-dec "$(jq -r .gasUsed <<<"$r")")" --arg h "$(cast codehash "$a" -r "$RPC")" \
    '{address:$a,tx:$t,block:$b,gasUsed:$g,codeHash:$h}'
}
NEW=$(cat "$OUT"); I=0
if $FRESH; then
  H=$(entry 0); V=$(entry 1); I=2
  NEW=$(jq --argjson h "$H" --argjson v "$V" '.keccakHelper += $h | .mldsa65Verifier += $v | .mldsa65Verifier.constructorArgs = [$h.address]' <<<"$NEW")
fi
F=$(entry $I)
NEW=$(jq --argjson f "$F" --arg commit "$(git rev-parse HEAD)" --argjson c "$(forge config --json | jq '{solc:.solc,viaIR:.via_ir,optimizerRuns:.optimizer_runs,evmVersion:.evm_version}')" \
  '.factory = $f + {constructorArgs:[.entryPoint.address,.mldsa65Verifier.address],
    source:{commit:$commit,path:"contracts/src/PQVaultFactory.sol:PQVaultFactory"},compiler:$c}' <<<"$NEW")
printf '%s\n' "$NEW" > "$OUT"
echo "Recorded in $OUT:"
jq .factory "$OUT"
