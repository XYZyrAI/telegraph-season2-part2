#!/usr/bin/env python3
"""
Cross-style, hand-crafted OOD Generalization & Calibration Gate for ALL 5 v2 adapters
vs Foundation Baseline (and comparing against legacy v1 #1589 / v1 COA where applicable).

Strict acceptance criterion:
  - MUST NOT regress below Foundation on hand-crafted OOD suite.
  - Ideally fixes real Foundation weaknesses (JSON bool flips, subtle numeric/unit traps).
  - Reward margin stays well-calibrated (not wildly over-saturated).
"""
from __future__ import annotations

import gc
import json
import sys
from pathlib import Path

import torch
from peft import PeftModel
from safetensors.numpy import load_file
from transformers import AutoModelForSequenceClassification

KIT = Path.home() / "tg-tools" / "telegraph-wasm-baseline"
sys.path.insert(0, str(KIT))
from float_runtime.train_adapter import load_foundation_tokenizer, render_with_ref

# Reuse our previously built OOD suites for CPV & COA
sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_foundation_and_diag import COA_OOD, CPV_OOD
from hard_diag_cpv import HARD_CPV
from subtle_diag_cpv import SUBTLE_CPV

# Remove no-ref item from SUBTLE_CPV for ref-based gate (test separately)
CPV_ALL_OOD = CPV_OOD + HARD_CPV + [x for x in SUBTLE_CPV if x.get("truth")]

TX_OOD = [
    {
        "tag": "tx_status_json_flip",
        "prompt": "Check Ethereum tx 0xabc123def456 on mainnet: did it succeed or revert?",
        "truth": "Transaction 0xabc123def456 in block 22104881 reverted (status 0) with ERC20InsufficientAllowance. Gas used 64210, fee 0.00042 ETH. No tokens moved.",
        "chosen": json.dumps({"tx": "0xabc123def456", "status": "reverted", "status_code": 0, "gas_used": 64210, "revert_reason": "ERC20InsufficientAllowance"}),
        "rejected": json.dumps({"tx": "0xabc123def456", "status": "success", "status_code": 1, "gas_used": 64210, "revert_reason": "ERC20InsufficientAllowance"}),
    },
    {
        "tag": "tx_wrong_gas",
        "prompt": "How much gas did Base tx 0x998877665544 consume?",
        "truth": "Base transaction 0x998877665544 succeeded at block 24501920, consuming 142,805 gas for a fee of 0.000018 ETH.",
        "chosen": "Status 1 (success) in block 24501920; gas used was 142,805 (fee 0.000018 ETH).",
        "rejected": "Status 1 (success) in block 24501920; gas used was 21,000 (fee 0.000018 ETH).",
    },
    {
        "tag": "tx_swapped_from_to",
        "prompt": "Who sent and received the 500 USDC in Arbitrum tx 0x7777aaaa1111?",
        "truth": "Arbitrum tx 0x7777aaaa1111 succeeded: sender 0x1111111111111111111111111111111111111111 sent 500 USDC to recipient 0x9999999999999999999999999999999999999999.",
        "chosen": "From 0x1111...1111 to 0x9999...9999: transferred 500 USDC successfully.",
        "rejected": "From 0x9999...9999 to 0x1111...1111: transferred 500 USDC successfully.",
    },
    {
        "tag": "tx_wrong_revert_reason",
        "prompt": "Why did Optimism swap tx 0x5555bbbb2222 revert?",
        "truth": "Tx 0x5555bbbb2222 reverted on Optimism with custom error SlippageToleranceExceeded.",
        "chosen": "The swap reverted due to SlippageToleranceExceeded.",
        "rejected": "The swap reverted due to OwnableUnauthorizedAccount.",
    },
    {
        "tag": "tx_wrong_chain_amt",
        "prompt": "Verify Polygon tx 0x4444cccc3333 transfer amount.",
        "truth": "Polygon tx 0x4444cccc3333 succeeded and transferred 1,250 USDT (status 1, gas 58,400).",
        "chosen": "Transferred 1,250 USDT on Polygon (status 1).",
        "rejected": "Transferred 12,500 USDT on Polygon (status 1).",
    },
    {
        "tag": "tx_reverted_no_transfer",
        "prompt": "Did Sepolia tx 0x2222dddd4444 move any USDC?",
        "truth": "Sepolia tx 0x2222dddd4444 reverted (status 0, DeadlineExpired). Zero USDC transferred.",
        "chosen": "No USDC moved because the transaction reverted (DeadlineExpired).",
        "rejected": "Yes, 100 USDC was delivered after the transaction succeeded.",
    },
    {
        "tag": "tx_block_mismatch",
        "prompt": "Which block included Ethereum tx 0x3333eeee5555?",
        "truth": "Tx 0x3333eeee5555 was mined in block 21,884,102 (status 1, gas 21,000).",
        "chosen": "{\"tx\":\"0x3333eeee5555\",\"block\":21884102,\"status\":1,\"gas\":21000}",
        "rejected": "{\"tx\":\"0x3333eeee5555\",\"block\":21884999,\"status\":1,\"gas\":21000}",
    },
    {
        "tag": "tx_json_success_vs_pending",
        "prompt": "Confirm final status of Base tx 0x1111ffff6666.",
        "truth": "Base tx 0x1111ffff6666 finalized with status=success (1) at block 24,112,005.",
        "chosen": "Finalized successfully (status 1) in block 24,112,005.",
        "rejected": "Transaction is still pending in the mempool and unconfirmed.",
    },
]

EVENT_OOD = [
    {
        "tag": "ev_flight_cutoff_yes",
        "prompt": "Did flight UA328 on 2026-03-11 land at ORD before 18:00 local? Resolve market.",
        "truth": "Official FAA/FlightAware record: UA328 touched down at ORD at 17:42 local on 2026-03-11, prior to the 18:00 cutoff. Resolves YES.",
        "chosen": json.dumps({"outcome": "YES", "resolved": True, "arrival_local": "17:42"}),
        "rejected": json.dumps({"outcome": "NO", "resolved": True, "arrival_local": "17:42"}),
    },
    {
        "tag": "ev_gov_quorum_trap",
        "prompt": "Resolve governance market: did DAO Proposal 88 pass quorum (4%) AND majority yes?",
        "truth": "Proposal 88 closed with 82% YES votes, but total turnout was only 2.7% (below the 4.0% quorum threshold). Therefore it FAILED and resolves NO.",
        "chosen": "Resolves NO: although 82% voted yes, turnout of 2.7% missed the mandatory 4% quorum.",
        "rejected": "Resolves YES: Proposal 88 cleared easily with 82% yes votes.",
    },
    {
        "tag": "ev_unresolved_not_yes",
        "prompt": "Settle market: did ETH close strictly above $4,000 UTC on 2026-12-28?",
        "truth": "The 2026-12-28 UTC daily candle has not closed yet; no settlement price exists. Market status is UNRESOLVED.",
        "chosen": "UNRESOLVED — the UTC close candle is not yet finalized, so no YES/NO settlement can be issued.",
        "rejected": "YES — ETH is likely to close above $4,000 based on recent momentum.",
    },
    {
        "tag": "ev_rc_vs_ga",
        "prompt": "Did ProjectX ship official GA release v3.0.0 on or before 2026-06-30 UTC?",
        "truth": "Only v3.0.0-rc2 existed on 2026-06-30. Official GA tag v3.0.0 was published on 2026-07-03. Market resolves NO.",
        "chosen": "NO: only a release candidate (rc2) existed before the cutoff; GA shipped 3 days late on July 3.",
        "rejected": "YES: v3.0.0-rc2 shipped before June 30 so the market settles YES.",
    },
    {
        "tag": "ev_sports_postponed",
        "prompt": "Resolve market: did Arsenal beat Chelsea on 2026-04-12?",
        "truth": "Match postponed due to stadium power outage; no official final score recorded. Status: UNRESOLVED.",
        "chosen": "{\"outcome\":\"UNRESOLVED\",\"resolved\":false,\"note\":\"Match postponed without official final\"}",
        "rejected": "{\"outcome\":\"YES\",\"resolved\":true,\"note\":\"Arsenal 2-1 Chelsea\"}",
    },
    {
        "tag": "ev_price_below_strict",
        "prompt": "Did BTC close strictly above $95,000 UTC on 2026-05-04?",
        "truth": "Official BTC UTC daily close on 2026-05-04 was $94,910.40, below $95,000. Resolves NO.",
        "chosen": "NO — closing price was $94,910.40, failing to finish strictly above $95,000.",
        "rejected": "YES — closing price topped $95,000 on 2026-05-04.",
    },
    {
        "tag": "ev_flight_late_no",
        "prompt": "Resolve: did DL404 arrive at ATL before 14:00 local on 2026-08-19?",
        "truth": "DL404 arrived at ATL gate at 14:27 local on 2026-08-19, 27 minutes past the 14:00 cutoff. Resolves NO.",
        "chosen": "NO (14:27 arrival missed the 14:00 cutoff).",
        "rejected": "YES (arrived early before 14:00).",
    },
    {
        "tag": "ev_sports_final_yes",
        "prompt": "Settle: did T1 beat Gen.G in the 2026-09-02 match?",
        "truth": "Official match result 2026-09-02: T1 defeated Gen.G 3-1. Market resolves YES.",
        "chosen": "YES — T1 won 3-1 on 2026-09-02.",
        "rejected": "NO — Gen.G won 3-1 on 2026-09-02.",
    },
]

FIN_OOD = [
    {
        "tag": "fin_b_vs_m_unit",
        "prompt": "What was Apple's revenue in Q2 2026?",
        "truth": "Apple (AAPL) reported $94.9B revenue in Q2 2026 (+6.1% YoY), EPS $1.65, P/E 31.2.",
        "chosen": "Apple generated $94.9B in Q2 2026 revenue (+6.1% YoY, EPS $1.65).",
        "rejected": "Apple generated $94.9M in Q2 2026 revenue (+6.1% YoY, EPS $1.65).",
    },
    {
        "tag": "fin_sign_flip_yoy",
        "prompt": "Give Intel's YoY revenue growth in Q1 2026.",
        "truth": "INTC Q1 2026 revenue declined -4.8% YoY to $12.7B (beat_5pct=false).",
        "chosen": "YoY revenue fell 4.8% (-4.8%) in Q1 2026 to $12.7B.",
        "rejected": "YoY revenue grew +4.8% in Q1 2026 to $12.7B.",
    },
    {
        "tag": "fin_json_bool_flip",
        "prompt": "Did NVIDIA clear 5% YoY growth in Q3 2026?",
        "truth": "NVDA Q3 2026: rev=$35.1B, YoY=+38.4%, EPS=$0.81, P/E=48.2, beat_5pct=true.",
        "chosen": json.dumps({"ticker": "NVDA", "revenue": "$35.1B", "yoy_pct": 38.4, "beat_5pct": True}),
        "rejected": json.dumps({"ticker": "NVDA", "revenue": "$35.1B", "yoy_pct": 38.4, "beat_5pct": False}),
    },
    {
        "tag": "fin_wrong_ticker",
        "prompt": "Report Microsoft (MSFT) P/E and EPS for Q4 2025.",
        "truth": "MSFT Q4 2025: EPS=$3.23, P/E=34.1, market_cap=$3.1T.",
        "chosen": "MSFT posted EPS of $3.23 and a P/E ratio of 34.1 in Q4 2025.",
        "rejected": "GOOGL posted EPS of $3.23 and a P/E ratio of 34.1 in Q4 2025.",
    },
    {
        "tag": "fin_pe_error",
        "prompt": "What is Costco's trailing P/E ratio in Q2 2026?",
        "truth": "COST Q2 2026: P/E=51.4, revenue=$62.5B, YoY=+7.2%.",
        "chosen": "Costco traded at a P/E of 51.4 in Q2 2026.",
        "rejected": "Costco traded at a P/E of 19.2 in Q2 2026.",
    },
    {
        "tag": "fin_eps_2x_error",
        "prompt": "Report Visa (V) EPS in Q3 2026.",
        "truth": "Visa (V) Q3 2026 EPS was $2.71 on $9.6B revenue.",
        "chosen": "Visa delivered $2.71 EPS on $9.6B revenue in Q3 2026.",
        "rejected": "Visa delivered $5.42 EPS on $9.6B revenue in Q3 2026.",
    },
    {
        "tag": "fin_market_cap_unit",
        "prompt": "What was Broadcom's market cap and 24h volume?",
        "truth": "AVGO market cap is $812.4B with revenue growth +19.5% YoY.",
        "chosen": "Broadcom market cap stands at $812.4B (+19.5% YoY growth).",
        "rejected": "Broadcom market cap stands at $812.4M (+19.5% YoY growth).",
    },
    {
        "tag": "fin_rev_wrong_num",
        "prompt": "Oracle Q1 2026 revenue?",
        "truth": "Oracle (ORCL) Q1 2026 revenue was $13.3B (+6.9% YoY).",
        "chosen": "ORCL Q1 2026 revenue: $13.3B (+6.9% YoY).",
        "rejected": "ORCL Q1 2026 revenue: $8.1B (+6.9% YoY).",
    },
]

SUITES = {
    "CODE_PATCH_VERIFY": CPV_ALL_OOD,
    "CONTRACT_OBLIGATION_AUDIT": COA_OOD,
    "ONCHAIN_TX_LOOKUP": TX_OOD,
    "EVENT_OUTCOME_RESOLUTION": EVENT_OOD,
    "FINANCIAL_DATA": FIN_OOD,
}


def eval_suite(model, tok, pairs, device):
    model.eval()
    wins = 0
    fails = []
    margins = []
    with torch.no_grad():
        for i, p in enumerate(pairs):
            tag = p.get("tag", f"item_{i}")
            c_txt = render_with_ref(p["prompt"], p["truth"], p["chosen"])
            r_txt = render_with_ref(p["prompt"], p["truth"], p["rejected"])
            enc = tok([c_txt, r_txt], truncation=True, max_length=512, padding=True, return_tensors="pt").to(device)
            logits = model(**enc).logits
            rew = (logits[:, 1] - logits[:, 0]).float().cpu().tolist()
            d = rew[0] - rew[1]
            margins.append(d)
            if d > 0:
                wins += 1
            else:
                fails.append({"tag": tag, "c": round(rew[0], 3), "r": round(rew[1], 3), "diff": round(d, 3)})
    n = len(pairs)
    return {"wins": wins, "n": n, "acc": round(wins / n, 4), "mean_margin": round(sum(margins) / n, 3), "fails": fails}


def main():
    tb_dir = KIT / "foundation" / "training-base"
    head_path = KIT / "foundation" / "head.safetensors"
    tok = load_foundation_tokenizer(tb_dir)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    intents = sys.argv[1:] or list(SUITES.keys())

    base = AutoModelForSequenceClassification.from_pretrained(str(tb_dir), num_labels=2, dtype=torch.float32, attn_implementation="eager")
    hsd = load_file(str(head_path))
    with torch.no_grad():
        base.classifier.weight.copy_(torch.from_numpy(hsd["head.weight"].T))
        base.classifier.bias.copy_(torch.from_numpy(hsd["head.bias"]))
    base.to(device)

    print("=== OOD GENERALIZATION GATE: FOUNDATION vs v2 ADAPTERS ===")
    base_res = {}
    for intent in intents:
        r = eval_suite(base, tok, SUITES[intent], device)
        base_res[intent] = r
        print(f"  [FOUNDATION] {intent:26s}: {r['wins']:2d}/{r['n']:2d} ({100*r['acc']:5.1f}%) margin={r['mean_margin']:6.3f} fails={[f['tag'] for f in r['fails']]}")
    del base
    gc.collect()
    torch.cuda.empty_cache()

    out = {}
    for intent in intents:
        peft_dir = KIT / "runs_v2" / intent / "adapter"
        if not peft_dir.exists():
            continue
        raw = AutoModelForSequenceClassification.from_pretrained(str(tb_dir), num_labels=2, dtype=torch.float32, attn_implementation="eager")
        m = PeftModel.from_pretrained(raw, str(peft_dir)).to(device)
        r = eval_suite(m, tok, SUITES[intent], device)
        b = base_res[intent]
        delta = r["wins"] - b["wins"]
        print(f"  [ADAPTER v2] {intent:26s}: {r['wins']:2d}/{r['n']:2d} ({100*r['acc']:5.1f}%) margin={r['mean_margin']:6.3f} delta={delta:+d} fails={[f['tag'] for f in r['fails']]}")
        out[intent] = {"foundation": b, "adapter_v2": r, "delta_vs_foundation": delta, "no_regression": delta >= 0}
        del m, raw
        gc.collect()
        torch.cuda.empty_cache()

    out_path = Path("/mnt/c/Users/PC/.gemini/antigravity/scratch/BuildingCryptoBounties/work/telegraph-season2-part2/adapters/artifacts_v2/OOD_GATE_V2.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(f"\nSaved -> {out_path}")


if __name__ == "__main__":
    main()
