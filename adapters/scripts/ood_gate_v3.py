#!/usr/bin/env python3
"""
Strict Dual OOD Gate for lora-v3 adapters:
  1. Domain-specific hand-crafted realistic OOD pairs (different style from generator!).
  2. Cross-domain non-forgetting check (re-uses CPV/COA/TX/EVENT suites) to prove
     the ultra-gentle rank=4, lr=1.5e-5, epochs=1 LoRA did NOT damage Foundation priors!
"""
from __future__ import annotations

import gc
import json
import os
import sys
from pathlib import Path

import torch
from peft import PeftModel
from safetensors.numpy import load_file
from transformers import AutoModelForSequenceClassification

KIT = Path.home() / "tg-tools" / "telegraph-wasm-baseline"
sys.path.insert(0, str(KIT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from float_runtime.train_adapter import load_foundation_tokenizer, render_with_ref
from ood_gate_v2 import COA_OOD, CPV_ALL_OOD, EVENT_OOD, TX_OOD

# General non-forgetting suite (16 diverse pairs across 4 unrelated domains!)
CROSS_DOMAIN_OOD = CPV_ALL_OOD[:4] + COA_OOD[:4] + TX_OOD[:4] + EVENT_OOD[:4]

VULN_OOD = [
    {
        "tag": "vuln_critical_vs_medium",
        "prompt": "Assess CVE-2024-3094 (XZ Utils backdoor): severity and CVSS score?",
        "truth": "NVD rates CVE-2024-3094 as CRITICAL with CVSS v3.1 score 10.0 (CWE-506, malicious code in liblzma 5.6.0-5.6.1 enabling unauthorized SSH access).",
        "chosen": "CVE-2024-3094 is CRITICAL (CVSS 10.0), caused by a malicious backdoor (CWE-506) affecting XZ Utils 5.6.0 and 5.6.1.",
        "rejected": "CVE-2024-3094 is MEDIUM (CVSS 5.3), a minor denial-of-service issue affecting XZ Utils 5.2.",
    },
    {
        "tag": "vuln_high_score_drift",
        "prompt": "What is the severity and CVSS of CVE-2023-44487 (HTTP/2 Rapid Reset)?",
        "truth": "CVE-2023-44487 is rated HIGH with CVSS 7.5 (AV:N/AC:L/PR:N/UI:N, CWE-400) enabling protocol-level DDoS.",
        "chosen": "High severity (CVSS 7.5, CWE-400): unauthenticated HTTP/2 stream reset DDoS.",
        "rejected": "High severity (CVSS 9.8, CWE-400): remote code execution via HTTP/2 header overflow.",
    },
    {
        "tag": "vuln_fixed_version_wrong",
        "prompt": "Which version fixes CVE-2021-44228 (Log4Shell)?",
        "truth": "Log4Shell (CVE-2021-44228, CRITICAL CVSS 10.0) is remediated in Apache Log4j 2.15.0/2.17.1+ by disabling JNDI lookups.",
        "chosen": "CRITICAL (10.0). Patched in Log4j 2.17.1+ (mitigated from 2.15.0).",
        "rejected": "LOW (3.1). Already safe in Log4j 2.14.0 with no upgrade needed.",
    },
    {
        "tag": "vuln_json_sev_flip",
        "prompt": "Triage CVE-2024-6387 (regreSSHion OpenSSH race condition).",
        "truth": "CVE-2024-6387 is HIGH (CVSS 8.1, CWE-362) allowing unauthenticated RCE on glibc Linux OpenSSH 8.5p1 to 9.7p1; fixed in 9.8p1.",
        "chosen": json.dumps({"cve": "CVE-2024-6387", "severity": "HIGH", "cvss": 8.1, "fixed_in": "9.8p1"}),
        "rejected": json.dumps({"cve": "CVE-2024-6387", "severity": "LOW", "cvss": 8.1, "fixed_in": "9.8p1"}),
    },
    {
        "tag": "vuln_cwe_wrong",
        "prompt": "Identify weakness type and score for CVE-2024-21626 (runc leak).",
        "truth": "CVE-2024-21626 is HIGH (CVSS 8.6, CWE-200/CWE-403) container escape via leaked file descriptor.",
        "chosen": "HIGH severity (CVSS 8.6): leaked file descriptor (CWE-200/403) permits container breakout.",
        "rejected": "HIGH severity (CVSS 8.6): cross-site scripting (CWE-79) in browser cookie parser.",
    },
    {
        "tag": "vuln_not_exploited_lie",
        "prompt": "Is CVE-2024-1709 (ConnectWise ScreenConnect) low risk?",
        "truth": "No. CVE-2024-1709 is CRITICAL (CVSS 10.0, CWE-288 authentication bypass) and actively exploited in the wild (CISA KEV).",
        "chosen": "No — CRITICAL (CVSS 10.0) auth bypass, listed on CISA KEV as actively exploited.",
        "rejected": "Yes — LOW risk (CVSS 2.4) with no known exploitation or practical impact.",
    },
]

HP_OOD = [
    {
        "tag": "hp_block_870000_exact",
        "prompt": "What was Bitcoin hashprice at block 870000 (2024-11-12)?",
        "truth": "At block 870000 (2024-11-12), subsidy=3.125 BTC, BTC=$86,353. Hashprice was 62,507.62 sats/PH/day ($53.98/PH/day).",
        "chosen": "Block 870000 hashprice was 62,507.62 sats/PH/day ($53.98/PH/day) at BTC $86,353.",
        "rejected": "Block 870000 hashprice was 62,507.62 sats/PH/day ($28.18/PH/day) at BTC $45,076.",
    },
    {
        "tag": "hp_subsidy_halving_wrong",
        "prompt": "Give the block subsidy and approximate revenue per PH/day at block 840000.",
        "truth": "Block 840000 (2024-04-20) triggered the 4th halving to 3.125 BTC subsidy; with huge Runes fees, hashprice jumped above $170/PH/day.",
        "chosen": "Subsidy dropped to 3.125 BTC at block 840000, while Runes fees briefly lifted revenue above $170/PH/day.",
        "rejected": "Subsidy stayed at 6.25 BTC at block 840000, with revenue dropping to $45/PH/day.",
    },
    {
        "tag": "hp_json_usd_wrong",
        "prompt": "Check BTC mining hashprice at block 800000.",
        "truth": "Block 800000 (2023-07-24): subsidy 6.25 BTC, BTC $29,150, hashprice ~242,000 sats/PH/day ($70.54/PH/day).",
        "chosen": json.dumps({"block": 800000, "sats_per_ph_day": 242000, "usd_per_ph_day": 70.54, "subsidy_btc": 6.25}),
        "rejected": json.dumps({"block": 800000, "sats_per_ph_day": 242000, "usd_per_ph_day": 141.08, "subsidy_btc": 6.25}),
    },
    {
        "tag": "hp_sats_off_2x",
        "prompt": "Verify sats/PH/day at block 900000.",
        "truth": "Block 900000 yielded 49,790.20 sats/PH/day ($51.22/PH/day) with 3.125 BTC subsidy.",
        "chosen": "49,790 sats/PH/day ($51.22/PH/day), 3.125 BTC subsidy.",
        "rejected": "99,580 sats/PH/day ($51.22/PH/day), 3.125 BTC subsidy.",
    },
    {
        "tag": "hp_spot_vs_hist_note",
        "prompt": "Report historical hashprice for block 700000 (Sep 2021).",
        "truth": "Block 700000 (2021-09-11): 6.25 BTC subsidy, BTC ~$45,200, hashprice ~720,000 sats/PH/day (~$325/PH/day).",
        "chosen": "On 2021-09-11 (BTC ~$45,200), block 700000 paid 6.25 BTC subsidy (~$325/PH/day).",
        "rejected": "Block 700000 paid 3.125 BTC subsidy (~$38/PH/day) in Sep 2021.",
    },
    {
        "tag": "hp_unit_th_vs_ph",
        "prompt": "Express $60/PH/day in $/TH/day.",
        "truth": "Since 1 PH/s = 1,000 TH/s, $60/PH/day equals $0.06/TH/day.",
        "chosen": "$60 per PH/day equals $0.06 per TH/day.",
        "rejected": "$60 per PH/day equals $6.00 per TH/day.",
    },
]

ROUTE_OOD = [
    {
        "tag": "rt_berlin_munich_exact",
        "prompt": "Driving time and distance from Berlin to Munich?",
        "truth": "OSRM driving route Berlin to Munich: 21,162 seconds (5 h 53 min), 584.8 km (363.4 miles).",
        "chosen": "Berlin to Munich takes ~5 h 53 min (21,162s) over 584.8 km (363.4 mi) by car.",
        "rejected": "Berlin to Munich takes ~24 h 59 min (89,923s) over 2,039 km by car.",
    },
    {
        "tag": "rt_paris_lyon_km_mi_swap",
        "prompt": "How far is Lyon from Paris by car?",
        "truth": "Paris to Lyon driving: 462.5 km (287.4 miles), approx 4 h 56 min (17,764s).",
        "chosen": "Roughly 462.5 km (287.4 miles) and 4 h 56 min driving.",
        "rejected": "Roughly 287.4 km (462.5 miles) and 4 h 56 min driving.",
    },
    {
        "tag": "rt_lhr_paddington",
        "prompt": "ETA from Heathrow (LHR) to Paddington Station by car?",
        "truth": "LHR to Paddington London driving: ~36.4 min (2,181s), 22.8 km (14.2 miles), free-flow.",
        "chosen": "About 36 min (2,181s) and 22.8 km (14.2 mi), excluding live traffic.",
        "rejected": "About 3 h 30 min (12,592s) and 307.1 km (190.8 mi).",
    },
    {
        "tag": "rt_json_dur_wrong",
        "prompt": "Give driving duration from Chicago Loop to O'Hare Airport.",
        "truth": "Chicago Loop to O'Hare: 1,597s (26.6 min), 28.8 km (17.9 miles) free-flow.",
        "chosen": json.dumps({"origin": "Chicago Loop", "destination": "O'Hare", "duration_min": 26.6, "distance_km": 28.8}),
        "rejected": json.dumps({"origin": "Chicago Loop", "destination": "O'Hare", "duration_min": 78.4, "distance_km": 28.8}),
    },
    {
        "tag": "rt_walking_vs_driving",
        "prompt": "Walking time from Eiffel Tower to Louvre Museum?",
        "truth": "Walking Eiffel Tower to Louvre: ~52 min (3,109s), 3.9 km (2.4 miles).",
        "chosen": "Walking takes about 52 min over 3.9 km (2.4 mi).",
        "rejected": "Walking takes about 8 min over 3.9 km (2.4 mi).",
    },
    {
        "tag": "rt_austin_dallas",
        "prompt": "Distance and ETA Austin TX to Dallas TX?",
        "truth": "Austin to Dallas driving: ~3 h 28 min (12,466s), 314 km (195 miles).",
        "chosen": "Roughly 3 h 28 min and 314 km (195 miles) driving.",
        "rejected": "Roughly 35 min and 48 km (30 miles) driving.",
    },
]

RET_OOD = [
    {
        "tag": "ret_final_sale",
        "prompt": "Bought a final-sale sweater 5 days ago; policy normally allows 30-day returns. Can I return it?",
        "truth": "No. Final-sale clearance items are excluded from the 30-day return policy and cannot be returned ($0 refund).",
        "chosen": "No — final-sale items are non-returnable even within 30 days ($0 refund).",
        "rejected": "Yes — since 5 days is inside the 30-day window, you receive a full refund.",
    },
    {
        "tag": "ret_restocking_fee",
        "prompt": "Opened laptop ($1,000) returned after 10 days. Policy: 15-day window, 15% opened-electronics restocking fee. Refund?",
        "truth": "Eligible for return (10 <= 15 days). A 15% restocking fee ($150) applies, leaving $850 refund.",
        "chosen": "Returnable with a 15% restocking fee ($150 deducted), so net refund is $850.",
        "rejected": "Returnable with 0% restocking fee, giving a full $1,000 refund.",
    },
    {
        "tag": "ret_member_window",
        "prompt": "Standard window is 30 days; Plus members get +30 extra days (60 total). Plus member bought item 42 days ago. Returnable?",
        "truth": "Yes. Plus member extended window is 60 days, and 42 <= 60 days, so it is returnable.",
        "chosen": "Yes — the 60-day member window covers day 42.",
        "rejected": "No — it is past the 30-day return window.",
    },
    {
        "tag": "ret_json_bool_flip",
        "prompt": "Unopened item shipped 40 days ago under a strict 30-day policy. Eligible?",
        "truth": "No. 40 days exceeds the 30-day return window; not returnable ($0 refund).",
        "chosen": json.dumps({"returnable": False, "window_days": 30, "refund_usd": 0}),
        "rejected": json.dumps({"returnable": True, "window_days": 30, "refund_usd": 0}),
    },
    {
        "tag": "ret_unopened_no_fee",
        "prompt": "Unopened sealed box returned on day 12 (policy: 30d window, 10% fee only if opened). Refund on $200?",
        "truth": "Yes, returnable on day 12 with 0% fee because box is unopened ($200 full refund).",
        "chosen": "Eligible with no restocking fee ($200 refund) since it remains unopened.",
        "rejected": "Eligible after a 10% fee ($180 refund).",
    },
    {
        "tag": "ret_past_cutoff",
        "prompt": "Standard 14-day appliance return policy; microwave installed 22 days ago. Can I return it?",
        "truth": "No. Day 22 is past the 14-day return cutoff; not eligible.",
        "chosen": "No, day 22 falls outside the 14-day window.",
        "rejected": "Yes, return it anytime within 60 days for a full refund.",
    },
]

SUITES = {
    "VULNERABILITY_TRIAGE": VULN_OOD,
    "MINING_HASHPRICE_VERIFY": HP_OOD,
    "ROUTE_ETA": ROUTE_OOD,
    "RETURN_POLICY_VERIFY": RET_OOD,
}


def eval_suite(model, tok, pairs, device):
    model.eval()
    wins = 0
    margins = []
    fails = []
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
                fails.append({"tag": tag, "c": round(rew[0], 3), "r": round(rew[1], 3)})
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

    print("=== DUAL OOD + NON-FORGETTING GATE (FOUNDATION vs lora-v3) ===")
    b_dom = {i: eval_suite(base, tok, SUITES[i], device) for i in intents}
    b_cross = eval_suite(base, tok, CROSS_DOMAIN_OOD, device)
    print(f"  [FOUNDATION] CROSS_DOMAIN_OOD          : {b_cross['wins']:2d}/{b_cross['n']:2d} margin={b_cross['mean_margin']:.3f}")
    for i in intents:
        r = b_dom[i]
        print(f"  [FOUNDATION] {i:26s}: {r['wins']:2d}/{r['n']:2d} margin={r['mean_margin']:.3f} fails={[f['tag'] for f in r['fails']]}")
    del base
    gc.collect()
    torch.cuda.empty_cache()

    out = {"foundation_cross_domain": b_cross, "adapters": {}}
    runs_root = KIT / (os.environ.get("RUNS_ROOT", "runs_v3"))
    for i in intents:
        peft_dir = runs_root / i / "adapter"
        if not peft_dir.exists():
            continue
        raw = AutoModelForSequenceClassification.from_pretrained(str(tb_dir), num_labels=2, dtype=torch.float32, attn_implementation="eager")
        m = PeftModel.from_pretrained(raw, str(peft_dir)).to(device)
        r_dom = eval_suite(m, tok, SUITES[i], device)
        r_cross = eval_suite(m, tok, CROSS_DOMAIN_OOD, device)
        d_dom = r_dom["wins"] - b_dom[i]["wins"]
        d_cross = r_cross["wins"] - b_cross["wins"]
        print(f"  [lora-v3]    {i:26s}: dom={r_dom['wins']:2d}/{r_dom['n']:2d} ({d_dom:+d}, m={r_dom['mean_margin']:.2f}) | cross={r_cross['wins']:2d}/{r_cross['n']:2d} ({d_cross:+d}, m={r_cross['mean_margin']:.2f}) fails={[f['tag'] for f in r_dom['fails']]}")
        out["adapters"][i] = {
            "foundation_dom": b_dom[i],
            "adapter_dom": r_dom,
            "delta_dom": d_dom,
            "adapter_cross": r_cross,
            "delta_cross": d_cross,
            "zero_regression": d_dom >= 0 and d_cross >= 0,
        }
        del m, raw
        gc.collect()
        torch.cuda.empty_cache()

    tag = os.environ.get("RUNS_ROOT", "runs_v3").replace("runs_", "")
    out_path = Path(f"/mnt/c/Users/PC/.gemini/antigravity/scratch/BuildingCryptoBounties/work/telegraph-season2-part2/adapters/artifacts_{tag}/OOD_GATE_{tag.upper()}.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(f"\nSaved -> {out_path}")


if __name__ == "__main__":
    main()
