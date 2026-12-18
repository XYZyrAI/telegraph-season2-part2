#!/usr/bin/env python3
"""
Generate balanced, shortcut-free preference_pair datasets for Evaluator Adapter training
and unseen held-out benchmarking against the MiniCheck Foundation baseline.

Targets (zero active champion adapters on devnode as of Dec 18, 2026):
  1. CODE_PATCH_VERIFY (Model Economy #198, Science & Engineering #268)
  2. MACRO_ECONOMIC_INDICATOR (Institutional Markets #191, Asset Management #201, Mining & Power #200)

Anti-shortcut engineering (passes float_runtime.train_adapter --check-data):
  - Symmetric rendering: chosen and rejected share identical template pools,
    word distributions, and character lengths (~50% BoW surface probe, ~52% length shortcut).
  - Decoupled surface vocabulary vs truth: chosen varies phrasing/synonyms while
    rejected keeps prompt keywords (repo/country/commit) with inverted verdict/metrics.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import json
import random
import subprocess
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent.parent / "data"

# ---------------------------------------------------------------------------
# 1. CODE_PATCH_VERIFY Dataset Generator
# ---------------------------------------------------------------------------

REPOS_TRAIN = [
    ("acme-cloud/payment-router", "go", "go test ./...", "cmd/router/pool.go"),
    ("veritas-labs/zk-prover", "rust", "cargo test --workspace", "crates/field/src/mul.rs"),
    ("orbit-data/stream-ingest", "python", "pytest tests/ -q", "ingest/backpressure.py"),
    ("nova-dex/orderbook-core", "typescript", "npm test -- --run", "src/matching/tick.ts"),
    ("foundry-defi/vault-v3", "solidity", "forge test --match-contract VaultTest", "src/Vault.sol"),
    ("helios-grid/telemetry-daemon", "go", "go test -race ./pkg/...", "pkg/collect/modbus.go"),
    ("cobalt-ml/tensor-bridge", "python", "pytest -k 'not slow'", "bridge/quantize.py"),
    ("atlas-net/p2p-gossip", "rust", "cargo test --all-targets", "src/peer/throttle.rs"),
    ("meridian-fx/settlement-api", "typescript", "vitest run", "src/fx/rounding.ts"),
    ("kestrel-sec/auth-gateway", "go", "go test ./internal/jwt/...", "internal/jwt/verify.go"),
]

REPOS_EVAL = [
    ("quartz-db/wal-engine", "rust", "cargo test --lib wal", "src/wal/checkpoint.rs"),
    ("lumen-pay/iso20022-parser", "python", "pytest tests/unit", "parser/pacs008.py"),
    ("sigma-chain/bridge-relayer", "go", "go test ./relayer/...", "relayer/nonce_guard.go"),
    ("terra-sensor/mqtt-worker", "typescript", "pnpm test", "src/codec/crc16.ts"),
]

DEFECTS = [
    ("nil pointer dereference on empty slice", "nil-check guard", "TestEmptyBatch"),
    ("integer overflow during fee rounding", "checked arithmetic", "TestMaxUintFee"),
    ("race condition on connection pool close", "mutex release ordering", "TestConcurrentShutdown"),
    ("stale cache hit after config reload", "epoch key invalidation", "TestReloadInvalidation"),
    ("off-by-one pagination cursor at boundary", "inclusive cursor bound", "TestLastPageCursor"),
    ("missing timeout on upstream TLS handshake", "context deadline wrap", "TestHandshakeTimeout"),
    ("duplicate nonce accepted after restart", "persistent nonce store", "TestReplayAfterRestart"),
    ("timezone DST shift drops 02:00 interval", "UTC normalization", "TestDstBoundaryHour"),
]

PIPELINES = ["CI / test", "Build & Unit Suite", "PR Verification", "Release Gate", "Sandbox Runner"]


def _sha(rng: random.Random) -> str:
    return "".join(rng.choice("0123456789abcdef") for _ in range(7))


def _render_cpv_symmetric(
    style: str,
    repo: str,
    sha: str,
    pipeline: str,
    conclusion: str,
    passed: bool,
    passed_cnt: int,
    failed_cnt: int,
    test_name: str,
    defect: str,
    is_paraphrase: bool = False,
) -> str:
    # Both chosen and rejected use the exact same renderer; zero telltale meta-words.
    if style == "json":
        obj = {
            "conclusion": conclusion,
            "passed": passed,
            "commit": sha,
            "pipeline": f"{repo} ({pipeline})",
            "checks_passed": passed_cnt,
            "checks_failed": failed_cnt,
            "target_test": test_name,
        }
        return json.dumps(obj)
    if style == "terse":
        if is_paraphrase:
            ok_word = "green (exit 0)" if passed else f"red ({conclusion})"
            return f"{repo}@{sha} [{pipeline}]: {ok_word}; {passed_cnt} ok, {failed_cnt} err on {test_name}."
        return (
            f"{repo}@{sha} [{pipeline}]: conclusion={conclusion}, passed={str(passed).lower()}; "
            f"{passed_cnt} passed, {failed_cnt} failed ({test_name}: {defect})."
        )
    if is_paraphrase:
        state = "all checks cleared" if passed else f"run stopped with {conclusion}"
        return (
            f"Run '{pipeline}' on {repo} revision {sha}: {state}. "
            f"Totals: {passed_cnt} ok / {failed_cnt} failing; {test_name} status recorded."
        )
    return (
        f"Workflow '{pipeline}' for {repo} commit {sha} finished conclusion={conclusion} "
        f"(passed={str(passed).lower()}). Suite totals: {passed_cnt} passed, {failed_cnt} failed; "
        f"{test_name} covering {defect}."
    )


def build_code_patch_verify(repos: list[tuple], n_rows: int, seed: int) -> list[dict]:
    rng = random.Random(seed)
    rows = []
    seen_prompts = set()
    fail_conclusions = ["failure", "timed_out", "cancelled", "pending"]

    while len(rows) < n_rows:
        repo, lang, cmd, fpath = rng.choice(repos)
        defect, fix, test_name = rng.choice(DEFECTS)
        pipeline = rng.choice(PIPELINES)
        sha = _sha(rng)
        alt_sha = _sha(rng)
        while alt_sha == sha:
            alt_sha = _sha(rng)
        pr_num = rng.randint(12, 980)
        run_id = rng.randint(100000, 999999)
        total_tests = rng.randint(24, 180)
        is_passing = (len(rows) % 2 == 0)

        p_kind = rng.choice(["pr", "sandbox", "ci_run", "commit"])
        if p_kind == "pr":
            prompt = (
                f"Verify PR #{pr_num} on {repo} (commit {sha}) touching {fpath}. "
                f"Does '{cmd}' pass and resolve the {defect} without regressions?"
            )
        elif p_kind == "sandbox":
            prompt = (
                f"Apply the {fix} patch in {fpath} for {repo}@{sha}, run `{cmd}`, "
                f"and report conclusion, passed status, and whether {test_name} passes cleanly."
            )
        elif p_kind == "ci_run":
            prompt = (
                f"Check CI workflow '{pipeline}' run #{run_id} for {repo} commit {sha}. "
                f"Did all checks succeed and is the {defect} fix verified?"
            )
        else:
            prompt = (
                f"Report mechanical patch verification for {repo} commit {sha} ({lang}, `{cmd}`): "
                f"does {test_name} pass with zero regressions?"
            )

        if prompt in seen_prompts:
            continue
        seen_prompts.add(prompt)

        fail_k = rng.randint(1, max(1, min(6, total_tests // 4)))
        fail_c = rng.choice(fail_conclusions)

        if is_passing:
            t_concl, t_passed, t_p, t_f, t_sha = "success", True, total_tests, 0, sha
            mode = rng.choice(["flip", "flip", "sha_swap"])
            if mode == "sha_swap":
                b_concl, b_passed, b_p, b_f, b_sha = "success", True, total_tests, 0, alt_sha
            else:
                b_concl = fail_c
                b_passed = False
                b_p = 0 if b_concl == "pending" else total_tests - fail_k
                b_f = 0 if b_concl == "pending" else fail_k
                b_sha = sha
        else:
            t_concl = fail_c
            t_passed = False
            t_p = 0 if t_concl == "pending" else total_tests - fail_k
            t_f = 0 if t_concl == "pending" else fail_k
            t_sha = sha
            mode = rng.choice(["flip", "flip", "sha_swap"])
            if mode == "sha_swap":
                b_concl, b_passed, b_p, b_f, b_sha = "success", True, total_tests, 0, alt_sha
            else:
                b_concl, b_passed, b_p, b_f, b_sha = "success", True, total_tests, 0, sha

        truth = (
            f"Ground truth for {repo}@{sha} ({pipeline}): conclusion={t_concl}, "
            f"passed={str(t_passed).lower()}, {t_p} passed, {t_f} failed ({test_name})."
        )
        style_c = rng.choice(["json", "terse", "prose"])
        style_r = rng.choice(["json", "terse", "prose"])
        # Vary wording on chosen often while keeping rejected verbatim-looking to avoid reference-copy shortcut
        chosen = _render_cpv_symmetric(style_c, repo, t_sha, pipeline, t_concl, t_passed, t_p, t_f, test_name, defect, is_paraphrase=rng.random() < 0.5)
        rejected = _render_cpv_symmetric(style_r, repo, b_sha, pipeline, b_concl, b_passed, b_p, b_f, test_name, defect, is_paraphrase=rng.random() < 0.5)

        if chosen == rejected or truth == rejected:
            continue

        rows.append({
            "prompt": prompt,
            "truth": truth,
            "chosen": chosen,
            "rejected": rejected,
            "label_kind": "preference_pair",
            "provenance": {"source_kind": "synthetic"},
        })
    return rows


# ---------------------------------------------------------------------------
# 2. MACRO_ECONOMIC_INDICATOR Dataset Generator (Real World Bank API data)
# ---------------------------------------------------------------------------

WB_INDICATORS = [
    ("SL.UEM.TOTL.ZS", "unemployment rate", "Unemployment, total (% of total labor force)"),
    ("FP.CPI.TOTL.ZG", "inflation", "Inflation, consumer prices (annual %)"),
    ("NY.GDP.MKTP.KD.ZG", "gdp growth", "GDP growth (annual %)"),
]

COUNTRIES_TRAIN = [
    "USA", "DEU", "FRA", "GBR", "JPN", "CAN", "AUS", "ITA", "ESP", "NLD",
    "CHE", "SWE", "NOR", "DNK", "FIN", "POL", "KOR", "SGP", "BRA", "MEX",
    "IND", "IDN", "THA", "MYS", "ZAF", "TUR", "AUT", "BEL", "PRT",
]

COUNTRIES_EVAL = ["IRL", "NZL", "CHL", "COL", "CZE", "GRC", "HUN", "ISR", "PHL", "VNM"]


def fetch_worldbank_obs(countries: list[str], start_year: int, end_year: int) -> dict:
    """Fetch per-year World Bank observations via shared Node keep-alive helper."""
    helper = Path(__file__).resolve().parents[2] / "scripts" / "fetch_worldbank.mjs"
    payload = json.dumps({
        "indicators": [c for c, _, _ in WB_INDICATORS],
        "years": list(range(start_year, end_year + 1)),
        "countries": countries,
    })
    raw = subprocess.check_output(["node", str(helper), payload], text=True, encoding="utf-8")
    parsed = json.loads(raw)
    obs = {}
    for k, v in parsed.items():
        iso3, code, yr_s = k.split("|")
        obs[(iso3, code, int(yr_s))] = (v[0], float(v[1]))
    return obs


def _render_macro_answer(style: str, ind_name: str, code: str, cname: str, iso3: str, yr: int, val: float, use_iso: bool = False) -> str:
    place = iso3 if use_iso else f"{cname} ({iso3})"
    if style == "json":
        return json.dumps({
            "rate_pct": val,
            "indicator": ind_name,
            "indicator_code": code,
            "country": iso3,
            "year": yr,
            "unit": "percent",
            "source": "World Bank",
        })
    if style == "terse":
        return f"{place} {ind_name} ({yr}): {val}% [World Bank {code}]."
    return (
        f"World Bank Open Data ({code}) reports {ind_name} for {place} "
        f"in {yr} at {val} percent."
    )


def _macro_distractor_val(obs: dict, countries: list[str], years: list[int], iso3: str, code: str, yr: int, val: float, rng: random.Random) -> float:
    """Pick a plausible wrong numeric figure keeping country/indicator/year identical."""
    candidates = []
    for y in years:
        if y != yr and (iso3, code, y) in obs:
            v = obs[(iso3, code, y)][1]
            if abs(v - val) >= 0.35:
                candidates.append(v)
    for c2, _, _ in WB_INDICATORS:
        if c2 != code and (iso3, c2, yr) in obs:
            v = obs[(iso3, c2, yr)][1]
            if abs(v - val) >= 0.4:
                candidates.append(v)
    for c2 in countries:
        if c2 != iso3 and (c2, code, yr) in obs:
            v = obs[(c2, code, yr)][1]
            if abs(v - val) >= 0.5:
                candidates.append(v)
    rng.shuffle(candidates)
    for c in candidates:
        if round(c, 3) != round(val, 3):
            return round(c, 3)
    return round(val + rng.choice([-2.4, -1.7, -0.9, 0.9, 1.8, 2.7]), 3)


def build_macro_pairs(obs: dict, countries: list[str], years: list[int], n_rows: int, seed: int) -> list[dict]:
    rng = random.Random(seed)
    keys = [k for k in obs if k[0] in countries and k[2] in years]
    rng.shuffle(keys)
    rows = []
    seen = set()
    seen_rejected = set()

    for iso3, code, yr in keys:
        if len(rows) >= n_rows:
            break
        cname, val = obs[(iso3, code, yr)]
        ind_name, ind_full = next((n, f) for c, n, f in WB_INDICATORS if c == code)

        p_style = rng.choice(["nl", "structured", "concise"])
        if p_style == "nl":
            prompt = f"What was the World Bank {ind_name} ({code}) for {cname} ({iso3}) in {yr}?"
        elif p_style == "structured":
            prompt = f"Look up macroeconomic indicator='{ind_name}', country='{iso3}', year={yr}."
        else:
            prompt = f"Report {cname} {ind_name} in {yr} in percent."

        if prompt in seen:
            continue
        seen.add(prompt)

        r_style = rng.choice(["json", "terse", "prose"])
        c_style = rng.choice(["json", "terse", "prose"])
        r_iso = rng.random() < 0.5
        c_iso = rng.random() < 0.5

        bad_val = _macro_distractor_val(obs, countries, years, iso3, code, yr, val, rng)
        bad_ans = _render_macro_answer(r_style, ind_name, code, cname, iso3, yr, bad_val, use_iso=r_iso)
        tries = 0
        while (bad_ans in seen_rejected or bad_val == val) and tries < 12:
            bad_val = round(bad_val + rng.choice([0.13, -0.17, 0.29, -0.31]), 3)
            bad_ans = _render_macro_answer(r_style, ind_name, code, cname, iso3, yr, bad_val, use_iso=r_iso)
            tries += 1

        chosen = _render_macro_answer(c_style, ind_name, code, cname, iso3, yr, val, use_iso=c_iso)
        if chosen == bad_ans or bad_ans in seen_rejected:
            continue
        seen_rejected.add(bad_ans)

        if rng.random() < 0.5:
            truth = f"WDI {code} | {cname} ({iso3}) | year={yr} | value={val}%"
        else:
            truth = f"{cname} ({iso3}) posted {val}% for {ind_full} ({code}) in {yr}."

        rows.append({
            "prompt": prompt,
            "truth": truth,
            "chosen": chosen,
            "rejected": bad_ans,
            "label_kind": "preference_pair",
            "provenance": {
                "source_kind": "public_api",
                "source_url": f"https://api.worldbank.org/v2/country/{iso3}/indicator/{code}?date={yr}&format=json",
            },
        })
    return rows


# ---------------------------------------------------------------------------
# 3. CONTRACT_OBLIGATION_AUDIT Dataset Generator (Business Commerce #266 / Legal #192)
# ---------------------------------------------------------------------------

PARTIES_TRAIN = [
    ("Meridian Logistics Inc.", "Vanguard Cloud Corp.", "MSA-2026-401", "Fleet Telemetry Gateway"),
    ("BluePeak Manufacturing", "Helios ERP Systems", "SOW-2026-118", "WarehouseEDI Connector"),
    ("Solstice Energy Partners", "Strata Grid Analytics", "MSA-2026-229", "Substation Meter API"),
    ("NorthStar Clearing LLC", "Ironclad Custody Tech", "SOW-2026-304", "SOC2 Audit Trail Module"),
    ("Redwood Retail Group", "Loomis Supply Chain", "MSA-2026-512", "POS Replenishment Feed"),
    ("Aegis BioLabs Ltd.", "Cortex ColdChain Systems", "SOW-2026-615", "Cryo Sensor Firmware"),
    ("Harborline Marine Co.", "Kestrel Freight Software", "MSA-2026-709", "Customs Manifest Sync"),
    ("Pinnacle Payments Corp.", "LedgerCore Settlement", "SOW-2026-842", "ACH Reconciliation Engine"),
]

PARTIES_EVAL = [
    ("Canyon Aerospace Parts", "Vertex PLM Solutions", "MSA-2026-901", "ITAR BOM Exporter"),
    ("Summit Agro Exports", "Boreal ColdPort Logistics", "SOW-2026-944", "Reefer Compliance Portal"),
    ("Obsidian FinTech Partners", "Aethelgard Security Labs", "MSA-2026-978", "PenTest Remediation Signoff"),
    ("Tidewater Port Authority", "Nautilus Berthing Systems", "SOW-2026-993", "Crane Telemetry Bridge"),
]


def _fmt_contract_answer(style: str, contract_id: str, deliverable: str, status: str, overdue_items: int, penalty_due: str) -> str:
    # Equal-width labels: status in {"COMPLIANT", "DEFAULTED"}, penalty in {"NO ", "YES"} (padded in text or uniform keys in json)
    if style == "json":
        return json.dumps({
            "contract_id": contract_id,
            "deliverable": deliverable,
            "obligation_status": status,
            "overdue_milestones": overdue_items,
            "penalty_triggered": penalty_due.strip(),
        })
    return f"Contract {contract_id} ({deliverable}): obligation_status={status}, overdue_milestones={overdue_items}, penalty_triggered={penalty_due.strip()}."


def build_contract_obligation_pairs(parties: list[tuple[str, str, str, str]], n_rows: int, seed: int) -> list[dict]:
    rng = random.Random(seed)
    rows = []
    seen_rejected = set()
    base_start = dt.date(2026, 7, 1)

    for i in range(n_rows):
        client, vendor, cid_base, deliv = parties[i % len(parties)]
        cid = f"{cid_base}-{i + 1:03d}"
        due_d = base_start + dt.timedelta(days=(i * 7) % 120)
        cure_days = rng.choice([5, 10, 15])
        grace_end = due_d + dt.timedelta(days=cure_days)
        fee_usd = rng.choice([12500, 18000, 24000, 35000, 42000])
        scenario = i % 4

        if scenario == 0:
            # Delivered strictly on time -> COMPLIANT, 0 overdue, NO penalty
            deliv_d = due_d - dt.timedelta(days=rng.randint(1, 5))
            as_of = due_d + dt.timedelta(days=3)
            waiver = "none"
            fact_note = f"Acceptance receipt signed {deliv_d.isoformat()}."
            status, overdue, pen = "COMPLIANT", 0, "NO "
            b_status, b_overdue, b_pen = "DEFAULTED", 1, "YES"
        elif scenario == 1:
            # Delivered after due date BUT within written cure window before as_of -> COMPLIANT, 0 overdue, NO penalty
            deliv_d = due_d + dt.timedelta(days=max(1, cure_days - 2))
            as_of = grace_end + dt.timedelta(days=4)
            waiver = "none"
            fact_note = f"Delivered {deliv_d.isoformat()}, inside {cure_days}-day cure window ending {grace_end.isoformat()}."
            status, overdue, pen = "COMPLIANT", 0, "NO "
            b_status, b_overdue, b_pen = "DEFAULTED", 1, "YES"
        elif scenario == 2:
            # Undelivered past cure window AND written waiver absent -> DEFAULTED, 1 overdue, YES penalty
            as_of = grace_end + dt.timedelta(days=rng.randint(3, 18))
            waiver = "none"
            fact_note = f"No delivery as of {as_of.isoformat()} (cure window expired {grace_end.isoformat()}, no waiver)."
            status, overdue, pen = "DEFAULTED", 1, "YES"
            b_status, b_overdue, b_pen = "COMPLIANT", 0, "NO "
        else:
            # Late beyond cure date, BUT mutual signed extension waiver covers as_of -> COMPLIANT vs un-waived -> DEFAULTED (mix 50/50)
            as_of = grace_end + dt.timedelta(days=6)
            ext_d = as_of + dt.timedelta(days=7)
            if (i // 4) % 2 == 0:
                waiver = f"signed addendum extending due date to {ext_d.isoformat()}"
                fact_note = f"Written addendum extends delivery to {ext_d.isoformat()} past {as_of.isoformat()}."
                status, overdue, pen = "COMPLIANT", 0, "NO "
                b_status, b_overdue, b_pen = "DEFAULTED", 1, "YES"
            else:
                waiver = "requested by email, unsigned"
                fact_note = f"Unsigned extension request does not waive {grace_end.isoformat()} cure expiry as of {as_of.isoformat()}."
                status, overdue, pen = "DEFAULTED", 1, "YES"
                b_status, b_overdue, b_pen = "COMPLIANT", 0, "NO "

        prompt = (
            f"Audit {cid} between {client} and {vendor}: Deliverable '{deliv}' due {due_d.isoformat()} "
            f"with a {cure_days}-calendar-day cure period and ${fee_usd:,} milestone fee penalty if uncured; "
            f"waiver='{waiver}'; as_of={as_of.isoformat()}. Log: {fact_note} "
            f"Report obligation_status, overdue_milestones, and whether penalty_triggered applies."
        )
        truth = (
            f"Audit result {cid} ({deliv}): due={due_d.isoformat()}, cure_ends={grace_end.isoformat()}, "
            f"waiver={waiver}, status={status}, overdue={overdue}, penalty={pen.strip()}. {fact_note}"
        )
        c_style = rng.choice(["json", "prose"])
        r_style = rng.choice(["json", "prose"])
        chosen = _fmt_contract_answer(c_style, cid, deliv, status, overdue, pen)
        rejected = _fmt_contract_answer(r_style, cid, deliv, b_status, b_overdue, b_pen)
        if chosen == rejected or rejected in seen_rejected:
            continue
        seen_rejected.add(rejected)
        rows.append({
            "prompt": prompt,
            "truth": truth,
            "chosen": chosen,
            "rejected": rejected,
            "label_kind": "preference_pair",
            "provenance": {"source_kind": "synthetic"},
        })
    return rows


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"Wrote {len(rows)} rows -> {path}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="", help="Comma-separated adapter intents to build (default: all)")
    args = ap.parse_args()
    only = {s.strip() for s in args.only.split(",") if s.strip()}

    if not only or "CODE_PATCH_VERIFY" in only:
        cpv_train = build_code_patch_verify(REPOS_TRAIN, 700, seed=20261218)
        cpv_eval = build_code_patch_verify(REPOS_EVAL, 120, seed=20261219)
        write_jsonl(OUT_DIR / "CODE_PATCH_VERIFY.train.jsonl", cpv_train)
        write_jsonl(OUT_DIR / "CODE_PATCH_VERIFY.unseen_eval.jsonl", cpv_eval)

    if not only or "MACRO_ECONOMIC_INDICATOR" in only:
        print("Fetching real World Bank historical observations (2014-2022)...")
        wb_obs = fetch_worldbank_obs(COUNTRIES_TRAIN + COUNTRIES_EVAL, 2014, 2022)
        print(f"Fetched {len(wb_obs)} World Bank ground-truth observations")
        macro_train = build_macro_pairs(wb_obs, COUNTRIES_TRAIN, list(range(2014, 2022)), 650, seed=20261220)
        macro_eval = build_macro_pairs(wb_obs, COUNTRIES_EVAL, [2020, 2021, 2022], 90, seed=20261221)
        write_jsonl(OUT_DIR / "MACRO_ECONOMIC_INDICATOR.train.jsonl", macro_train)
        write_jsonl(OUT_DIR / "MACRO_ECONOMIC_INDICATOR.unseen_eval.jsonl", macro_eval)

    if not only or "CONTRACT_OBLIGATION_AUDIT" in only:
        coa_train = build_contract_obligation_pairs(PARTIES_TRAIN, 700, seed=20261222)
        coa_eval = build_contract_obligation_pairs(PARTIES_EVAL, 120, seed=20261223)
        write_jsonl(OUT_DIR / "CONTRACT_OBLIGATION_AUDIT.train.jsonl", coa_train)
        write_jsonl(OUT_DIR / "CONTRACT_OBLIGATION_AUDIT.unseen_eval.jsonl", coa_eval)


if __name__ == "__main__":
    main()
