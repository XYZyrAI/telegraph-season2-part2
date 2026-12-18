#!/usr/bin/env python3
"""
Exact Unseen Evaluation Benchmark: Foundation Baseline vs Trained LoRA Evaluator Adapter.

Loads the pinned MiniCheck Foundation (foundation/training-base + foundation/head.safetensors)
and evaluates pairwise ordering accuracy (`logit[1] - logit[0]`) on a completely unseen held-out
JSONL dataset (`*.unseen_eval.jsonl`), then loads the trained PEFT LoRA adapter on top of the
exact same base and compares pairwise accuracy, win/loss/tie counts, and margin in pairs.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import torch
from peft import PeftModel
from safetensors.numpy import load_file
from transformers import AutoModelForSequenceClassification

BASELINE_KIT = Path.home() / "tg-tools" / "telegraph-wasm-baseline"


def load_eval_pairs(path: Path):
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        rows.append(
            {
                "prompt": r["prompt"],
                "reference": r.get("truth", r.get("reference", "")),
                "chosen": r["chosen"],
                "rejected": r["rejected"],
            }
        )
    return rows


def score_model(model, tok, pairs, render_with_ref, device, batch_size=8):
    model.eval()
    wins = 0
    losses = 0
    ties = 0
    diffs = []
    with torch.no_grad():
        for i in range(0, len(pairs), batch_size):
            chunk = pairs[i : i + batch_size]
            c_txt = [render_with_ref(p["prompt"], p["reference"], p["chosen"]) for p in chunk]
            r_txt = [render_with_ref(p["prompt"], p["reference"], p["rejected"]) for p in chunk]
            c_enc = tok(c_txt, truncation=True, max_length=512, padding=True, return_tensors="pt").to(device)
            r_enc = tok(r_txt, truncation=True, max_length=512, padding=True, return_tensors="pt").to(device)
            c_log = model(**c_enc).logits
            r_log = model(**r_enc).logits
            rc = (c_log[:, 1] - c_log[:, 0]).float()
            rr = (r_log[:, 1] - r_log[:, 0]).float()
            for d in (rc - rr).cpu().tolist():
                diffs.append(d)
                if d > 0:
                    wins += 1
                elif d < 0:
                    losses += 1
                else:
                    ties += 1
    n = len(pairs)
    return {
        "n": n,
        "wins": wins,
        "losses": losses,
        "ties": ties,
        "win_rate": round(wins / n, 4) if n else 0.0,
        "mean_margin": round(sum(diffs) / n, 4) if n else 0.0,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--eval-data", required=True)
    ap.add_argument("--peft", required=True)
    ap.add_argument("--kit-dir", default=str(BASELINE_KIT))
    ap.add_argument("--out", default="")
    args = ap.parse_args()

    kit_dir = Path(args.kit_dir)
    sys.path.insert(0, str(kit_dir))
    from float_runtime.train_adapter import load_foundation_tokenizer, render_with_ref, verify_training_base

    tb_dir = kit_dir / "foundation" / "training-base"
    head_path = kit_dir / "foundation" / "head.safetensors"
    verify_training_base(tb_dir)
    tok = load_foundation_tokenizer(tb_dir)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    pairs = load_eval_pairs(Path(args.eval_data))
    print(f"Loaded {len(pairs)} unseen pairs from {args.eval_data}")

    # 1. Foundation Baseline (training-base + foundation/head.safetensors)
    base_model = AutoModelForSequenceClassification.from_pretrained(
        str(tb_dir), num_labels=2, torch_dtype=torch.float32, attn_implementation="eager"
    )
    head_sd = load_file(str(head_path))
    with torch.no_grad():
        base_model.classifier.weight.copy_(torch.from_numpy(head_sd["head.weight"].T))
        base_model.classifier.bias.copy_(torch.from_numpy(head_sd["head.bias"]))
    base_model.to(device)
    base_res = score_model(base_model, tok, pairs, render_with_ref, device, batch_size=4)
    print("FOUNDATION BASELINE:", json.dumps(base_res))
    del base_model
    import gc
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    # 2. Trained LoRA Adapter
    raw_base = AutoModelForSequenceClassification.from_pretrained(
        str(tb_dir), num_labels=2, torch_dtype=torch.float32, attn_implementation="eager"
    )
    peft_model = PeftModel.from_pretrained(raw_base, args.peft).to(device)
    lora_res = score_model(peft_model, tok, pairs, render_with_ref, device, batch_size=4)
    print("TRAINED ADAPTER:    ", json.dumps(lora_res))

    margin_pairs = lora_res["wins"] - base_res["wins"]
    summary = {
        "eval_data": args.eval_data,
        "peft_dir": args.peft,
        "foundation_baseline": base_res,
        "trained_adapter": lora_res,
        "pair_improvement_over_foundation": margin_pairs,
        "clears_2_pair_replacement_margin": margin_pairs >= 2,
    }
    print("COMPARISON:", json.dumps(summary, indent=2))
    if args.out:
        Path(args.out).write_text(json.dumps(summary, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
