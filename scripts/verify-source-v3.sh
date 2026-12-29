#!/usr/bin/env bash
# Publishes the source code of version 3 on Etherscan. Needs ETHERSCAN_API_KEY in .env, and deployments/sepolia-v3.json.
# Etherscan recognizes each vault as a proxy for the implementation, so the vaults need nothing of their own.
set -euo pipefail
cd "$(dirname "$0")/.."
V1=deployments/sepolia.json; V2=deployments/sepolia-v2.json; V3=deployments/sepolia-v3.json
at() { jq -re "$2" "$1"; }
for f in .env .env.local; do if [ -f "$f" ]; then set -a; . "./$f"; set +a; fi; done
: "${ETHERSCAN_API_KEY:?Put ETHERSCAN_API_KEY in .env}"; export ETHERSCAN_API_KEY
COMPILER=$(forge inspect contracts/src/v3/PQKeys.sol:PQKeys metadata --json | jq -r .compiler.version)
verify() { forge verify-contract --compiler-version "$COMPILER" --chain sepolia --watch --constructor-args "$3" "$2" "$1"; }

ENTRY_POINT=$(at $V3 .entryPoint); KEYS=$(at $V3 .pqKeys.address); FACTORY=$(at $V3 .factory.address)
verify contracts/src/v3/PQKeys.sol:PQKeys "$KEYS" "$(cast abi-encode 'c(address)' "$(at $V3 .keccakHelper)")"
verify contracts/src/v3/PQVaultFactoryV3.sol:PQVaultFactoryV3 "$FACTORY" \
  "$(cast abi-encode 'c(address,address,address,address,address,address)' "$ENTRY_POINT" "$KEYS" "$(at $V2 .mldsa44Verifier.address)" \
    "$(at $V1 .mldsa65Verifier.address)" "$(at $V2 .slhdsaVerifier.address)" "$(at $V2 .falconAdapter.address)")"
verify contracts/src/v3/PQVaultV3.sol:PQVaultV3 "$(at $V3 .vaultImplementation.address)" \
  "$(cast abi-encode 'c(address,address)' "$ENTRY_POINT" "$FACTORY")"
