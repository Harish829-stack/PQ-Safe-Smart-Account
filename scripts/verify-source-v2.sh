#!/usr/bin/env bash
# Publishes the source code of version 2 on Etherscan. Needs ETHERSCAN_API_KEY in .env, and deployments/sepolia-v2.json.
# Two contracts have no Solidity source: the Falcon Keccak helper and the SLH-DSA verifier, which is written in Yul.
set -euo pipefail
cd "$(dirname "$0")/.."
D=deployments/sepolia-v2.json
at() { jq -re "$1" "$D"; }
compiler() { forge inspect --root "$1" "$2" metadata --json | jq -r .compiler.version; } # as recorded in the build
for f in .env .env.local; do if [ -f "$f" ]; then set -a; . "./$f"; set +a; fi; done
: "${ETHERSCAN_API_KEY:?Put ETHERSCAN_API_KEY in .env}"; export ETHERSCAN_API_KEY
verify() { forge verify-contract --root "$1" --compiler-version "$(compiler "$1" "$2")" --chain sepolia --watch --constructor-args "$4" "$3" "$2"; }

A44=$(at .mldsa44Verifier.address); CORE=$(at .falconCore.address); FALCON=$(at .falconAdapter.address)
verify vendor/ETHDILITHIUM src/dilithium44/ZKNOX_dilithium44.sol:ZKNOX_dilithium44 "$A44" "$(cast abi-encode 'c(address)' "$(at .keccakHelper)")"
verify vendor/solidity-pqc src/falcon/ZKNOX_falcon8.sol:ZKNOX_falcon8 "$CORE" "$(cast abi-encode 'c(address)' "$(at .falconKeccakHelper.address)")"
verify . contracts/src/v2/Falcon512Adapter.sol:Falcon512Adapter "$FALCON" "$(cast abi-encode 'c(address)' "$CORE")"
verify . contracts/src/v2/PQVaultFactoryV2.sol:PQVaultFactoryV2 "$(at .factory.address)" \
  "$(cast abi-encode 'c(address,address,address,address,address)' "$(at .entryPoint)" "$A44" "$(at .mldsa65Verifier)" "$(at .slhdsaVerifier.address)" "$FALCON")"
