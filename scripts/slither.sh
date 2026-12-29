#!/usr/bin/env bash
# Runs Slither on the code that ships: our contracts with everything they import, and ZKNox's ML-DSA and Falcon verifiers.
# It can't read the SLH-DSA verifier, which is written in Yul.
# Tests are left out by working on copies. Every finding is triaged in docs/SLITHER.md and listed in
# contracts/slither-baseline.txt. Fails when a finding appears or disappears, so that somebody has to look at it.
#
# Usage: scripts/slither.sh [--update]   --update writes the list again, after you have triaged the change
# Needs Slither 0.11.6: pip install slither-analyzer==0.11.6 crytic-compile==0.4.2
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(slither --version)" = "0.11.6" ] || { echo "Slither 0.11.6 is required" >&2; exit 1; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT

mkdir -p "$work/ours/contracts" "$work/verifier" "$work/falcon/src/falcon"
cp foundry.toml "$work/ours/"; cp -r contracts/src "$work/ours/contracts/"; ln -s "$PWD/vendor" "$work/ours/vendor"
cp -r vendor/ETHDILITHIUM/{src,lib,foundry.toml} "$work/verifier/"
cp vendor/ETHDILITHIUM/remappings.txt "$work/verifier/" 2>/dev/null || true
cp vendor/solidity-pqc/src/falcon/ZKNOX_*.sol "$work/falcon/src/falcon/" # not Falcon512Verifier.sol, which we don't use
grep -v '^compilation_restrictions' vendor/solidity-pqc/foundry.toml > "$work/falcon/foundry.toml" # names a file we left out

BASELINE=contracts/slither-baseline.txt
for project in ours verifier falcon; do
  # Slither's exit code only says that there are findings, so check for its report instead.
  (cd "$work/$project" && slither . --json report.json > log.txt 2>&1) || true
  [ -f "$work/$project/report.json" ] || { cat "$work/$project/log.txt" >&2; exit 1; }
  echo "== $project"
  # Informational findings are counted. The others are listed with the function they are in.
  node -e '
    const { results } = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))
    const count = {}
    for (const { impact, check, elements } of results.detectors) {
      const [{ name, type_specific_fields: { parent } = {} } = {}] = elements
      const where = impact === "Informational" ? "" : `  ${parent ? `${parent.name}.` : ""}${name}`
      const finding = `${impact.padEnd(14)} ${check}${where}`
      count[finding] = (count[finding] ?? 0) + 1
    }
    for (const [finding, n] of Object.entries(count).sort()) console.log(String(n).padStart(4), finding)
    console.log(String(results.detectors.length).padStart(4), "in total")' "$work/$project/report.json"
done > "$work/findings.txt"

cat "$work/findings.txt"
if [ "${1:-}" = --update ]; then cp "$work/findings.txt" "$BASELINE"; exit; fi
diff -u "$BASELINE" "$work/findings.txt" || { echo "The findings changed. Triage them in docs/SLITHER.md, then run scripts/slither.sh --update." >&2; exit 1; }
echo "All findings are the triaged ones."
