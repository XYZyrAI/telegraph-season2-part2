#!/usr/bin/env bash
set -euo pipefail
cd ~/tg-tools/telegraph-wasm-baseline
PY=~/micromamba/envs/tg/bin/python
BASE=/mnt/c/Users/PC/.gemini/antigravity/scratch/BuildingCryptoBounties/work/telegraph-season2-part2

$PY -u "$BASE/adapters/scripts/generate_v3_datasets.py"

for I in VULNERABILITY_TRIAGE MINING_HASHPRICE_VERIFY ROUTE_ETA RETURN_POLICY_VERIFY; do
  echo ""
  echo "=== CHECK-DATA v3: $I ==="
  $PY -m float_runtime.train_adapter --intent "$I" --data "$BASE/adapters/data_v3/$I.train.jsonl" --check-data || true
done
