#!/usr/bin/env bash
# Publishes the source code of the deployed contracts on Etherscan. Needs ETHERSCAN_API_KEY in .env.
# The Keccak helper has no Solidity source: it is checked by its code hash, which the verifier enforces.
#
# Usage: scripts/verify-source.sh [vault-address]
# Verifies the ML-DSA-65 verifier and the factory, and one vault if its address is given.
set -euo pipefail
cd "$(dirname "$0")/.."
D=deployments/sepolia.json
at() { jq -re "$1" "$D"; }
VERIFIER_SOURCE=src/dilithium65/ZKNOX_dilithium65.sol:ZKNOX_dilithium65
FACTORY_SOURCE=contracts/src/PQVaultFactory.sol:PQVaultFactory
VAULT_SOURCE=contracts/src/PQVault.sol:PQVault

compiler() { forge inspect --root "$1" "$2" metadata --json | jq -r .compiler.version; } # as recorded in the build

for f in .env .env.local; do if [ -f "$f" ]; then set -a; . "./$f"; set +a; fi; done
: "${ETHERSCAN_API_KEY:?Put ETHERSCAN_API_KEY in .env}"; export ETHERSCAN_API_KEY
RPC=${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}
HELPER=$(at .keccakHelper.address); VERIFIER=$(at .mldsa65Verifier.address); FACTORY=$(at .factory.address); EP=$(at .entryPoint.address)
verify() { forge verify-contract --root "$1" --compiler-version "$(compiler "$1" "$2")" --chain sepolia --watch --constructor-args "$4" "$3" "$2"; }

verify vendor/ETHDILITHIUM "$VERIFIER_SOURCE" "$VERIFIER" "$(cast abi-encode 'c(address)' "$HELPER")"
verify . "$FACTORY_SOURCE" "$FACTORY" "$(cast abi-encode 'c(address,address)' "$EP" "$VERIFIER")"
if [ -n "${1:-}" ]; then
  OWNER=$(cast call -r "$RPC" "$1" 'ecdsaOwner()(address)'); KEY=$(cast call -r "$RPC" "$1" 'pqKeyId()(bytes32)')
  verify . "$VAULT_SOURCE" "$1" "$(cast abi-encode 'c(address,address,bytes32,address)' "$EP" "$OWNER" "$KEY" "$VERIFIER")"
fi
