#!/usr/bin/env python3
"""
Generate 455+ genuinely diverse, grounded, shortcut-free Track 03 boost batches
inside gitignored private_eval_material/*_boost_v2.jsonl and update
eval_material/MANIFEST.json with sanitized counts & provenance ONLY (no raw rows).

Requires private_eval_material/_sources_cache.json (built by fetch_boost_sources.mjs).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
PRIV_DIR = ROOT / "private_eval_material"
MANIFEST_OUT = ROOT / "eval_material" / "MANIFEST.json"
CACHE_PATH = PRIV_DIR / "_sources_cache.json"

sys.path.insert(0, str(Path(__file__).resolve().parent))
from boost_live_builders import build_btc_boost, build_macro_boost, build_vuln_boost
from boost_domain_builders import (
    build_cloud_usage_boost,
    build_code_patch_boost,
    build_commerce_boost,
    build_contract_boost,
    build_credit_score_boost,
    build_fare_rule_boost,
    build_return_policy_boost,
    build_travel_boost,
    build_validator_boost,
)


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")


def main() -> int:
    if not CACHE_PATH.exists():
        print(f"ERROR: missing {CACHE_PATH}; run node eval_material/scripts/fetch_boost_sources.mjs first")
        return 1

    cache = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
    print(f"Loaded live API cache: btc={len(cache['btc'])}, wb={len(cache['wb'])}, cves={len(cache['cves'])}")

    batches = [
        ("MACRO_ECONOMIC_INDICATOR_GENERAL", ["institutional-markets", "asset-management", "mining-power"], "public_api (api.worldbank.org 12 fresh indicators 2019-2024)", build_macro_boost(cache["wb"], 45)),
        ("MINING_HASHPRICE_VERIFY_GENERAL", ["mining-power"], "public_api (mempool.space blocks 2018-2026)", build_btc_boost(cache["btc"], 40)),
        ("VULNERABILITY_TRIAGE_GENERAL", ["security-ops", "model-economy"], "public_api (cveawg.mitre.org real CVEs + CVSS)", build_vuln_boost(cache["cves"], 45)),
        ("CODE_PATCH_VERIFY_GENERAL", ["model-economy", "science-engineering"], "synthetic (inline CI exit/test logs, 9 languages)", build_code_patch_boost(45)),
        ("VALIDATOR_PERFORMANCE_VERIFY_GENERAL", ["staking-infra", "institutional-markets"], "synthetic (multi-chain PoS attestation/slashing audits)", build_validator_boost(45)),
        ("CONTRACT_OBLIGATION_AUDIT_GENERAL", ["business-commerce", "institutional-markets"], "synthetic (inline MSA/SLA/DPA/NDA/loan clauses)", build_contract_boost(45)),
        ("RETURN_POLICY_VERIFY_GENERAL", ["consumer-automation", "business-commerce"], "synthetic (inline retail return policy & RMA decisions)", build_return_policy_boost(35)),
        ("FARE_RULE_VERIFY_GENERAL", ["consumer-automation"], "synthetic (inline air/rail ticket fare & fee rules)", build_fare_rule_boost(35)),
        ("CREDIT_SCORE_VERIFY_GENERAL", ["institutional-markets", "consumer-automation"], "synthetic (FICO/Vantage underwriting DTI benchmarks)", build_credit_score_boost(30)),
        ("CLOUD_RESOURCE_USAGE_GENERAL", ["cloud-infra", "science-engineering"], "synthetic (k8s/VM CPU/OOM/VRAM/IOPS saturation)", build_cloud_usage_boost(35)),
        ("TRAVEL_DISRUPTION_GENERAL", ["consumer-automation"], "synthetic (airport/rail ops advisories)", build_travel_boost(25)),
        ("COMMERCE_PURCHASE_VERIFY_GENERAL", ["business-commerce", "consumer-automation"], "synthetic (invoice vs payment-auth tie-out)", build_commerce_boost(30)),
    ]

    boost_meta = []
    total_boost = 0
    for intent, missions, prov, rows in batches:
        out = PRIV_DIR / f"{intent}_boost_v2.jsonl"
        write_jsonl(out, rows)
        total_boost += len(rows)
        att = sum(1 for r in rows if (r.get("provenance") or {}).get("source_kind") == "public_api")
        boost_meta.append({
            "intent_id": intent,
            "missions": missions,
            "row_count": len(rows),
            "attested_public_api_rows": att,
            "provenance_disclosure": prov,
            "local_private_file": f"private_eval_material/{intent}_boost_v2.jsonl",
        })
        print(f"Wrote {len(rows):2d} rows ({att:2d} attested) -> {out.name}")

    # Preserve existing v1 batches in MANIFEST.json and append v2 boost metadata (sanitized ONLY)
    existing_manifest = json.loads(MANIFEST_OUT.read_text(encoding="utf-8")) if MANIFEST_OUT.exists() else {}
    v1_batches = existing_manifest.get("batches", [])
    v1_total = sum(b.get("row_count", 0) for b in v1_batches)

    new_manifest = {
        "total_preference_pairs": v1_total + total_boost,
        "v1_preference_pairs": v1_total,
        "v1_eligible_on_devnode": 162,
        "v2_boost_preference_pairs": total_boost,
        "v2_boost_attested_public_api": sum(b["attested_public_api_rows"] for b in boost_meta),
        "truth_sources": existing_manifest.get("truth_sources", 1),
        "batches": v1_batches,
        "boost_v2_batches": boost_meta,
    }
    MANIFEST_OUT.write_text(json.dumps(new_manifest, indent=2) + "\n", encoding="utf-8")
    print(f"\nTotal v2 boost rows written: {total_boost} | Updated {MANIFEST_OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
