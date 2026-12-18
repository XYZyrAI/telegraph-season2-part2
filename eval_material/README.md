# Track 03 — Evaluation Pool Material & Unblocking Truth Source

Per Telegraph `CONTRIBUTING.md` and Season II Part 2 rules, **raw evaluation pool rows are never committed into public repositories** so hidden/ranking qualification integrity stays protected. This directory stores:

- `truth_sources/MALWARE_DETECTION_HASH_circl.yaml` — Keyless HTTPS `truth_source` via `https://hashlookup.circl.lu/lookup/sha256/{indicator}` to unblock `MALWARE_DETECTION_HASH` (stuck at `2/3` eligible truth-source submitters on `devnode`).
- `scripts/generate_eval_material.py` — Reproducible builder that fetches live Bitcoin blocks (`mempool.space`) and live 2023–2024 World Bank indicators (`api.worldbank.org`), builds balanced/shortcut-free batches strictly disjoint from Track 02 training sets, writes them to gitignored `private_eval_material/`, and updates `MANIFEST.json`.
- `scripts/upload_evalpool.mjs` — EIP-191 signed uploader (`POST /api/evalpool/submissions`) and signed hackathon registrar (`POST /hackathon/signed/eval-submissions`).
- `MANIFEST.json` — Sanitized inventory of prepared batches (**330** `--check-data`-verified `preference_pair` rows across **6** underserved intents + **1** keyless `truth_source`), target missions, row counts, and provenance disclosures.

| Batch (`private_eval_material/`) | Missions | Rows | `--check-data` Gate | Source |
| --- | --- | --- | --- | --- |
| `MINING_HASHPRICE_VERIFY_GENERAL.jsonl` | `mining-power` (#200) | 55 | **PASS** (100% unique, 50.9% len) | Live `mempool.space` blocks |
| `MACRO_ECONOMIC_INDICATOR_GENERAL.jsonl` | `institutional-markets` (#191), `asset-management` (#201), `mining-power` (#200) | 55 | **PASS** (100% unique, 46.2% BoW) | Live World Bank 2023–2024 |
| `CODE_PATCH_VERIFY_GENERAL.jsonl` | `model-economy` (#198), `science-engineering` (#268) | 55 | **PASS** (100% unique, 50.0% len) | Synthetic disjoint CI suites |
| `CARRIER_SERVICEABILITY_GENERAL.jsonl` | `business-commerce` (#266) — unblocks 2/3 submitters | 55 | **PASS** (100% unique, 50.0% len) | Synthetic carrier coverage |
| `TRAVEL_DISRUPTION_GENERAL.jsonl` | `consumer-automation` (#203) — expands 23-row pool | 55 | **PASS** (100% unique, 50.0% len) | Synthetic airport/rail ops |
| `DELIVERY_WINDOW_VERIFY_GENERAL.jsonl` | `consumer-automation` (#203), `business-commerce` (#266) | 55 | **PASS** (100% unique, 50.0% len) | Synthetic transit commitments |
| `MALWARE_DETECTION_HASH_truth.jsonl` | Unblocks 2/3 truth-source submitters | 1 (`truth_source`) | YAML valid | CIRCL Hashlookup keyless HTTPS |

## Reproducible Local Verification & Upload (`[YOU]` execution)

```bash
# 1. Generate batches locally in private_eval_material/
python eval_material/scripts/generate_eval_material.py

# 2. Verify every batch passes Telegraph's dataset gate (--check-data)
python -m float_runtime.train_adapter --intent MINING_HASHPRICE_VERIFY_GENERAL --data private_eval_material/MINING_HASHPRICE_VERIFY_GENERAL.jsonl --check-data

# 3. Dry-run signing payload inspection (no private key needed)
node eval_material/scripts/upload_evalpool.mjs --intent MINING_HASHPRICE_VERIFY_GENERAL --file private_eval_material/MINING_HASHPRICE_VERIFY_GENERAL.jsonl --dry-run

# 4. Upload with [YOU]'s Sepolia/Anjoman wallet key (never commit PRIVATE_KEY)
PRIVATE_KEY=0x... node eval_material/scripts/upload_evalpool.mjs --intent MALWARE_DETECTION_HASH --file private_eval_material/MALWARE_DETECTION_HASH_truth.jsonl
```
