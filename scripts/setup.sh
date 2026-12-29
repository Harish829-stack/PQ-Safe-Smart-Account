#!/usr/bin/env bash
# Fetches the pinned sources into vendor/ and checks each commit. Never edits them.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d .git ] || git init -q -b main

fetch() { # name url ref expected-commit
  if [ ! -d "vendor/$1/.git" ]; then
    mkdir -p "vendor/$1"
    git -C "vendor/$1" init -q
    git -C "vendor/$1" remote add origin "$2"
    git -C "vendor/$1" fetch -q --depth 1 origin "$3"
    git -C "vendor/$1" checkout -q FETCH_HEAD
  fi
  local got; got=$(git -C "vendor/$1" rev-parse HEAD)
  [ "$got" = "$4" ] || { echo "vendor/$1 is at $got, expected $4" >&2; exit 1; }
  # A changed vendored source would defeat the pin.
  git -C "vendor/$1" diff --quiet HEAD -- || { echo "vendor/$1 has local changes" >&2; exit 1; }
  echo "ok $1 $got"
}

fetch ETHDILITHIUM https://github.com/ZKNoxHQ/ETHDILITHIUM.git 72ab7438351e4157c0037ba7a983f102540c13c0 72ab7438351e4157c0037ba7a983f102540c13c0
fetch InterfaceVerifier https://github.com/ZKNoxHQ/InterfaceVerifier.git e655a5f95d60c22218b28e708297ec20dc02c62e e655a5f95d60c22218b28e708297ec20dc02c62e
fetch account-abstraction https://github.com/eth-infinitism/account-abstraction.git v0.9.0 b36a1ed52ae00da6f8a4c8d50181e2877e4fa410
fetch openzeppelin-contracts https://github.com/OpenZeppelin/openzeppelin-contracts.git v5.1.0 69c8def5f222ff96f2b5beff05dfba996368aa79
fetch forge-std https://github.com/foundry-rs/forge-std.git v1.18.0 429be6ed31a005436cf769b5919680a53d3cefac
# Version 2 only: the SLH-DSA verifier, and ZKNox's Falcon-512 verifier as solidity-pqc packages it.
fetch slh-dsa-sha2-128s-evm https://github.com/ParallaxProtocol/slh-dsa-sha2-128s-evm.git 779016237669f373d9aa8976cd2062149b381b73 779016237669f373d9aa8976cd2062149b381b73
fetch solidity-pqc https://github.com/Miller-kk/solidity-pqc.git a3d7b0142f66a25c6ba1b122f2da2416a42e4d77 a3d7b0142f66a25c6ba1b122f2da2416a42e4d77
git -C vendor/ETHDILITHIUM submodule update -q --init --recursive

# ZKNox's JavaScript key tools resolve their own locked dependencies.
(cd vendor/ETHDILITHIUM/js && npm ci --silent --ignore-scripts)
# Test tooling for our contracts.
pnpm install --frozen-lockfile
