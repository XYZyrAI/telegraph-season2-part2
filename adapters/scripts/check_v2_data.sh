#!/usr/bin/env bash
set -euo pipefail
cd ~/tg-tools/telegraph-wasm-baseline
PY=~/micromamba/envs/tg/bin/python
BASE=/mnt/c/Users/PC/.gemini/antigravity/scratch/BuildingCryptoBounties/work/telegraph-season2-part2

$PY -u "$BASE/adapters/scripts/generate_v2_datasets.py"

for I in CONTRACT_OBLIGATION_AUDIT CODE_PATCH_VERIFY ONCHAIN_TX_LOOKUP EVENT_OUTCOME_RESOLUTION FINANCIAL_DATA; do
  echo ""
  echo "=== CHECK-DATA: $I ==="
  $PY -m float_runtime.train_adapter --intent "$I" --data "$BASE/adapters/data_v2/$I.train.jsonl" --check-data || true
done
