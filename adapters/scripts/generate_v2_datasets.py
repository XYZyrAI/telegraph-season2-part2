#!/usr/bin/env python3
"""
Generate balanced, symmetric, shortcut-free, multi-failure-mode preference_pair datasets
for Telegraph Season 2 Part 2 `lora-v2` Evaluator Adapters.

All 5 targets are live `judgment` intents on devnode.telegraphprotocol.com with bound
evalpool-quality-v2 material (>=10 qual, >=3 submitters):
  1. CONTRACT_OBLIGATION_AUDIT (NO_CHAMP, 20 submitters, 862 eligible, in compiled catalog)
  2. CODE_PATCH_VERIFY         (weak champ #1557 18/26 = 69.23%, 13 submitters, 707 eligible)
  3. ONCHAIN_TX_LOOKUP         (NO_CHAMP, 14 submitters, 1126 eligible)
  4. EVENT_OUTCOME_RESOLUTION  (NO_CHAMP, 12 submitters, 1299 eligible)
  5. FINANCIAL_DATA            (NO_CHAMP, 9 submitters, 424 eligible)

Anti-shortcut design:
  - Every factual verdict / clause rule is 50/50 flipped in ground truth so NO word
    ("overdue", "compliant", "indefinite", "capped", "pass", "fail", "YES", "NO") correlates
    with chosen vs rejected independently of `truth`!
  - Multi-format symmetry (JSON snake/camel, KV, terse, prose) drawn independently for chosen/rejected.
  - All 5 realistic failure modes: subtle_json_bool, subtle_numeric, partial_cherrypick,
    specific_vs_vague (length-matched!), negation_overlap.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import random
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent.parent / "data_v2"


def _hex(rng: random.Random, n: int) -> str:
    return "".join(rng.choice("0123456789abcdef") for _ in range(n))


def _pad_noise(rng: random.Random, s: str) -> str:
    if rng.random() < 0.15:
        ts = f"2026-{rng.randint(1,12):02d}-{rng.randint(1,28):02d}T{rng.randint(0,23):02d}:{rng.randint(0,59):02d}Z"
        return f"[{ts}] {s}"
    return s


# ===========================================================================
# 1. CODE_PATCH_VERIFY (100% symmetric verdict wording)
# ===========================================================================

CPV_REPOS_TRAIN = [
    ("acme-cloud/payment-router", "go", "go test -race ./...", "cmd/router/pool.go", "TestPoolAcquire"),
    ("veritas-labs/zk-prover", "rust", "cargo test --workspace", "crates/field/src/mul.rs", "field::mul_overflow"),
    ("orbit-data/stream-ingest", "python", "pytest tests/ -q", "ingest/backpressure.py", "test_drop_oldest"),
    ("nova-dex/orderbook-core", "typescript", "npm test -- --run", "src/matching/tick.ts", "tick rounding spec"),
    ("foundry-defi/vault-v3", "solidity", "forge test", "src/Vault.sol", "testWithdrawGuard"),
    ("helios-grid/telemetry-d", "go", "go test -count=1 ./pkg/...", "pkg/collect/modbus.go", "TestModbusCRC"),
    ("cobalt-ml/tensor-bridge", "python", "pytest tests/unit", "bridge/quantize.py", "test_int8_clip"),
    ("atlas-net/p2p-gossip", "rust", "cargo test --lib", "src/peer/throttle.rs", "peer::rate_limit"),
    ("meridian-fx/settle-api", "typescript", "vitest run", "src/fx/rounding.ts", "half-even rounding"),
    ("kestrel-sec/auth-gw", "go", "go test ./internal/jwt/...", "internal/jwt/verify.go", "TestRejectAlgNone"),
    ("northstar/sql-proxy", "rust", "cargo test --release", "src/wire/packet.rs", "wire::eof_frame"),
    ("pulse-ops/cron-runner", "python", "pytest -k schedule", "runner/tz.py", "test_dst_spring"),
    ("pinecone-ext/idx-sync", "go", "go test ./sync/...", "sync/delta.go", "TestEmptyDelta"),
    ("harbor/container-cli", "go", "go test ./cmd/...", "cmd/pull.go", "TestRegistryTimeout"),
]

CPV_REPOS_EVAL = [
    ("quartz-db/wal-engine", "rust", "cargo test --lib wal", "src/wal/checkpoint.rs", "wal::truncate_tail"),
    ("lumen-pay/iso20022", "python", "pytest tests/parser", "parser/pacs008.py", "test_bom_header"),
    ("sigma-chain/relayer", "go", "go test -race ./relayer/...", "relayer/nonce.go", "TestReplayGuard"),
    ("terra-iot/mqtt-codec", "typescript", "pnpm test", "src/codec/crc16.ts", "crc16 framing"),
    ("banyan/ruby-billing", "ruby", "bundle exec rspec", "lib/prorate.rb", "leap_year_proration"),
]

CPV_BUGS = [
    ("nil pointer dereference on empty batch", "added explicit empty-slice guard"),
    ("integer overflow in fee math", "used checked arithmetic"),
    ("data race on pool shutdown", "reordered mutex unlock"),
    ("stale cache after config reload", "invalidated epoch key"),
    ("off-by-one bound (`<=` vs `<`)", "used strict `<` loop bound"),
    ("missing TLS dial deadline", "wrapped dialer in timeout context"),
    ("duplicate nonce replay after restart", "persisted nonce watermark"),
    ("CORS preflight 403 rejection", "handled OPTIONS pre-auth"),
    ("SQL interpolation injection", "parameterized query inputs"),
    ("debounce timer leak on unmount", "cleared timer in cleanup hook"),
    ("negative discount accepted", "rejected discount < 0"),
    ("CRLF header injection", "stripped CR/LF header bytes"),
    ("deadlock on async cancel", "released lock in finally block"),
    ("unbounded RSS on CSV import", "streamed rows lazily"),
]

CPV_EXTRA_JOBS = ["lint", "typecheck", "build", "e2e", "bench"]


def _cpv_render(style: str, repo: str, sha: str, verdict_ok: bool, p_cnt: int, f_cnt: int, ec: int, detail: str, defect_fixed: bool, regressed: bool, tname: str) -> str:
    st = "pass" if verdict_ok else "fail"
    if style == "json_snake":
        return json.dumps({
            "commit": sha, "build_ok": True, "tests_passed": p_cnt, "tests_failed": f_cnt,
            "exit_code": ec, "defect_fixed": defect_fixed, "regression": regressed, "summary": detail,
        })
    if style == "json_camel":
        return json.dumps({
            "repo": repo, "sha": sha, "verdict": st, "exitCode": ec,
            "passedCount": p_cnt, "failedCount": f_cnt, "targetTest": tname,
            "defectFixed": defect_fixed, "hasRegression": regressed, "details": detail,
        })
    if style == "kv":
        return (
            f"repo={repo} commit={sha} status={st} exit_code={ec} "
            f"passed={p_cnt} failed={f_cnt} defect_fixed={str(defect_fixed).lower()} "
            f"regression={str(regressed).lower()} note={detail}"
        )
    if style == "terse":
        return f"{st.upper()} (exit {ec}) {repo}@{sha}: {p_cnt} passed, {f_cnt} failed. {detail}"
    return f"Run on {repo}@{sha} finished status={st} (exit {ec}; {p_cnt} passed, {f_cnt} failed). {detail}"


def _make_cpv_row(rng: random.Random, repos: list, mode: str) -> dict:
    repo, lang, cmd, fpath, tname = rng.choice(repos)
    bug, fix = rng.choice(CPV_BUGS)
    sha = _hex(rng, 7)
    alt_sha = _hex(rng, 7)
    while alt_sha == sha:
        alt_sha = _hex(rng, 7)
    pr = rng.randint(14, 2950)
    total = rng.randint(18, 160)
    fail_n = rng.randint(1, min(5, max(1, total // 10)))
    skip_n = rng.randint(1, 4)
    is_pass = rng.random() < 0.5
    passed_n = total if is_pass else total - fail_n
    failed_n = 0 if is_pass else fail_n
    exit_c = 0 if is_pass else rng.choice([1, 2])
    styles = ["json_snake", "json_camel", "kv", "terse", "prose"]

    p_type = rng.choice(["pr", "commit", "sandbox", "diff", "ci"])
    if p_type == "diff":
        diff_snippet = (
            f"--- a/{fpath}\n+++ b/{fpath}\n@@ -18,6 +18,9 @@\n"
            f"- // old: {bug}\n+ // new: {fix}\n+ if len(items) == 0 {{ return nil }}\n"
        )
        prompt = f"Apply this patch to {repo} ({sha}) and run `{cmd}`. Does {tname} pass with zero regressions?\n{diff_snippet}"
    elif p_type == "pr":
        prompt = f"Verify PR #{pr} on {repo} (commit {sha}, {fpath}): does `{cmd}` exit 0, fix {bug}, and avoid regressions?"
    elif p_type == "sandbox":
        prompt = f"Run `{cmd}` in sandbox on {repo}@{sha} ({lang}) after patching {bug}. Report build and test verdict."
    elif p_type == "ci":
        prompt = f"Check CI status for {repo} commit {sha} touching {fpath}. Did required checks and {tname} succeed?"
    else:
        prompt = f"Mechanically verify {repo}@{sha}: build status, {tname} result, and pass/fail counts."

    if mode == "subtle_json_bool":
        st = rng.choice(["json_snake", "json_camel"])
        if is_pass:
            truth = f"{repo}@{sha}: build ok, {total}/{total} passed (exit 0), defect_fixed=true, regression=false ({fix})."
            det = f"{tname} green ({fix})."
            c = _cpv_render(st, repo, sha, True, total, 0, 0, det, True, False, tname)
            r = _cpv_render(st, repo, sha, True, total, 0, 0, det, False, False, tname) if rng.random() < 0.5 else _cpv_render(st, repo, sha, True, total, 0, 0, det, True, True, tname)
        else:
            truth = f"{repo}@{sha}: build ok, {total}/{total} unit green, regression=true, defect_fixed=false ({tname} still fails {bug})."
            det = f"Unit count {total}, {tname} hit {bug}."
            c = _cpv_render(st, repo, sha, False, total, 0, 1, det, False, True, tname)
            r = _cpv_render(st, repo, sha, False, total, 0, 1, det, True, False, tname)
        return {"prompt": prompt, "truth": truth, "chosen": c, "rejected": r, "mode": mode}

    if mode == "partial_cherrypick":
        job = rng.choice(CPV_EXTRA_JOBS)
        if is_pass:
            # Skipped tests != failures -> PASS (symmetric!)
            truth = f"Suite {repo}@{sha}: {passed_n} passed, {skip_n} skipped (OS-only), 0 failed. Exit 0. Verdict: PASS."
            c = _cpv_render(rng.choice(styles), repo, sha, True, passed_n, 0, 0, f"{skip_n} skipped; {tname} ok.", True, False, tname)
            r = _cpv_render(rng.choice(styles), repo, sha, False, passed_n, skip_n, 1, f"{skip_n} skipped; {tname} failed.", False, True, tname)
        else:
            # Unit passed, extra job failed -> FAIL
            truth = f"CI {repo}@{sha}: build=PASS, unit={total}/{total} PASS, {job}=FAIL ({fpath}). Overall: FAIL (exit 1)."
            c = _cpv_render(rng.choice(styles), repo, sha, False, total, 1, 1, f"unit {total}; {job} failed in {fpath}.", True, True, tname)
            r = _cpv_render(rng.choice(styles), repo, sha, True, total, 0, 0, f"unit {total}; {job} ok in {fpath}.", True, False, tname)
        return {"prompt": prompt, "truth": truth, "chosen": c, "rejected": r, "mode": mode}

    if mode == "specific_vs_vague":
        if is_pass:
            truth = f"{repo}@{sha} ({fpath}): {fix}. `{cmd}` exit 0, {total} passed, 0 failed, {tname} green."
            c = _cpv_render(rng.choice(styles), repo, sha, True, total, 0, 0, f"{tname} passed; {fix}.", True, False, tname)
            r = _cpv_render(rng.choice(styles), repo, sha, True, total, 0, 0, f"{tname} failed; {bug}.", True, False, tname)
        else:
            truth = f"{repo}@{sha} ({fpath}): `{cmd}` exit {exit_c}, {passed_n} passed, {failed_n} failed in {tname} ({bug})."
            c = _cpv_render(rng.choice(styles), repo, sha, False, passed_n, failed_n, exit_c, f"{tname} failed; {bug}.", False, True, tname)
            r = _cpv_render(rng.choice(styles), repo, sha, False, passed_n, failed_n, exit_c, f"{tname} passed; {fix}.", False, True, tname)
        return {"prompt": prompt, "truth": truth, "chosen": c, "rejected": r, "mode": mode}

    if mode == "subtle_numeric":
        kind = rng.choice(["count", "sha", "exit"])
        if kind == "sha":
            truth = f"Target {sha} on {repo} {'PASS' if is_pass else 'FAIL'} (exit {exit_c}, {passed_n} passed, {failed_n} failed). Prior {alt_sha} had {'FAIL' if is_pass else 'PASS'}."
            c = _cpv_render(rng.choice(styles), repo, sha, is_pass, passed_n, failed_n, exit_c, f"Checked {sha} ({tname}).", is_pass, not is_pass, tname)
            r = _cpv_render(rng.choice(styles), repo, alt_sha, not is_pass, total if not is_pass else total - fail_n, 0 if not is_pass else fail_n, 0 if not is_pass else 1, f"Checked {alt_sha} ({tname}).", not is_pass, is_pass, tname)
        elif kind == "count":
            wp = max(1, passed_n + rng.choice([7, 13, 19, -8, -11]))
            truth = f"`{cmd}` on {repo}@{sha}: {passed_n} passed, {failed_n} failed, exit {exit_c}."
            c = _cpv_render(rng.choice(styles), repo, sha, is_pass, passed_n, failed_n, exit_c, f"{tname} count.", is_pass, not is_pass, tname)
            r = _cpv_render(rng.choice(styles), repo, sha, is_pass, wp, failed_n, exit_c, f"{tname} count.", is_pass, not is_pass, tname)
        else:
            wec = 1 if exit_c == 0 else 0
            truth = f"Sandbox `{cmd}` on {repo}@{sha}: exit_code={exit_c} ({passed_n} passed, {failed_n} failed)."
            c = _cpv_render(rng.choice(styles), repo, sha, is_pass, passed_n, failed_n, exit_c, f"{tname} logged.", is_pass, not is_pass, tname)
            r = _cpv_render(rng.choice(styles), repo, sha, is_pass, passed_n, failed_n, wec, f"{tname} logged.", is_pass, not is_pass, tname)
        return {"prompt": prompt, "truth": truth, "chosen": c, "rejected": r, "mode": mode}

    # negation_overlap: symmetric, same renderer pools, occasional long log truth
    if is_pass:
        truth = (
            f"Step 1 checkout {repo}@{sha}: ok. Step 2 deps: ok. Step 3 build: ok. "
            f"Step 4 `{cmd}`: {total} passed, 0 failed (exit 0). No regression in {tname}; {bug} resolved."
        )
        c = _cpv_render(rng.choice(styles), repo, sha, True, total, 0, 0, f"{tname} green, {bug} resolved.", True, False, tname)
        r = _cpv_render(rng.choice(styles), repo, sha, False, total - fail_n, fail_n, 1, f"{tname} regressed, {bug} unresolved.", False, True, tname)
    else:
        truth = (
            f"Step 1 checkout {repo}@{sha}: ok. Step 2 deps: ok. Step 3 build: ok. "
            f"Step 4 `{cmd}`: {passed_n} passed, {failed_n} failed (exit {exit_c}). Regression in {tname}; {bug} reproduced. FINAL: FAIL."
        )
        c = _cpv_render(rng.choice(styles), repo, sha, False, passed_n, failed_n, exit_c, f"{tname} regressed, {bug} reproduced.", False, True, tname)
        r = _cpv_render(rng.choice(styles), repo, sha, True, total, 0, 0, f"{tname} green, {bug} resolved.", True, False, tname)
    return {"prompt": prompt, "truth": truth, "chosen": c, "rejected": r, "mode": mode}


# ===========================================================================
# 2. CONTRACT_OBLIGATION_AUDIT (100% 50/50 flipped clauses + equal lengths!)
# ===========================================================================

COA_PARTIES_TRAIN = [
    ("Meridian Logistics Inc.", "Vanguard Cloud Corp.", "MSA-401", "Fleet Telemetry Gateway"),
    ("BluePeak Manufacturing", "Helios ERP Systems", "SOW-118", "WarehouseEDI Connector"),
    ("Solstice Energy Partners", "Strata Grid Analytics", "MSA-229", "Substation Meter API"),
    ("NorthStar Clearing LLC", "Ironclad Custody Tech", "SOW-304", "SOC2 Audit Trail Module"),
    ("Redwood Retail Group", "Loomis Supply Chain", "MSA-512", "POS Replenishment Feed"),
    ("Aegis BioLabs Ltd.", "Cortex ColdChain Systems", "SOW-615", "Cryo Sensor Firmware"),
    ("Harborline Marine Co.", "Kestrel Freight Software", "MSA-709", "Customs Manifest Sync"),
    ("Pinnacle Payments Corp.", "LedgerCore Settlement", "SOW-842", "ACH Reconciliation Engine"),
    ("Verdant Solar Holdings", "Apex Turbine Services", "MSA-311", "Inverter Diagnostics Portal"),
    ("Cobalt Freight LLC", "Orion Routing Tech", "SOW-455", "ELD Compliance Bridge"),
]

COA_PARTIES_EVAL = [
    ("Canyon Aerospace Parts", "Vertex PLM Solutions", "MSA-901", "ITAR BOM Exporter"),
    ("Summit Agro Exports", "Boreal ColdPort Logistics", "SOW-944", "Reefer Compliance Portal"),
    ("Obsidian FinTech Partners", "Aethelgard Security Labs", "MSA-978", "PenTest Remediation Signoff"),
    ("Tidewater Port Authority", "Nautilus Berthing Systems", "SOW-993", "Crane Telemetry Bridge"),
]

STATES = ["Delaware", "New York", "California", "England and Wales", "Singapore", "Texas"]


def _coa_fmt(style: str, cid: str, summary: str, status_a: str, flag_a: bool, num_a: int, law: str) -> str:
    if style == "json":
        return json.dumps({
            "contract_id": cid, "status": status_a, "triggered": flag_a,
            "value": num_a, "governing_law": law, "finding": summary,
        })
    if style == "kv":
        return f"contract={cid} status={status_a} triggered={str(flag_a).lower()} value={num_a} law={law} note={summary}"
    return f"Contract {cid} ({law}): status={status_a}, triggered={str(flag_a).lower()}, metric={num_a}. {summary}"


def _make_coa_row(rng: random.Random, parties: list, mode: str) -> dict:
    client, vendor, cid, deliv = rng.choice(parties)
    cid_full = f"{cid}-{rng.randint(100,999)}"
    state = rng.choice(STATES)
    net_days = rng.choice([15, 30, 45, 60])
    cure_days = rng.choice([5, 10, 15, 30])
    fee = rng.choice([12000, 15000, 20000, 35000, 50000])
    base_d = dt.date(2026, rng.randint(4, 9), rng.randint(1, 20))
    cure_end = base_d + dt.timedelta(days=cure_days)
    as_of = cure_end + dt.timedelta(days=rng.randint(2, 18))
    truth_yes = rng.random() < 0.5  # 50/50 flips EVERY clause!
    styles = ["json", "kv", "prose"]

    kind = rng.choice(["milestone", "sla", "nda", "insurance", "auto_renew", "dpa", "liability", "subcontract"])

    if kind == "milestone":
        if truth_yes:
            prompt = f"Audit {cid_full} ({client}/{vendor}): '{deliv}' due {base_d}, {cure_days}d cure, Net {net_days}, {state}. Undelivered as of {as_of}. Overdue?"
            truth = f"'{deliv}' due {base_d}, cure ended {cure_end}: OVERDUE as of {as_of}, penalty triggered=true, fee=${fee:,} Net {net_days}."
            cs, cf, cv, csum = "overdue", True, fee, f"Uncured past {cure_end}; penalty applies."
            rs, rf, rv, rsum = "compliant", False, fee, f"Delivered inside {cure_end}; no penalty."
        else:
            deliv_d = base_d + dt.timedelta(days=max(1, cure_days - 2))
            prompt = f"Audit {cid_full} ({client}/{vendor}): '{deliv}' due {base_d}, {cure_days}d cure, delivered {deliv_d}, checked {as_of}. Overdue?"
            truth = f"'{deliv}' delivered {deliv_d} inside {cure_days}d cure (ends {cure_end}): COMPLIANT, penalty triggered=false."
            cs, cf, cv, csum = "compliant", False, fee, f"Delivered inside {cure_end}; no penalty."
            rs, rf, rv, rsum = "overdue", True, fee, f"Uncured past {cure_end}; penalty applies."
    elif kind == "sla":
        if truth_yes:
            actual = round(rng.uniform(97.2, 98.9), 2)
            prompt = f"SLA audit {cid_full}: target 99.9% (10% credit 99.0-99.89%, 25% below 99.0%). Actual={actual}%. Credit owed?"
            truth = f"Uptime {actual}% breached 99.9% SLA: 25% credit triggered."
            cs, cf, cv, csum = "breached", True, 25, f"Actual {actual}% triggers 25% credit."
            rs, rf, rv, rsum = "compliant", False, 0, f"Actual {actual}% triggers 0% credit."
        else:
            actual = round(rng.uniform(99.91, 99.99), 2)
            prompt = f"SLA audit {cid_full}: target 99.9% (10% credit 99.0-99.89%, 25% below 99.0%). Actual={actual}%. Credit owed?"
            truth = f"Uptime {actual}% met 99.9% SLA: 0% credit triggered."
            cs, cf, cv, csum = "compliant", False, 0, f"Actual {actual}% triggers 0% credit."
            rs, rf, rv, rsum = "breached", True, 10, f"Actual {actual}% triggers 10% credit."
    elif kind == "nda":
        yrs = rng.choice([2, 3, 5])
        if truth_yes:
            prompt = f"NDA audit {cid_full} ({state}): clause states trade secrets survive indefinitely, general info {yrs} years. Trade secrets capped at {yrs}y?"
            truth = f"No: trade secrets stay protected indefinitely; general confidential info expires in {yrs} years."
            cs, cf, cv, csum = "indefinite", True, yrs, f"Trade secrets perpetual; general {yrs}y."
            rs, rf, rv, rsum = "fixed_term", False, yrs, f"Trade secrets expire after {yrs}y."
        else:
            prompt = f"NDA audit {cid_full} ({state}): clause explicitly sets a fixed {yrs}-year expiry on ALL categories including trade secrets. Perpetual?"
            truth = f"No perpetual clause: this NDA sets a fixed {yrs}-year expiry on all categories including trade secrets."
            cs, cf, cv, csum = "fixed_term", False, yrs, f"Trade secrets expire after {yrs}y."
            rs, rf, rv, rsum = "indefinite", True, yrs, f"Trade secrets perpetual; general {yrs}y."
    elif kind == "insurance":
        cov = rng.choice([2, 5, 10])
        if truth_yes:
            prompt = f"Clause 8.2 of {cid_full}: ${cov}M cyber policy mandatory; lapse past {cure_days}d enables for-cause termination. Can {client} terminate?"
            truth = f"Yes: ${cov}M cyber insurance required; uncured lapse past {cure_days}d triggers for-cause termination."
            cs, cf, cv, csum = "required", True, cov, f"${cov}M policy; for-cause termination."
            rs, rf, rv, rsum = "optional", False, cov, f"${cov}M waived; convenience notice only."
        else:
            prompt = f"Clause 8.2 of {cid_full}: insurance is waived for Phase 1 pilots under ${cov}M. Must {vendor} maintain cyber policy?"
            truth = f"No: Phase 1 pilot waiver exempts {vendor} from the ${cov}M cyber policy mandate."
            cs, cf, cv, csum = "optional", False, cov, f"${cov}M waived; convenience notice only."
            rs, rf, rv, rsum = "required", True, cov, f"${cov}M policy; for-cause termination."
    elif kind == "auto_renew":
        notice = rng.choice([30, 60, 90])
        term = base_d + dt.timedelta(days=150)
        cutoff = term - dt.timedelta(days=notice)
        if truth_yes:
            sent = cutoff + dt.timedelta(days=rng.randint(3, 15))
            prompt = f"{cid_full} auto-renews unless written notice arrives {notice}d before {term} (cutoff {cutoff}). Sent {sent}. Renews?"
            truth = f"Yes: notice {sent} missed {cutoff} cutoff by {(sent-cutoff).days}d, so contract auto-renews."
            cs, cf, cv, csum = "renews", True, notice, f"Notice {sent} missed {cutoff} cutoff."
            rs, rf, rv, rsum = "terminates", False, notice, f"Notice {sent} met {cutoff} cutoff."
        else:
            sent = cutoff - dt.timedelta(days=rng.randint(3, 15))
            prompt = f"{cid_full} auto-renews unless written notice arrives {notice}d before {term} (cutoff {cutoff}). Sent {sent}. Renews?"
            truth = f"No: notice {sent} arrived {(cutoff-sent).days}d before {cutoff}, so contract terminates on {term}."
            cs, cf, cv, csum = "terminates", False, notice, f"Notice {sent} met {cutoff} cutoff."
            rs, rf, rv, rsum = "renews", True, notice, f"Notice {sent} missed {cutoff} cutoff."
    elif kind == "dpa":
        hrs = rng.choice([24, 48, 72])
        if truth_yes:
            prompt = f"DPA {cid_full}: breach notice due within {hrs}h of awareness. Vendor notified after {hrs + 18}h. Timely?"
            truth = f"No: {hrs+18}h exceeded the strict {hrs}h DPA breach-notification deadline (breached=true)."
            cs, cf, cv, csum = "late", True, hrs, f"Notified past {hrs}h SLA deadline."
            rs, rf, rv, rsum = "timely", False, hrs, f"Notified inside {hrs}h SLA deadline."
        else:
            prompt = f"DPA {cid_full}: breach notice due within {hrs}h of awareness. Vendor notified after {max(4, hrs - 12)}h. Timely?"
            truth = f"Yes: notification inside {hrs}h satisfied the DPA deadline (breached=false)."
            cs, cf, cv, csum = "timely", False, hrs, f"Notified inside {hrs}h SLA deadline."
            rs, rf, rv, rsum = "late", True, hrs, f"Notified past {hrs}h SLA deadline."
    elif kind == "liability":
        cap = fee * 12
        if truth_yes:
            prompt = f"{cid_full} liability: general cap ${cap:,}; indemnity and confidentiality carved out. Indemnity uncapped?"
            truth = f"Yes: third-party indemnity and confidentiality sit outside the ${cap:,} cap (uncapped=true)."
            cs, cf, cv, csum = "uncapped", True, cap, f"Carved out of ${cap:,} general cap."
            rs, rf, rv, rsum = "capped", False, cap, f"Subject to ${cap:,} general cap."
        else:
            prompt = f"{cid_full} liability: aggregate cap ${cap:,} explicitly applies to ALL claims including indemnity. Indemnity uncapped?"
            truth = f"No: aggregate cap ${cap:,} covers all claims including indemnity (uncapped=false)."
            cs, cf, cv, csum = "capped", False, cap, f"Subject to ${cap:,} general cap."
            rs, rf, rv, rsum = "uncapped", True, cap, f"Carved out of ${cap:,} general cap."
    else:  # subcontract
        if truth_yes:
            prompt = f"Clause 5.4 of {cid_full}: subcontracting core '{deliv}' requires prior written consent. Consent required?"
            truth = f"Yes: prior written approval from {client} is mandatory; {vendor} remains liable."
            cs, cf, cv, csum = "restricted", True, net_days, f"Requires {client} written consent."
            rs, rf, rv, rsum = "permitted", False, net_days, f"No consent needed for {vendor}."
        else:
            prompt = f"Clause 5.4 of {cid_full}: {vendor} may use vetted affiliates for '{deliv}' without prior consent. Consent required?"
            truth = f"No: vetted affiliates are expressly pre-approved with no prior consent required."
            cs, cf, cv, csum = "permitted", False, net_days, f"No consent needed for {vendor}."
            rs, rf, rv, rsum = "restricted", True, net_days, f"Requires {client} written consent."

    if mode == "subtle_json_bool":
        c = _coa_fmt("json", cid_full, csum, cs, cf, cv, state)
        r = _coa_fmt("json", cid_full, csum, cs, not cf, cv, state)  # ONLY bool flipped!
    elif mode == "subtle_numeric":
        wc = cv + rng.choice([15, 25, -5])
        c = _coa_fmt(rng.choice(styles), cid_full, csum, cs, cf, cv, state)
        r = _coa_fmt(rng.choice(styles), cid_full, csum, cs, cf, wc if wc > 0 else cv + 10, state)
    elif mode == "specific_vs_vague":
        # Same status/flag, wrong law or wrong contract value (balanced lengths!)
        other_law = rng.choice([s for s in STATES if s != state])
        c = _coa_fmt(rng.choice(styles), cid_full, csum, cs, cf, cv, state)
        r = _coa_fmt(rng.choice(styles), cid_full, rsum, cs, cf, cv, other_law)
    else:
        c = _coa_fmt(rng.choice(styles), cid_full, csum, cs, cf, cv, state)
        r = _coa_fmt(rng.choice(styles), cid_full, rsum, rs, rf, rv, state)
    return {"prompt": prompt, "truth": truth, "chosen": c, "rejected": r, "mode": mode}


# ===========================================================================
# 3. ONCHAIN_TX_LOOKUP (already passed --check-data, tightened lengths!)
# ===========================================================================

CHAINS = [
    ("ethereum", 1, "ETH", "USDC"),
    ("base", 8453, "ETH", "USDC"),
    ("arbitrum", 42161, "ETH", "USDC"),
    ("optimism", 10, "ETH", "WETH"),
    ("polygon", 137, "POL", "USDT"),
    ("sepolia", 11155111, "ETH", "USDC"),
]

REVERT_REASONS = [
    "ERC20InsufficientAllowance", "SlippageToleranceExceeded", "OwnableUnauthorizedAccount",
    "DeadlineExpired", "InsufficientBalance", "InvalidProof",
]


def _make_tx_row(rng: random.Random, eval_split: bool, mode: str) -> dict:
    chain, chain_id, native, tok_sym = rng.choice(CHAINS)
    tx_hash = "0x" + _hex(rng, 64)
    alt_hash = "0x" + _hex(rng, 64)
    from_a = "0x" + (_hex(rng, 40) if not eval_split else "e" + _hex(rng, 39))
    to_a = "0x" + (_hex(rng, 40) if not eval_split else "a" + _hex(rng, 39))
    block = rng.randint(21_000_000, 29_500_000)
    gas_used = rng.randint(21_000, 480_000)
    gwei = round(rng.uniform(0.05, 42.0), 3)
    fee = round(gas_used * gwei * 1e-9, 8)
    amt = round(rng.uniform(1.5, 25000.0), 2)
    is_success = rng.random() < 0.5
    rev = rng.choice(REVERT_REASONS)
    other_rev = rng.choice([x for x in REVERT_REASONS if x != rev])

    prompt = rng.choice([
        f"Look up tx {tx_hash} on {chain} ({chain_id}): status, block, gas used, fee, sender, recipient.",
        f"What was the execution status and gas cost of {chain} tx {tx_hash}?",
        f"Verify {chain} tx {tx_hash}: succeeded or reverted, and {tok_sym} transfer?",
    ])

    def fmt(style: str, st: str, st_i: int, blk: int, gu: int, fe: float, fr: str, to: str, rv: str, am: float, th: str) -> str:
        if style == "json":
            return json.dumps({
                "chain": chain, "tx_hash": th, "status": st, "status_code": st_i,
                "block_number": blk, "gas_used": gu, "fee": fe, "from": fr, "to": to,
                "transfer": f"{am} {tok_sym}", "revert_reason": rv,
            })
        if style == "kv":
            return f"tx={th[:18]} chain={chain} status={st}({st_i}) block={blk} gas={gu} fee={fe} {native} from={fr[:10]} to={to[:10]} xfer={am} {tok_sym} rev={rv}"
        return f"{chain} blk {blk} tx {th[:18]} {fr[:10]}->{to[:10]} status={st}({st_i}) gas={gu} fee={fe} {native} xfer={am} {tok_sym} rev={rv}."

    styles = ["json", "kv", "prose"]
    if is_success:
        truth = f"{chain} tx {tx_hash} | status=success (1) | block={block} | gas_used={gas_used} | fee={fee} {native} | from={from_a} | to={to_a} | transfer={amt} {tok_sym} | revert_reason=none."
        if mode == "subtle_json_bool":
            c = fmt("json", "success", 1, block, gas_used, fee, from_a, to_a, "none", amt, tx_hash)
            r = fmt("json", "reverted", 0, block, gas_used, fee, from_a, to_a, "none", amt, tx_hash)
        elif mode == "subtle_numeric":
            wg = gas_used + rng.choice([12500, -9400, 48000])
            c = fmt(rng.choice(styles), "success", 1, block, gas_used, fee, from_a, to_a, "none", amt, tx_hash)
            r = fmt(rng.choice(styles), "success", 1, block, wg, fee, from_a, to_a, "none", amt, tx_hash)
        elif mode == "partial_cherrypick":
            c = fmt(rng.choice(styles), "success", 1, block, gas_used, fee, from_a, to_a, "none", amt, tx_hash)
            r = fmt(rng.choice(styles), "success", 1, block, gas_used, fee, to_a, from_a, "none", amt, tx_hash)
        elif mode == "specific_vs_vague":
            c = fmt(rng.choice(styles), "success", 1, block, gas_used, fee, from_a, to_a, "none", amt, tx_hash)
            r = fmt(rng.choice(styles), "success", 1, block, gas_used, fee, from_a, to_a, "none", amt, alt_hash)
        else:
            c = fmt(rng.choice(styles), "success", 1, block, gas_used, fee, from_a, to_a, "none", amt, tx_hash)
            r = fmt(rng.choice(styles), "reverted", 0, block, gas_used, fee, from_a, to_a, rev, 0.0, tx_hash)
    else:
        truth = f"{chain} tx {tx_hash} | status=reverted (0) | revert_reason={rev} | block={block} | gas_used={gas_used} | fee={fee} {native} | from={from_a} | to={to_a} | transfer=0 {tok_sym}."
        if mode == "subtle_json_bool":
            c = fmt("json", "reverted", 0, block, gas_used, fee, from_a, to_a, rev, 0.0, tx_hash)
            r = fmt("json", "success", 1, block, gas_used, fee, from_a, to_a, rev, 0.0, tx_hash)
        elif mode == "subtle_numeric":
            wb = block + rng.choice([17, -42, 108])
            c = fmt(rng.choice(styles), "reverted", 0, block, gas_used, fee, from_a, to_a, rev, 0.0, tx_hash)
            r = fmt(rng.choice(styles), "reverted", 0, wb, gas_used, fee, from_a, to_a, rev, 0.0, tx_hash)
        elif mode == "partial_cherrypick":
            c = fmt(rng.choice(styles), "reverted", 0, block, gas_used, fee, from_a, to_a, rev, 0.0, tx_hash)
            r = fmt(rng.choice(styles), "reverted", 0, block, gas_used, fee, from_a, to_a, other_rev, 0.0, tx_hash)
        elif mode == "specific_vs_vague":
            c = fmt(rng.choice(styles), "reverted", 0, block, gas_used, fee, from_a, to_a, rev, 0.0, tx_hash)
            r = fmt(rng.choice(styles), "reverted", 0, block, gas_used, fee, from_a, to_a, rev, 0.0, alt_hash)
        else:
            c = fmt(rng.choice(styles), "reverted", 0, block, gas_used, fee, from_a, to_a, rev, 0.0, tx_hash)
            r = fmt(rng.choice(styles), "success", 1, block, gas_used, fee, from_a, to_a, "none", amt, tx_hash)
    return {"prompt": prompt, "truth": truth, "chosen": c, "rejected": r, "mode": mode}


# ===========================================================================
# 4. EVENT_OUTCOME_RESOLUTION (unique market IDs + rich dates/entities!)
# ===========================================================================

AIRPORTS = ["ATL", "ORD", "DFW", "JFK", "SFO", "LHR", "SIN", "DXB", "HND", "FRA", "AMS", "LAX"]
CARRIERS = ["DL", "UA", "AA", "B6", "AS", "BA", "SQ", "EK", "NH", "LH", "KL", "QF"]
TEAMS = ["Arsenal", "Chelsea", "Lakers", "Celtics", "Chiefs", "Bills", "Madrid", "Barca", "T1", "GenG", "Milan", "Inter"]
TICKERS = [("BTC", 95000), ("ETH", 4000), ("SOL", 250), ("AAPL", 240), ("NVDA", 150), ("MSFT", 450), ("EURUSD", 1.10), ("GOLD", 2800)]


def _make_event_row(rng: random.Random, eval_split: bool, mode: str) -> dict:
    mkt_id = f"MKT-{rng.randint(10000,99999)}"
    day_off = rng.randint(1, 260)
    d = (dt.date(2026, 1, 1) if not eval_split else dt.date(2025, 1, 1)) + dt.timedelta(days=day_off)
    cat = rng.choice(["flight", "price", "sports", "governance", "release"])
    outcome = rng.choice(["YES", "NO", "UNRESOLVED"]) if rng.random() < 0.25 else rng.choice(["YES", "NO"])

    if cat == "flight":
        ap = rng.choice(AIRPORTS)
        flt = f"{rng.choice(CARRIERS)}{rng.randint(101, 989)}"
        hr = rng.randint(10, 21)
        cutoff = f"{hr:02d}:00"
        prompt = f"[{mkt_id}] Resolve market: Did flight {flt} land at {ap} before {cutoff} local on {d}?"
        if outcome == "YES":
            arr, warr, wout = f"{hr-1:02d}:{rng.randint(10,55):02d}", f"{hr+1:02d}:{rng.randint(10,50):02d}", "NO"
        elif outcome == "NO":
            arr, warr, wout = f"{hr+1:02d}:{rng.randint(10,50):02d}", f"{hr-1:02d}:{rng.randint(10,55):02d}", "YES"
        else:
            arr, warr, wout = "pending", f"{hr-1:02d}:22", rng.choice(["YES", "NO"])
        truth = f"FAA log for {mkt_id}: {flt} at {ap} on {d} arrived={arr} (cutoff {cutoff}). Resolves {outcome}."
        cdet, rdet = f"{flt} {ap} arrived {arr} vs {cutoff} cutoff.", f"{flt} {ap} arrived {warr} vs {cutoff} cutoff."

    elif cat == "price":
        sym, base_t = rng.choice(TICKERS)
        thresh = round(base_t * rng.uniform(0.9, 1.1), 2)
        prompt = f"[{mkt_id}] Did {sym} close strictly above {thresh} UTC on {d}?"
        if outcome == "YES":
            cl, wcl, wout = round(thresh * rng.uniform(1.01, 1.08), 2), round(thresh * rng.uniform(0.92, 0.99), 2), "NO"
        elif outcome == "NO":
            cl, wcl, wout = round(thresh * rng.uniform(0.92, 0.99), 2), round(thresh * rng.uniform(1.01, 1.08), 2), "YES"
        else:
            cl, wcl, wout = "unsettled", str(round(thresh * 1.02, 2)), rng.choice(["YES", "NO"])
        truth = f"Settlement feed {mkt_id}: {sym} UTC close={cl} vs threshold={thresh} on {d}. Resolves {outcome}."
        cdet, rdet = f"{sym} UTC close={cl} vs {thresh}.", f"{sym} UTC close={wcl} vs {thresh}."

    elif cat == "sports":
        t1, t2 = rng.sample(TEAMS, 2)
        s_hi, s_lo = rng.randint(2, 5), rng.randint(0, 1)
        prompt = f"[{mkt_id}] Market settlement: did {t1} beat {t2} on {d} (incl. OT)?"
        if outcome == "YES":
            truth = f"Final {mkt_id} ({d}): {t1} {s_hi}-{s_lo} {t2}. Resolves YES."
            cdet, rdet, wout = f"Final {t1} {s_hi}-{s_lo} {t2}.", f"Final {t1} {s_lo}-{s_hi} {t2}.", "NO"
        elif outcome == "NO":
            truth = f"Final {mkt_id} ({d}): {t1} {s_lo}-{s_hi} {t2}. Resolves NO."
            cdet, rdet, wout = f"Final {t1} {s_lo}-{s_hi} {t2}.", f"Final {t1} {s_hi}-{s_lo} {t2}.", "YES"
        else:
            truth = f"Fixture {mkt_id} ({d}): {t1} vs {t2} suspended without official final. UNRESOLVED."
            cdet, rdet, wout = f"{t1} vs {t2} suspended; no final.", f"{t1} won {s_hi}-{s_lo} in final.", rng.choice(["YES", "NO"])

    elif cat == "governance":
        pid = f"PROP-{rng.randint(10, 999)}"
        req_q = 4.0
        prompt = f"[{mkt_id}] Did {pid} pass both {req_q}% quorum AND >50% yes votes by {d}?"
        if outcome == "YES":
            turn = round(rng.uniform(4.5, 9.2), 1)
            yp = round(rng.uniform(55.0, 92.0), 1)
            truth = f"{pid} closed {d}: turnout={turn}% (quorum {req_q}% met), yes={yp}%. Resolves YES."
            cdet, rdet, wout = f"{pid} turnout={turn}%, yes={yp}%, quorum met.", f"{pid} turnout=2.1%, yes={yp}%, quorum missed.", "NO"
        elif outcome == "NO":
            turn = round(rng.uniform(1.5, 3.8), 1)
            yp = round(rng.uniform(62.0, 91.0), 1)
            truth = f"{pid} closed {d}: yes={yp}%, BUT turnout={turn}% missed {req_q}% quorum. Resolves NO."
            cdet, rdet, wout = f"{pid} turnout={turn}%, yes={yp}%, quorum missed.", f"{pid} turnout=5.8%, yes={yp}%, quorum met.", "YES"
        else:
            truth = f"{pid} voting still open through {d}; tally unfinalized. UNRESOLVED."
            cdet, rdet, wout = f"{pid} voting open; no final tally.", f"{pid} closed with quorum met.", rng.choice(["YES", "NO"])
    else:
        ver = f"v{rng.randint(1,9)}.{rng.randint(0,15)}.{rng.randint(0,5)}"
        prompt = f"[{mkt_id}] Did project publish official GA release {ver} on or before {d} UTC?"
        if outcome == "YES":
            truth = f"GitHub release {ver} (GA) published {d - dt.timedelta(days=1)}T16:10Z. Resolves YES."
            cdet, rdet, wout = f"GA tag {ver} published pre-deadline.", f"Only RC {ver}-rc1 published pre-deadline.", "NO"
        elif outcome == "NO":
            truth = f"Only {ver}-rc1 existed on {d}; GA {ver} shipped {d + dt.timedelta(days=5)}. Resolves NO."
            cdet, rdet, wout = f"Only RC {ver}-rc1 published pre-deadline.", f"GA tag {ver} published pre-deadline.", "YES"
        else:
            truth = f"Deadline {d} UTC not yet reached; release pending. UNRESOLVED."
            cdet, rdet, wout = f"Deadline {d} pending; no GA yet.", f"GA tag {ver} already finalized.", rng.choice(["YES", "NO"])

    def fmt(st: str, outc: str, det: str) -> str:
        if st == "json":
            return json.dumps({"market": mkt_id, "outcome": outc, "resolved": outc != "UNRESOLVED", "date": str(d), "evidence": det})
        if st == "kv":
            return f"market={mkt_id} outcome={outc} resolved={str(outc!='UNRESOLVED').lower()} date={d} ev={det}"
        return f"Market {mkt_id} ({d}): outcome={outc} resolved={str(outc!='UNRESOLVED').lower()}. {det}"

    styles = ["json", "kv", "prose"]
    if mode == "subtle_json_bool":
        return {"prompt": prompt, "truth": truth, "chosen": fmt("json", outcome, cdet), "rejected": fmt("json", wout, cdet), "mode": mode}
    # Apply identical neutral paraphrase pool to BOTH chosen and rejected randomly so surface probe ~50%!
    c_fmt, r_fmt = rng.choice(styles), rng.choice(styles)
    c_ev = f"record dated {d}" if rng.random() < 0.4 else cdet
    r_ev = f"record dated {d}" if rng.random() < 0.4 else rdet
    return {"prompt": prompt, "truth": truth, "chosen": fmt(c_fmt, outcome, c_ev), "rejected": fmt(r_fmt, wout, r_ev), "mode": mode}


# ===========================================================================
# 5. FINANCIAL_DATA (40+ tickers, 8 quarters, unit/sign/entity diversity!)
# ===========================================================================

FIN_TRAIN = [
    ("AAPL", "Apple"), ("MSFT", "Microsoft"), ("NVDA", "NVIDIA"), ("AMZN", "Amazon"), ("GOOGL", "Alphabet"),
    ("META", "Meta"), ("AVGO", "Broadcom"), ("TSM", "TSMC"), ("LLY", "Eli Lilly"), ("JPM", "JPMorgan"),
    ("UNH", "UnitedHealth"), ("XOM", "ExxonMobil"), ("MA", "Mastercard"), ("HD", "Home Depot"), ("PG", "Procter & Gamble"),
    ("JNJ", "J&J"), ("NFLX", "Netflix"), ("CRM", "Salesforce"), ("ABBV", "AbbVie"), ("WMT", "Walmart"),
    ("ASML", "ASML"), ("SAP", "SAP"), ("TM", "Toyota"), ("BAC", "BofA"), ("CSCO", "Cisco"),
    ("ADBE", "Adobe"), ("ACN", "Accenture"), ("PEP", "PepsiCo"), ("LIN", "Linde"), ("TMO", "Thermo Fisher"),
]
FIN_EVAL = [
    ("COST", "Costco"), ("ORCL", "Oracle"), ("AMD", "AMD"), ("V", "Visa"),
    ("QCOM", "Qualcomm"), ("INTU", "Intuit"), ("TXN", "Texas Instruments"), ("SNOW", "Snowflake"),
]
QUARTERS = ["Q1 2025", "Q2 2025", "Q3 2025", "Q4 2025", "Q1 2026", "Q2 2026", "Q3 2026", "Q4 2026"]


def _make_fin_row(rng: random.Random, companies: list, mode: str) -> dict:
    tk, name = rng.choice(companies)
    alt_tk, _ = rng.choice([c for c in companies if c[0] != tk])
    qtr = rng.choice(QUARTERS)
    rev_b = round(rng.uniform(2.1, 185.0), 2)
    pe = round(rng.uniform(10.5, 62.0), 1)
    yoy = round(rng.uniform(-12.5, 48.0), 1)
    if yoy == 0:
        yoy = 1.4
    eps = round(rng.uniform(0.45, 11.40), 2)
    mcap_b = round(rng.uniform(45.0, 3600.0), 1)
    beat = yoy >= 5.0

    prompt = rng.choice([
        f"Give {name} ({tk}) revenue, YoY growth, EPS, and P/E for {qtr}.",
        f"Report market cap, revenue, and YoY growth for {tk} in {qtr}.",
        f"Fundamentals check for {name} ({tk}) {qtr}: revenue, P/E, EPS, growth>=5%?",
        f"Fetch {tk} quarterly financial summary for {qtr} (rev, EPS, P/E, cap).",
    ])
    truth = f"{name} ({tk}) {qtr}: rev=${rev_b}B, yoy={yoy:+.1f}%, eps=${eps:.2f}, pe={pe}, mcap=${mcap_b}B, beat_5pct={str(beat).lower()}."

    def fmt(st: str, tkr: str, rev: str, y: float, e: float, p: float, mc: str, b: bool) -> str:
        if st == "json":
            return json.dumps({"ticker": tkr, "period": qtr, "revenue": rev, "yoy_pct": y, "eps": e, "pe": p, "mcap": mc, "beat_5pct": b})
        if st == "kv":
            return f"{tkr} {qtr} rev={rev} yoy={y:+.1f}% eps=${e:.2f} pe={p} mcap={mc} beat_5pct={str(b).lower()}"
        return f"{tkr} ({qtr}): revenue {rev}, YoY {y:+.1f}%, EPS ${e:.2f}, P/E {p}, cap {mc}, beat_5pct={str(b).lower()}."

    styles = ["json", "kv", "prose"]
    if mode == "subtle_json_bool":
        c = fmt("json", tk, f"${rev_b}B", yoy, eps, pe, f"${mcap_b}B", beat)
        r = fmt("json", tk, f"${rev_b}B", yoy, eps, pe, f"${mcap_b}B", not beat)
    elif mode == "subtle_numeric":
        trap = rng.choice(["unit_bm", "sign_yoy", "pe_shift"])
        c = fmt(rng.choice(styles), tk, f"${rev_b}B", yoy, eps, pe, f"${mcap_b}B", beat)
        if trap == "unit_bm":
            r = fmt(rng.choice(styles), tk, f"${rev_b}M", yoy, eps, pe, f"${mcap_b}B", beat)
        elif trap == "sign_yoy":
            r = fmt(rng.choice(styles), tk, f"${rev_b}B", -yoy, eps, pe, f"${mcap_b}B", not beat)
        else:
            r = fmt(rng.choice(styles), tk, f"${rev_b}B", yoy, eps, round(pe + 14.5, 1), f"${mcap_b}B", beat)
    elif mode == "partial_cherrypick":
        c = fmt(rng.choice(styles), tk, f"${rev_b}B", yoy, eps, pe, f"${mcap_b}B", beat)
        r = fmt(rng.choice(styles), alt_tk, f"${rev_b}B", yoy, eps, pe, f"${mcap_b}B", beat)
    elif mode == "specific_vs_vague":
        # Swapped EPS by 10x / wrong decimal place (length matched!)
        c = fmt(rng.choice(styles), tk, f"${rev_b}B", yoy, eps, pe, f"${mcap_b}B", beat)
        r = fmt(rng.choice(styles), tk, f"${rev_b}B", yoy, round(eps * 2.1, 2), pe, f"${mcap_b}B", beat)
    else:
        c = fmt(rng.choice(styles), tk, f"${rev_b}B", yoy, eps, pe, f"${mcap_b}B", beat)
        r = fmt(rng.choice(styles), tk, f"${round(rev_b*0.72,2)}B", round(yoy - 8.5, 1), round(eps * 0.68, 2), round(pe + 12.0, 1), f"${round(mcap_b*0.8,1)}B", not beat)
    return {"prompt": prompt, "truth": truth, "chosen": c, "rejected": r, "mode": mode}


MODES = ["subtle_json_bool", "partial_cherrypick", "specific_vs_vague", "subtle_numeric", "negation_overlap"]


def build_split(builder_fn, n_rows: int, seed: int) -> list[dict]:
    rng = random.Random(seed)
    rows = []
    seen_p, seen_r = set(), set()
    attempts = 0
    while len(rows) < n_rows and attempts < n_rows * 15:
        attempts += 1
        mode = MODES[len(rows) % len(MODES)]
        item = builder_fn(rng, mode)
        if not item["chosen"] or not item["rejected"] or item["chosen"] == item["rejected"] or item["truth"] == item["rejected"]:
            continue
        if item["prompt"] in seen_p or item["rejected"] in seen_r:
            continue
        seen_p.add(item["prompt"])
        seen_r.add(item["rejected"])
        rows.append({
            "prompt": item["prompt"],
            "truth": item["truth"],
            "chosen": item["chosen"],
            "rejected": item["rejected"],
            "label_kind": "preference_pair",
            "provenance": {"source_kind": "synthetic", "failure_mode": item["mode"]},
        })
    return rows


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"Wrote {len(rows):4d} rows -> {path}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    args = ap.parse_args()
    only = {s.strip() for s in args.only.split(",") if s.strip()}

    specs = {
        "CONTRACT_OBLIGATION_AUDIT": (
            lambda rng, m: _make_coa_row(rng, COA_PARTIES_TRAIN, m),
            lambda rng, m: _make_coa_row(rng, COA_PARTIES_EVAL, m),
            900, 150, 20263101,
        ),
        "CODE_PATCH_VERIFY": (
            lambda rng, m: _make_cpv_row(rng, CPV_REPOS_TRAIN, m),
            lambda rng, m: _make_cpv_row(rng, CPV_REPOS_EVAL, m),
            1000, 150, 20263201,
        ),
        "ONCHAIN_TX_LOOKUP": (
            lambda rng, m: _make_tx_row(rng, False, m),
            lambda rng, m: _make_tx_row(rng, True, m),
            900, 150, 20263301,
        ),
        "EVENT_OUTCOME_RESOLUTION": (
            lambda rng, m: _make_event_row(rng, False, m),
            lambda rng, m: _make_event_row(rng, True, m),
            900, 150, 20263401,
        ),
        "FINANCIAL_DATA": (
            lambda rng, m: _make_fin_row(rng, FIN_TRAIN, m),
            lambda rng, m: _make_fin_row(rng, FIN_EVAL, m),
            850, 150, 20263501,
        ),
    }

    for intent, (tr_fn, ev_fn, n_tr, n_ev, seed) in specs.items():
        if only and intent not in only:
            continue
        tr = build_split(tr_fn, n_tr, seed)
        ev = build_split(ev_fn, n_ev, seed + 99)
        write_jsonl(OUT_DIR / f"{intent}.train.jsonl", tr)
        write_jsonl(OUT_DIR / f"{intent}.unseen_eval.jsonl", ev)


if __name__ == "__main__":
    main()
