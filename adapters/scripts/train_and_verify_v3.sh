#!/usr/bin/env bash
set -euo pipefail
cd ~/tg-tools/telegraph-wasm-baseline
PY=~/micromamba/envs/tg/bin/python
BASE=/mnt/c/Users/PC/.gemini/antigravity/scratch/BuildingCryptoBounties/work/telegraph-season2-part2
OUT_PKG="$BASE/adapters/packages_v3"
OUT_ART="$BASE/adapters/artifacts_v3"
mkdir -p "$OUT_PKG" "$OUT_ART"

INTENTS=("$@")
if [ ${#INTENTS[@]} -eq 0 ]; then
  INTENTS=(VULNERABILITY_TRIAGE MINING_HASHPRICE_VERIFY ROUTE_ETA RETURN_POLICY_VERIFY)
fi

for I in "${INTENTS[@]}"; do
  echo ""
  echo "============================================================"
  echo "=== TRAINING ULTRA-GENTLE lora-v3: $I ==="
  echo "============================================================"
  RUN_DIR="runs_v3/$I"
  rm -rf "$RUN_DIR"

  $PY -X faulthandler -u -m float_runtime.train_adapter \
    --intent "$I" \
    --data "$BASE/adapters/data_v3/$I.train.jsonl" \
    --test-data "$BASE/adapters/data_v3/$I.unseen_eval.jsonl" \
    --batch-size 4 --grad-accum 4 --eval-batch 8 \
    --lora-rank 4 --lora-alpha 8 --lora-dropout 0.15 --weight-decay 0.05 \
    --epochs 1 --lr 1.5e-5 --loss-floor 0.05 --es-metric val_loss \
    --out "$RUN_DIR" 2>&1

  cp "$RUN_DIR/result.json" "$OUT_ART/result_${I}.json"

  echo "--- Exporting $I (v3) ---"
  $PY -u tools/minicheck/export_adapter.py \
    --peft "$RUN_DIR/adapter" \
    --manifest foundation/foundation.json \
    --class judgment --intent "$I" --max-tokens 512 \
    --out "$RUN_DIR/${I}.safetensors" 2>&1

  cp "$RUN_DIR/${I}.safetensors" "$OUT_PKG/${I}.safetensors"

  echo "--- Benchmarking $I (v3) vs Foundation on disjoint real unseen_eval ---"
  $PY -u "$BASE/adapters/scripts/benchmark_vs_foundation.py" \
    --eval-data "$BASE/adapters/data_v3/$I.unseen_eval.jsonl" \
    --peft "$RUN_DIR/adapter" \
    --out "$OUT_ART/bench_${I}.json" 2>&1
done

echo ""
echo "ALL v3 TRAINING + EXPORT + BENCHMARKS COMPLETE."
