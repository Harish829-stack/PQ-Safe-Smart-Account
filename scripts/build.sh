#!/usr/bin/env bash
# Separate builds: each verifier with its authors' own compiler settings, and our contracts.
set -euo pipefail
cd "$(dirname "$0")/.."
forge build --root vendor/ETHDILITHIUM src/dilithium65/ZKNOX_dilithium65.sol src/dilithium44/ZKNOX_dilithium44.sol
forge build --root vendor/slh-dsa-sha2-128s-evm src/SlhDsaSha2_128sVerifier.yul
forge build --root vendor/solidity-pqc src/falcon/ZKNOX_falcon8.sol
forge build
