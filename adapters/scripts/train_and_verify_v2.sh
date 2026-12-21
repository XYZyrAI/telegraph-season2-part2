#!/usr/bin/env bash
set -euo pipefail
cd ~/tg-tools/telegraph-wasm-baseline
PY=~/micromamba/envs/tg/bin/python
BASE=/mnt/c/Users/PC/.gemini/antigravity/scratch/BuildingCryptoBounties/work/telegraph-season2-part2
ENGINE_HASH=7927d9c857e575ac21b3f2a7b6d5b2fa0d1af8f2c8dd68ef75078ff56ef9a5e8

OUT_PKG="$BASE/adapters/packages_v2"
OUT_ART="$BASE/adapters/artifacts_v2"
mkdir -p "$OUT_PKG" "$OUT_ART"

INTENTS=("$@")
if [ ${#INTENTS[@]} -eq 0 ]; then
  INTENTS=(CONTRACT_OBLIGATION_AUDIT CODE_PATCH_VERIFY ONCHAIN_TX_LOOKUP EVENT_OUTCOME_RESOLUTION FINANCIAL_DATA)
fi

for I in "${INTENTS[@]}"; do
  echo ""
  echo "============================================================"
  echo "=== TRAINING v2: $I ==="
  echo "============================================================"
  RUN_DIR="runs_v2/$I"
  rm -rf "$RUN_DIR"

  $PY -X faulthandler -u -m float_runtime.train_adapter \
    --intent "$I" \
    --data "$BASE/adapters/data_v2/$I.train.jsonl" \
    --test-data "$BASE/adapters/data_v2/$I.unseen_eval.jsonl" \
    --batch-size 4 --grad-accum 4 --eval-batch 8 \
    --lora-rank 8 --lora-alpha 16 --lora-dropout 0.15 --weight-decay 0.05 \
    --epochs 2 --lr 4e-5 --loss-floor 0.05 --es-metric val_loss \
    --out "$RUN_DIR" 2>&1

  cp "$RUN_DIR/result.json" "$OUT_ART/result_${I}.json"

  echo "--- Exporting $I ---"
  $PY -u tools/minicheck/export_adapter.py \
    --peft "$RUN_DIR/adapter" \
    --manifest foundation/foundation.json \
    --class judgment --intent "$I" --max-tokens 512 \
    --out "$RUN_DIR/${I}.safetensors" 2>&1

  cp "$RUN_DIR/${I}.safetensors" "$OUT_PKG/${I}.safetensors"

  echo "--- Benchmarking $I vs Foundation on unseen_eval ---"
  $PY -u "$BASE/adapters/scripts/benchmark_vs_foundation.py" \
    --eval-data "$BASE/adapters/data_v2/$I.unseen_eval.jsonl" \
    --peft "$RUN_DIR/adapter" \
    --out "$OUT_ART/bench_${I}.json" 2>&1

  if [ "$I" = "CONTRACT_OBLIGATION_AUDIT" ]; then
    echo "--- Running official ./adapterbuild lora --score on $I ---"
    ./adapterbuild lora \
      --intent "$I" \
      --package "$OUT_PKG/${I}.safetensors" \
      --foundation foundation/foundation.json \
      --score \
      --engine foundation/foundation_engine.wasm \
      --engine-hash "$ENGINE_HASH" | tee "$OUT_ART/adapterbuild_${I}.manifest.json"
  fi
done

echo ""
echo "ALL v2 TRAINING + EXPORT + BENCHMARKS COMPLETE."
