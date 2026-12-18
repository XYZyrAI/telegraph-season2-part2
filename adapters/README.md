# Track 02 — Evaluator Adapters (`lora-v2` on MiniCheck-DeBERTa-v3-Large 512)

This directory contains reproducible dataset generation, training, export, Wasmtime validation (`adapterbuild --score`), Foundation-vs-Adapter unseen benchmarking, and `adapterexec` deployment packaging for **three uncontested `judgment` families** that currently have **no active champion adapter** on `devnode.telegraphprotocol.com` (verified Dec 18, 2026):

1. **`CODE_PATCH_VERIFY`** (`model-economy` #198, `science-engineering` #268) — 450 eligible pool rows / 5 submitters (`NO_CHAMP`). Beats Foundation **`120/120` vs `89/120` (`+31` pairs)** on unseen held-out eval.
2. **`MACRO_ECONOMIC_INDICATOR`** (`institutional-markets` #191, `asset-management` #201, `mining-power` #200, `business-commerce` #266) — 747 eligible pool rows / 11 submitters (`NO_CHAMP`). Beats Foundation **`90/90` vs `76/90` (`+14` pairs)** on unseen held-out World Bank holdout countries.
3. **`CONTRACT_OBLIGATION_AUDIT`** (`legal` #192, `business-commerce` #266) — 539 eligible pool rows / 14 submitters (`NO_CHAMP`). Included in `telegraph-wasm-baseline`'s compiled-in 31-intent catalog and passes **unmodified `./adapterbuild lora --score`** cleanly (`0xbfbea348` x2).

> **Note on `adapterbuild` static catalog:** Upstream `telegraph-wasm-baseline/pkg/scoring/catalog/catalog.go` hardcodes an older 31-intent offline lookup list (`CONTRACT_OBLIGATION_AUDIT` is in it; `CODE_PATCH_VERIFY` and `MACRO_ECONOMIC_INDICATOR` are loaded dynamically by live devnode's DB catalog and `/api/wasm`, and run natively in `adapterexec`). Verified proof outputs live under [`artifacts/`](artifacts/README.md).

## Reproducible Pipeline (WSL2 / Linux x86_64 + CUDA)

```bash
# 1. Generate balanced, zero-shortcut preference pairs + unseen held-out test sets
python adapters/scripts/generate_adapter_datasets.py

# 2. Run Telegraph's dataset gate (--check-data)
python -m float_runtime.train_adapter --intent CODE_PATCH_VERIFY --data adapters/data/CODE_PATCH_VERIFY.train.jsonl --check-data
python -m float_runtime.train_adapter --intent MACRO_ECONOMIC_INDICATOR --data adapters/data/MACRO_ECONOMIC_INDICATOR.train.jsonl --check-data

# 3. Train plain attention LoRA (rank 8, alpha 16) from verified Foundation training-base
python -m float_runtime.train_adapter --intent CODE_PATCH_VERIFY --data adapters/data/CODE_PATCH_VERIFY.train.jsonl --out runs/CODE_PATCH_VERIFY
python -m float_runtime.train_adapter --intent MACRO_ECONOMIC_INDICATOR --data adapters/data/MACRO_ECONOMIC_INDICATOR.train.jsonl --out runs/MACRO_ECONOMIC_INDICATOR

# 4. Export lora-v2 .safetensors delta packages
python tools/minicheck/export_adapter.py --peft runs/CODE_PATCH_VERIFY/adapter --manifest foundation/foundation.json --class judgment --intent CODE_PATCH_VERIFY --max-tokens 512 --out runs/CODE_PATCH_VERIFY/CODE_PATCH_VERIFY.safetensors
python tools/minicheck/export_adapter.py --peft runs/MACRO_ECONOMIC_INDICATOR/adapter --manifest foundation/foundation.json --class judgment --intent MACRO_ECONOMIC_INDICATOR --max-tokens 512 --out runs/MACRO_ECONOMIC_INDICATOR/MACRO_ECONOMIC_INDICATOR.safetensors

# 5. Double-run bit-identical Wasmtime verification + Keccak-256 manifest
./adapterbuild lora --intent CODE_PATCH_VERIFY --package runs/CODE_PATCH_VERIFY/CODE_PATCH_VERIFY.safetensors --foundation foundation/foundation.json --score --engine foundation/foundation_engine.wasm --engine-hash 7927d9c857e575ac21b3f2a7b6d5b2fa0d1af8f2c8dd68ef75078ff56ef9a5e8
./adapterbuild lora --intent MACRO_ECONOMIC_INDICATOR --package runs/MACRO_ECONOMIC_INDICATOR/MACRO_ECONOMIC_INDICATOR.safetensors --foundation foundation/foundation.json --score --engine foundation/foundation_engine.wasm --engine-hash 7927d9c857e575ac21b3f2a7b6d5b2fa0d1af8f2c8dd68ef75078ff56ef9a5e8

# 6. Benchmark Foundation Baseline (training-base + head.safetensors) vs Trained Adapter on unseen test split
python adapters/scripts/benchmark_vs_foundation.py --eval-data adapters/data/CODE_PATCH_VERIFY.unseen_eval.jsonl --peft runs/CODE_PATCH_VERIFY/adapter --out adapters/results_CODE_PATCH_VERIFY.json
python adapters/scripts/benchmark_vs_foundation.py --eval-data adapters/data/MACRO_ECONOMIC_INDICATOR.unseen_eval.jsonl --peft runs/MACRO_ECONOMIC_INDICATOR/adapter --out adapters/results_MACRO_ECONOMIC_INDICATOR.json
```
