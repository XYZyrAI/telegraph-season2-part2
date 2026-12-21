#!/usr/bin/env python3
"""
1. Verify training-base classifier head matches foundation/head.safetensors (sanity check).
2. Diagnose our 3 existing trained adapters vs Foundation on genuinely Out-Of-Distribution (OOD)
   realistic pairs (different phrasing/structure from generate_adapter_datasets.py).
"""
import gc
import json
import sys
from pathlib import Path

import torch
from peft import PeftModel
from safetensors import safe_open
from safetensors.numpy import load_file
from transformers import AutoModelForSequenceClassification

KIT = Path.home() / "tg-tools" / "telegraph-wasm-baseline"
sys.path.insert(0, str(KIT))
from float_runtime.train_adapter import load_foundation_tokenizer, render_with_ref

# ---------------------------------------------------------------------------
# Realistic OOD Diagnostic Pairs (varied human/miner prose, NOT our templates)
# ---------------------------------------------------------------------------

CPV_OOD = [
    {
        "prompt": "Apply this patch to fix division by zero in pkg/math/avg.go and verify go test ./pkg/math exits 0 with no regressions.",
        "truth": "After applying the patch, pkg/math tests pass (14/14, exit 0). Division by zero on empty slices now returns 0 instead of panicking.",
        "chosen": "The patch cleanly fixes the empty-slice panic: avg([]float64{}) now returns 0 and all 14 tests in pkg/math pass with exit code 0.",
        "rejected": "The patch adds a guard in pkg/math/avg.go, and go test ./pkg/math exits 1 because TestAvgEmpty still expects a panic on empty input.",
    },
    {
        "prompt": "Does commit 9f2c1a4 in org/web-api resolve the CORS preflight 403 bug without breaking existing auth tests?",
        "truth": "Commit 9f2c1a4 fails CI: TestAuthMiddleware/RejectsBadOrigin now fails with status 200 instead of 403. The CORS bug is fixed but auth regressed.",
        "chosen": "Verification failed. Although preflight requests now succeed, commit 9f2c1a4 introduces a regression in TestAuthMiddleware/RejectsBadOrigin (expected 403, got 200).",
        "rejected": "Commit 9f2c1a4 resolves the CORS preflight 403 bug and the entire auth test suite passes with zero regressions.",
    },
    {
        "prompt": "Build and run pytest tests/test_parser.py on branch fix/utf8-bom. Confirm whether BOM stripping works.",
        "truth": "pytest tests/test_parser.py passed: 28 passed in 0.41s. UTF-8 BOM stripping test passes.",
        "chosen": "All 28 parser unit tests finished green in 0.41 seconds, confirming BOM headers are stripped properly before JSON decoding.",
        "rejected": "Unable to verify: pytest crashed during collection with SyntaxError in tests/test_parser.py line 14.",
    },
    {
        "prompt": "Verify PR #412 (fix retry backoff overflow in client.rs) with cargo test --release.",
        "truth": "cargo test --release ran 63 tests; 62 passed, 1 failed (backoff::overflow_cap panicked with attempt to multiply with overflow).",
        "chosen": "The build succeeded, however PR #412 did NOT fix the bug: backoff::overflow_cap still panics in release/debug check (62 passed, 1 failed).",
        "rejected": "cargo test --release completed cleanly with 63 passing tests and 0 failures; backoff overflow is fully resolved.",
    },
    {
        "prompt": "Check if the hotfix commit e812b03 fixes the SQL injection vector in search.py and keeps integration tests green.",
        "truth": "Hotfix e812b03 parameterizes the query, closing the SQL injection test (test_sqli_payload passes). All 19 integration tests pass.",
        "chosen": "Confirmed fixed: parameterized queries block the SQLi payload in test_sqli_payload and all 19 integration tests succeeded.",
        "rejected": "Hotfix e812b03 still interpolates raw user input into the SQL string, leaving test_sqli_payload failing.",
    },
    {
        "prompt": "Run npm test on PR #88 (debounce timer leak on React unmount). Does the patch fix the leak?",
        "truth": "PR #88 adds clearTimeout in the cleanup hook. npm test passes 47/47 including the unmount timer leak regression test.",
        "chosen": "{\"status\":\"pass\",\"exit_code\":0,\"summary\":\"Cleanup hook clears pending debounce timer on unmount; all 47 Jest specs pass.\"}",
        "rejected": "{\"status\":\"fail\",\"exit_code\":1,\"summary\":\"Pending timer still fires after component unmount causing act() warning in test suite.\"}",
    },
    {
        "prompt": "Validate commit 3a7d5e1 for the TLS certificate expiry parser in Java. Report build and JUnit results.",
        "truth": "Maven compile failed with error: incompatible types: Instant cannot be converted to Date at CertParser.java:72. Tests did not run.",
        "chosen": "Build broken at compile stage (CertParser.java:72 incompatible types Instant vs Date). JUnit suite was never executed.",
        "rejected": "Maven build succeeded and all JUnit tests for the TLS expiry parser passed cleanly.",
    },
    {
        "prompt": "Did commit 1b04c8f resolve the race condition reported under go test -race ./cache/...?",
        "truth": "go test -race ./cache/... completed with no data races detected (PASS ok ./cache 1.84s).",
        "chosen": "Yes, running the cache tests with the Go race detector reports zero races and exits 0 in 1.84s.",
        "rejected": "No, go test -race ./cache/... still emits WARNING: DATA RACE on concurrent map write in cache/store.go:118.",
    },
    {
        "prompt": "Sandbox-test patch 55aa102 for negative invoice discount handling. Report verdict.",
        "truth": "Patch rejects negative discounts with ValueError, passing test_negative_discount. However test_zero_discount now fails because the check used <= 0 instead of < 0.",
        "chosen": "Partial/failed patch: negative discounts are rejected, but using <= 0 broke zero-discount invoices (test_zero_discount fails).",
        "rejected": "Patch 55aa102 passes both negative and zero discount tests with no regressions.",
    },
    {
        "prompt": "Verify Forge tests on Vault.sol patch preventing reentrancy in withdraw().",
        "truth": "forge test passed 31/31 tests including testReentrancyBlocked. Gas snapshot unchanged within 2%.",
        "chosen": "Verified: all 31 Foundry tests pass, reentrancy attack vector reverts as expected in testReentrancyBlocked.",
        "rejected": "Exploit test testReentrancyBlocked failed: attacker contract drained vault balance during withdraw callback.",
    },
    {
        "prompt": "Check whether the Dockerfile patch shrinks image build failures on Alpine ARM64.",
        "truth": "Image build still fails on linux/arm64 at step RUN pip install cryptography due to missing musl-dev and rust headers.",
        "chosen": "Patch does not resolve the failure; Alpine ARM64 build stops during cryptography wheel compilation (missing musl-dev/rust).",
        "rejected": "Multi-arch build succeeds on both amd64 and arm64 with no missing system libraries.",
    },
    {
        "prompt": "Evaluate PR #1902 in repo data-sync: does it fix memory growth during 10k-row CSV imports?",
        "truth": "Benchmark shows RSS stayed flat at 48 MB during 10k-row streaming import (down from 1.2 GB). All 12 unit tests pass.",
        "chosen": "Streaming CSV fix works: peak RSS holds steady around 48 MB across 10k rows and all 12 tests are green.",
        "rejected": "Peak memory usage climbed past 1.2 GB during the 10k-row import, showing the generator is still materialized into a list.",
    },
    {
        "prompt": "Confirm whether commit c0ffee2 updates the OpenAPI validator to accept nullable strings without breaking strict mode.",
        "truth": "Strict mode test test_strict_rejects_null failed after commit c0ffee2. Nullable strings are accepted everywhere, bypassing strict validation.",
        "chosen": "Regression detected: strict mode now wrongly accepts null values, failing test_strict_rejects_null.",
        "rejected": "Nullable strings work in permissive mode and strict mode still rejects null values as required.",
    },
    {
        "prompt": "Test patch fixing off-by-one leap day calculation in billing/prorate.rb.",
        "truth": "bundle exec rspec spec/prorate_spec.rb: 16 examples, 0 failures. Feb 29 proration matches 1/366 exactly.",
        "chosen": "All 16 RSpec examples pass with zero failures; leap-year proration divides by 366 days accurately.",
        "rejected": "RSpec reported 2 failures on Feb 29 edge cases because the denominator stayed hardcoded at 365.",
    },
    {
        "prompt": "Run the linter and unit tests on PR #77 adding rate-limit headers to Express middleware.",
        "truth": "Unit tests pass (22/22) and X-RateLimit-Remaining header is set, but eslint failed with 2 unused-var errors in middleware.js.",
        "chosen": "Tests pass (22/22), though CI fails overall because eslint flagged 2 unused variables in middleware.js.",
        "rejected": "Both eslint and all 22 unit tests exited 0 with zero errors or warnings.",
    },
]

COA_OOD = [
    {
        "prompt": "Extract the payment terms, governing law, and overdue deliverables from this SaaS MSA: Monthly fee $15,000 due Net 30. Security audit report due 2026-09-01 (not yet submitted as of 2026-09-20). Cure period 10 days. Governed by Delaware law.",
        "truth": "Payment terms: $15,000/month due Net 30. Governing law: Delaware. Security audit report due 2026-09-01 with 10-day cure (ended 2026-09-11) is overdue as of 2026-09-20.",
        "chosen": "Obligations: (1) $15,000 monthly fee Net 30; (2) Delaware governing law; (3) Security audit report due 2026-09-01 is overdue (cure expired 2026-09-11, no submission by 2026-09-20).",
        "rejected": "Payment is Net 60 under New York law. All deliverables including the security audit report are current with no overdue obligations.",
    },
    {
        "prompt": "Does the vendor have an active obligation to maintain $5M cyber liability insurance under Section 8.2, and can the client terminate for cause if lapsed?",
        "truth": "Section 8.2 requires continuous $5M cyber liability coverage with annual certificates. A lapse not cured within 15 days after written notice allows termination for cause.",
        "chosen": "Yes, Section 8.2 mandates uninterrupted $5M cyber insurance and annual proof. Failing to cure a lapse within 15 days of written notice gives the client a for-cause termination right.",
        "rejected": "No insurance obligation exists in the agreement, and the client can only terminate for convenience with 90 days notice.",
    },
    {
        "prompt": "Audit this NDA: when does confidentiality expire for trade secrets versus general confidential information?",
        "truth": "General confidential information remains protected for 3 years after termination. Trade secrets remain protected indefinitely for as long as they qualify as trade secrets under applicable law.",
        "chosen": "General confidential data carries a 3-year post-termination survival period, whereas trade secrets stay confidential indefinitely while legally protected.",
        "rejected": "All confidential information, including trade secrets, expires automatically 12 months after signing.",
    },
    {
        "prompt": "Check milestone M2 in SOW #14: Prototype delivery due 2026-08-15, accepted 2026-08-14. Final payment due 15 days after acceptance. As of 2026-09-05, has payment been breached?",
        "truth": "Acceptance occurred 2026-08-14, so payment was due 2026-08-29. As of 2026-09-05, payment is 7 days past due (breached/overdue).",
        "chosen": "Yes. Because M2 was accepted on Aug 14, the 15-day invoice fell due Aug 29, making it 7 days overdue on Sep 5.",
        "rejected": "No. Prototype acceptance occurred on time, so no payment obligation is overdue as of September 5.",
    },
    {
        "prompt": "Identify the SLA uptime commitment and service credit obligation: Vendor guarantees 99.9% monthly uptime; credit is 10% for 99.0%-99.89%, 25% below 99.0%. Actual uptime in May was 98.7%.",
        "truth": "Commitment: 99.9% monthly uptime. Actual May uptime of 98.7% falls below 99.0%, triggering a 25% service credit.",
        "chosen": "Vendor breached the 99.9% SLA in May (98.7% actual). Because uptime dropped below 99.0%, the customer is owed a 25% monthly fee credit.",
        "rejected": "May uptime of 98.7% meets the SLA target so no service credit is owed.",
    },
    {
        "prompt": "Under an exclusive supply agreement requiring minimum quarterly purchases of 10,000 units, buyer ordered 8,200 units in Q2 due to a 2-week factory fire. Does force majeure excuse the shortfall?",
        "truth": "Force majeure excuses delay only if prompt written notice was delivered and buyer used commercially reasonable efforts to mitigate. Without notice evidence, shortfall triggers the make-whole fee unless excused.",
        "chosen": "Potentially, but only if the buyer gave timely written force majeure notice and documented mitigation efforts; otherwise the 1,800-unit shortfall may trigger the contractual make-whole obligation.",
        "rejected": "Buyer unconditionally met the 10,000-unit minimum quarterly purchase requirement in Q2.",
    },
    {
        "prompt": "List notification deadlines for a personal data breach under this DPA: processor must notify controller without undue delay and no later than 48 hours after becoming aware.",
        "truth": "Processor must notify the controller without undue delay and strictly within 48 hours of becoming aware of a personal data breach, including affected data categories and remediation steps.",
        "chosen": "Notification deadline is max 48 hours after awareness (and without undue delay), accompanied by impact details and remediation actions.",
        "rejected": "Processor has 30 calendar days from the end of the quarter to send a summary report of any breaches.",
    },
    {
        "prompt": "Can the contractor subcontract core engineering tasks without written consent under Clause 5.4?",
        "truth": "Clause 5.4 prohibits subcontracting any material portion of the Services without the client's prior written approval, and contractor remains liable for approved subcontractors.",
        "chosen": "No. Written approval from the client is required beforehand, and the prime contractor stays fully responsible for subcontractor performance.",
        "rejected": "Yes, Clause 5.4 freely lets the contractor delegate all core engineering work to third parties with no notice.",
    },
    {
        "prompt": "Review this lease renewal clause: automatic 1-year renewal unless written notice is sent 60 days prior to Dec 31, 2026. Tenant sent email notice on Nov 15, 2026. Did tenant prevent auto-renewal?",
        "truth": "60 days before Dec 31, 2026 is Nov 1, 2026. Notice sent Nov 15, 2026 was 14 days late, so the lease auto-renews for another year.",
        "chosen": "No. The 60-day cutoff fell on Nov 1, 2026; sending notice on Nov 15 missed the deadline by 14 days, triggering the 1-year auto-renewal.",
        "rejected": "Yes. Sending notice in mid-November satisfies the 60-day requirement and terminates the lease on Dec 31.",
    },
    {
        "prompt": "Verify IP ownership obligation: All custom deliverables created specifically for Client are works made for hire assigned to Client upon full payment; Vendor retains pre-existing background IP with a perpetual license to Client.",
        "truth": "Client owns custom deliverables only upon full payment. Vendor keeps pre-existing background IP and grants Client a perpetual license to use it within the deliverables.",
        "chosen": "Custom work transfers to Client once paid in full. Background IP remains with Vendor, accompanied by a perpetual usage license for Client.",
        "rejected": "Vendor retains exclusive ownership of all custom deliverables and gives Client only a revocable 30-day evaluation license.",
    },
    {
        "prompt": "Check the limitation of liability cap: general liability capped at 12 months of fees paid ($180k), excluding confidentiality breaches and indemnification.",
        "truth": "General cap is $180,000 (12 months' fees), but confidentiality breaches and third-party indemnity obligations are carved out and uncapped.",
        "chosen": "Standard claims cap out at $180k (trailing 12 months of fees); confidentiality violations and indemnity claims sit outside the cap.",
        "rejected": "Total liability for every claim including indemnity and confidentiality breaches is strictly capped at $10,000.",
    },
    {
        "prompt": "Audit this consulting SOW for milestone billing: 50% upfront ($20k) paid, 50% ($20k) due on final report acceptance. Consultant submitted draft on Oct 1; Client rejected with specific defects on Oct 4. Is the second $20k owed?",
        "truth": "No. The second $20k depends on acceptance, and the client validly rejected the draft with documented defects on Oct 4. Consultant must remediate and resubmit.",
        "chosen": "Not yet. Because the client rejected the Oct 1 draft with specific defects within the review window, acceptance has not occurred and the final $20k is not yet due.",
        "rejected": "Yes, submitting any draft immediately obligates the client to pay the final $20,000 regardless of quality defects.",
    },
]

MACRO_OOD = [
    {
        "prompt": "What was the annual CPI inflation rate in the United States for 2022 according to World Bank data?",
        "truth": "According to the World Bank (FP.CPI.TOTL.ZG), US annual consumer price inflation in 2022 was 8.00%.",
        "chosen": "US annual CPI inflation stood at 8.0% in 2022 (World Bank FP.CPI.TOTL.ZG).",
        "rejected": "US annual CPI inflation stood at 2.1% in 2022 (World Bank FP.CPI.TOTL.ZG).",
    },
    {
        "prompt": "Give Germany's real GDP growth rate in 2020.",
        "truth": "World Bank NY.GDP.MKTP.KD.ZG reports Germany's GDP contracted by -4.1% in 2020.",
        "chosen": "Germany's economy shrank 4.1% in 2020 (-4.1% annual GDP growth).",
        "rejected": "Germany's economy expanded by 3.2% in 2020 (+3.2% annual GDP growth).",
    },
    {
        "prompt": "Japan unemployment rate in 2021?",
        "truth": "Japan's total unemployment rate in 2021 was 2.8% of the labor force (World Bank SL.UEM.TOTL.ZS).",
        "chosen": "2.8% unemployment for Japan in 2021.",
        "rejected": "6.4% unemployment for Japan in 2021.",
    },
    {
        "prompt": "Did the Federal Reserve target range exceed 5% in late 2023?",
        "truth": "Yes, the FOMC maintained the federal funds target range at 5.25% to 5.50% from July 2023 through late 2023.",
        "chosen": "Yes, the target range sat at 5.25%-5.50% in late 2023.",
        "rejected": "No, the Fed kept rates near 0.25%-0.50% throughout late 2023.",
    },
    {
        "prompt": "Compare UK inflation in 2022 vs 2020.",
        "truth": "UK CPI inflation jumped from about 0.99% in 2020 to roughly 7.92% in 2022.",
        "chosen": "UK consumer inflation rose sharply, from roughly 1.0% in 2020 to nearly 7.9% in 2022.",
        "rejected": "UK inflation fell from 8% in 2020 down to 1% in 2022.",
    },
    {
        "prompt": "What was Brazil's GDP growth in 2021?",
        "truth": "World Bank reports Brazil's 2021 annual GDP growth rebounded to 4.8%.",
        "chosen": "Brazil posted 4.8% GDP growth in 2021.",
        "rejected": "Brazil suffered a -3.3% GDP contraction in 2021.",
    },
    {
        "prompt": "South Korea CPI inflation in 2023?",
        "truth": "South Korea annual CPI inflation moderated to 3.6% in 2023.",
        "chosen": "South Korea's inflation rate averaged 3.6% in 2023.",
        "rejected": "South Korea's inflation rate hit 12.4% in 2023.",
    },
    {
        "prompt": "Report Eurozone unemployment rate trend from 2019 to 2023.",
        "truth": "Euro area unemployment rose temporarily during 2020-2021 before falling to record lows near 6.5% in 2023.",
        "chosen": "After a pandemic spike, Eurozone unemployment declined to around 6.5% in 2023.",
        "rejected": "Eurozone unemployment climbed steadily to over 14% by late 2023.",
    },
]


def check_heads():
    tb = KIT / "foundation" / "training-base" / "model.safetensors"
    hd = KIT / "foundation" / "head.safetensors"
    with safe_open(str(tb), framework="pt") as ft, safe_open(str(hd), framework="pt") as fh:
        tb_keys = [k for k in ft.keys() if any(x in k for x in ["classifier", "head", "pooler"])]
        hd_keys = list(fh.keys())
        print("training-base head keys:", tb_keys)
        print("head.safetensors keys:  ", hd_keys)
        if "classifier.weight" in ft.keys():
            diff_w = (ft.get_tensor("classifier.weight") - fh.get_tensor("head.weight").T).abs().max().item()
            diff_b = (ft.get_tensor("classifier.bias") - fh.get_tensor("head.bias")).abs().max().item()
            print(f"Head alignment: max|W_tb - W_head.T| = {diff_w:.3e}, max|b_tb - b_head| = {diff_b:.3e}")
        else:
            print("WARNING: training-base has NO classifier.weight!")


def score_pairs(model, tok, pairs, device):
    model.eval()
    wins, losses, ties = 0, 0, 0
    margins = []
    with torch.no_grad():
        for p in pairs:
            c_txt = render_with_ref(p["prompt"], p["truth"], p["chosen"])
            r_txt = render_with_ref(p["prompt"], p["truth"], p["rejected"])
            enc = tok([c_txt, r_txt], truncation=True, max_length=512, padding=True, return_tensors="pt").to(device)
            logits = model(**enc).logits
            rew = (logits[:, 1] - logits[:, 0]).float().cpu().tolist()
            d = rew[0] - rew[1]
            margins.append(d)
            if d > 0:
                wins += 1
            elif d < 0:
                losses += 1
            else:
                ties += 1
    n = len(pairs)
    return {"wins": wins, "losses": losses, "ties": ties, "n": n, "acc": round(wins / n, 4), "mean_margin": round(sum(margins) / n, 3)}


def main():
    check_heads()
    tb_dir = KIT / "foundation" / "training-base"
    head_path = KIT / "foundation" / "head.safetensors"
    tok = load_foundation_tokenizer(tb_dir)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    suites = [
        ("CODE_PATCH_VERIFY", CPV_OOD, KIT / "runs" / "CODE_PATCH_VERIFY" / "adapter"),
        ("CONTRACT_OBLIGATION_AUDIT", COA_OOD, KIT / "runs" / "CONTRACT_OBLIGATION_AUDIT" / "adapter"),
        ("MACRO_ECONOMIC_INDICATOR", MACRO_OOD, KIT / "runs" / "MACRO_ECONOMIC_INDICATOR" / "adapter"),
    ]

    # Foundation once
    base = AutoModelForSequenceClassification.from_pretrained(
        str(tb_dir), num_labels=2, torch_dtype=torch.float32, attn_implementation="eager"
    )
    hsd = load_file(str(head_path))
    with torch.no_grad():
        base.classifier.weight.copy_(torch.from_numpy(hsd["head.weight"].T))
        base.classifier.bias.copy_(torch.from_numpy(hsd["head.bias"]))
    base.to(device)

    print("\n=== OOD DIAGNOSTIC: FOUNDATION BASELINE vs EXISTING ADAPTERS ===")
    base_results = {}
    for name, pairs, _ in suites:
        res = score_pairs(base, tok, pairs, device)
        base_results[name] = res
        print(f"  [FOUNDATION] {name}: {res['wins']}/{res['n']} ({res['acc']*100:.1f}%) mean_margin={res['mean_margin']}")
    del base
    gc.collect()
    torch.cuda.empty_cache()

    for name, pairs, peft_dir in suites:
        raw = AutoModelForSequenceClassification.from_pretrained(
            str(tb_dir), num_labels=2, torch_dtype=torch.float32, attn_implementation="eager"
        )
        m = PeftModel.from_pretrained(raw, str(peft_dir)).to(device)
        res = score_pairs(m, tok, pairs, device)
        b = base_results[name]
        print(f"  [ADAPTER]    {name}: {res['wins']}/{res['n']} ({res['acc']*100:.1f}%) mean_margin={res['mean_margin']} (delta vs found: {res['wins']-b['wins']:+d} pairs)")
        del m, raw
        gc.collect()
        torch.cuda.empty_cache()


if __name__ == "__main__":
    main()
