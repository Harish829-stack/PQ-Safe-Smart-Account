#!/usr/bin/env bash
# SOL-2026-10: the optimizer step UnusedStoreEliminator ("S") can remove a memory write that is still needed. It affects
# solc 0.8.13 to 0.9.0, so every compiler we could use. This rebuilds the shipped contracts without that step and shows
# what the step removed. See docs/SECURITY_CHECKLIST.md.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT

check() { # dir steps contract...
  local dir=$1 steps=$2; shift 2
  for profile in default_steps without_s; do
    [ "$profile" = without_s ] && steps=${steps/LSsTF/LsTF}
    printf '\n[profile.%s.optimizer_details]\nyul = true\n[profile.%s.optimizer_details.yulDetails]\nstackAllocation = true\noptimizerSteps = "%s"\n' \
      "$profile" "$profile" "$steps" >> "$dir/foundry.toml"
  done
  (
    cd "$dir"
    for name in "$@"; do
      local file; file=$(find . -path ./vendor -prune -o -path ./lib -prune -o -name "$name.sol" -print)
      for profile in default default_steps without_s; do
        FOUNDRY_PROFILE=$profile forge inspect -o "out-$profile" "$file:$name" irOptimized |
          perl -0pe 's{///.*}{}g; s{/\*.*?\*/}{}gs; s{data ".metadata".*}{}g; s{\n\s*(?=\n)}{}g' > "$name.$profile.yul"
      done
      # Shows that the spelled-out steps are the compiler's own, so that the comparison means something.
      cmp -s "$name.default.yul" "$name.default_steps.yul" || { echo "$name: these are not the default steps" >&2; exit 1; }
      echo "== $name: writes that the step removed"
      { diff "$name.default.yul" "$name.without_s.yul" || true; } | grep '^[<>]' || echo "none"
    done
  )
}

mkdir -p "$work/ours/contracts" "$work/ours/vendor/ETHDILITHIUM" "$work/verifier"
cp foundry.toml "$work/ours/"; cp -r contracts/src "$work/ours/contracts/"
# solc reads no source file through a link that leads out of the project, unless a remapping names it.
for v in vendor/*; do [ "$v" = vendor/ETHDILITHIUM ] || ln -s "$PWD/$v" "$work/ours/$v"; done
cp -r vendor/ETHDILITHIUM/src "$work/ours/vendor/ETHDILITHIUM/"
cp -r vendor/ETHDILITHIUM/{src,lib,foundry.toml} "$work/verifier/"

# The default steps of solc 0.8.39 and 0.8.30, from libsolidity/interface/OptimiserSettings.h.
check "$work/ours" "dfDvulfnTUtnIfxa[r]EscLMVcul [j]Trpeulxa[r]cLvifMCTUca[r]LSsTFOtfDnca[r]IulcscCTUtvifMx[scCTUt] TOntnfDIulvifMjmul[jul] VcTOcul jmul:fDnTOcmuO" PQVault PQVaultFactory PQVaultV2 PQVaultFactoryV2 Falcon512Adapter PQKeys PQVaultV3 PQVaultFactoryV3
sed -i.bak '/^\[profile.steps_default/,/^optimizerSteps/d; /^\[profile.nolse/,/^optimizerSteps/d' "$work/verifier/foundry.toml"
check "$work/verifier" "dhfoDgvulfnTUtnIfxa[r]EscLMVcul [j]Trpeulxa[r]cLgvifMCTUca[r]LSsTFOtfDnca[r]IulcscCTUtgvifMx[scCTUt] TOntnfDIulgvifMjmul[jul] VcTOcul jmul:fDnTOcmuO" ZKNOX_dilithium65 ZKNOX_dilithium44
