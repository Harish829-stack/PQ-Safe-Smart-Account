#!/usr/bin/env bash
# Runs Slither on the code that ships: our two contracts with everything they import, and the ML-DSA-65 verifier.
# Tests are left out by working on copies. Every finding is triaged in docs/SLITHER.md.
# Needs Slither 0.11.6: pip install slither-analyzer==0.11.6 crytic-compile==0.4.2
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(slither --version)" = "0.11.6" ] || { echo "Slither 0.11.6 is required" >&2; exit 1; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT

mkdir -p "$work/ours/contracts" "$work/verifier"
cp foundry.toml "$work/ours/"; cp -r contracts/src "$work/ours/contracts/"; ln -s "$PWD/vendor" "$work/ours/vendor"
cp -r vendor/ETHDILITHIUM/{src,lib,foundry.toml} "$work/verifier/"
cp vendor/ETHDILITHIUM/remappings.txt "$work/verifier/" 2>/dev/null || true

for project in ours verifier; do
  # Slither's exit code only says that there are findings, so check for its report instead.
  (cd "$work/$project" && slither . --json report.json > log.txt 2>&1) || true
  [ -f "$work/$project/report.json" ] || { cat "$work/$project/log.txt" >&2; exit 1; }
  echo "== $project"
  node -e '
    const { results } = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))
    const count = {}
    for (const { impact, check } of results.detectors) count[`${impact.padEnd(14)} ${check}`] = (count[`${impact.padEnd(14)} ${check}`] ?? 0) + 1
    for (const [finding, n] of Object.entries(count).sort()) console.log(String(n).padStart(4), finding)
    console.log(String(results.detectors.length).padStart(4), "in total")' "$work/$project/report.json"
done
