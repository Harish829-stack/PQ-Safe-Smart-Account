#!/usr/bin/env bash
# Two separate builds: ZKNox's verifier with its own pinned compiler, and our contracts.
set -euo pipefail
cd "$(dirname "$0")/../.."
forge build --root vendor/ETHDILITHIUM src/dilithium65/ZKNOX_dilithium65.sol
forge build --root spike/contracts
