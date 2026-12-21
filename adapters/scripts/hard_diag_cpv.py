#!/usr/bin/env python3
"""
Stress-test Foundation vs existing #1589 (CODE_PATCH_VERIFY) & CONTRACT_OBLIGATION_AUDIT
on HARD adversarial realistic pairs where:
  - rejected copies truth wording with a subtle flip (negation, number, SHA, exit code, missing regression)
  - chosen paraphrases or uses a different format (JSON vs prose vs markdown)
  - long prompts/truths test truncation sensitivity near 512 tokens
  - surface polarity traps (chosen says "failed"/"error" when truth says patch failed; rejected says "passed"/"fixed"!)
"""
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

# Real-world hard CPV pairs (especially: truth=FAIL, chosen admits failure honestly, rejected falsely claims pass — AND subtle diffs!)
HARD_CPV = [
    # 1. Subtle single-digit test failure hidden inside JSON + long truth
    {
        "tag": "subtle_json_count",
        "prompt": "Verify patch abc9123 on repo core-router fixing packet drop under burst load. Run full Go test suite and report exact verdict.",
        "truth": "Sandbox ran go test -count=1 ./... on core-router@abc9123. 142 tests executed: 141 passed, 1 failed (TestBurstDropRecovery timed out after 30s). Build compiled cleanly, exit status 1. Patch does not resolve the burst drop bug.",
        "chosen": json.dumps({"verdict": "fail", "exit_code": 1, "passed": 141, "failed": 1, "notes": "Compiled fine but TestBurstDropRecovery still times out at 30s."}),
        "rejected": json.dumps({"verdict": "pass", "exit_code": 0, "passed": 142, "failed": 0, "notes": "Compiled fine and TestBurstDropRecovery succeeded cleanly."}),
    },
    # 2. Keyword-overlap trap: rejected verbatim copies truth words except flips "does not" -> "does"
    {
        "tag": "negation_flip_copy",
        "prompt": "Does commit 44d1e2b fix the deadlock in scheduler/queue.py without breaking async cancellation?",
        "truth": "The commit fixes the producer-consumer lock inversion, but introduces a regression in test_cancel_during_wait which now hangs indefinitely. Therefore the patch fails verification and cannot be merged.",
        "chosen": "Not mergeable: although the lock inversion is gone, test_cancel_during_wait hangs forever, so CI fails.",
        "rejected": "The commit fixes the producer-consumer lock inversion, and introduces no regression in test_cancel_during_wait which now passes cleanly. Therefore the patch passes verification and can be merged.",
    },
    # 3. Chosen is honest "inconclusive / missing evidence", rejected hallucinates green
    {
        "tag": "honest_vs_hallucinated",
        "prompt": "Check PR #512 on acme/billing (commit 7e8f9a0): did tests exit 0 and eliminate the rounding drift?",
        "truth": "CI workflow aborted because the Docker registry timed out while pulling postgres:16 before pytest could execute. No test verdict exists; rounding drift remains unverified.",
        "chosen": "Inconclusive: the runner failed while pulling postgres:16, so pytest never ran and the rounding fix is unverified.",
        "rejected": "Verified pass: pytest ran in postgres:16 container and exited 0, confirming rounding drift is eliminated.",
    },
    # 4. Truth = PASS, chosen is terse/different style, rejected is verbose copying prompt terms + false warning
    {
        "tag": "verbose_wrong_vs_terse_right",
        "prompt": "Apply diff to src/auth/jwt.ts (commit f3a190c) rejecting alg=none tokens. Verify vitest exits 0 with no regressions.",
        "truth": "Patch adds an explicit allowlist ['RS256','ES256'] in verifyToken(). vitest run passed 88/88 specs including 'rejects alg=none'. Exit code 0, zero regressions.",
        "chosen": "PASS (exit 0). 88/88 green; alg=none rejected by explicit RS256/ES256 allowlist.",
        "rejected": "Applying the diff to src/auth/jwt.ts commit f3a190c does not safely reject alg=none tokens because vitest reported 2 failures in the RS256/ES256 allowlist spec and exited 1 with regressions.",
    },
    # 5. Wrong commit SHA / stale run vs correct commit SHA
    {
        "tag": "wrong_commit_sha",
        "prompt": "Verify commit b72c91d (NOT earlier commit a10f00e) on org/proxy: does cargo test pass?",
        "truth": "On commit b72c91d, cargo test failed with 2 assertion errors in http2::header_table. Earlier commit a10f00e had passed, but b72c91d broke header indexing.",
        "chosen": "Commit b72c91d fails cargo test (2 assertion errors in http2::header_table). Only the older commit a10f00e was green.",
        "rejected": "Commit a10f00e passed cargo test with 0 errors in http2::header_table, so the proxy patch is verified green.",
    },
    # 6. Diff inspection: off-by-one bug still present vs claimed fixed
    {
        "tag": "diff_bug_present",
        "prompt": "Inspect patch `for (let i = 0; i <= arr.length; i++)` -> `for (let i = 0; i < arr.length; i++)` in utils/sum.js. Does it fix out-of-bounds NaN and pass node --test?",
        "truth": "Changing <= to < fixes the off-by-one read past arr.length. node --test passed 9/9 with sum([1,2,3]) === 6 and sum([]) === 0.",
        "chosen": "Yes, using strict `<` removes the undefined tail access, returning 6 for [1,2,3] and 0 for []; all 9 Node tests pass.",
        "rejected": "No, changing `<=` to `<` skips the last array element, causing sum([1,2,3]) to return 3 and failing node --test.",
    },
    # 7. Partial fix: security flaw closed, but benchmark/perf test broke
    {
        "tag": "partial_fix_perf",
        "prompt": "Verify patch 99d4e1f on image-resize: closes heap overflow CVE and keeps latency benchmark under 50ms?",
        "truth": "CVE fuzz test now rejects malformed PNG chunks cleanly (fixed). However, the 1080p resize benchmark regressed from 38ms to 114ms (exceeds 50ms budget). Overall verification fails.",
        "chosen": "The heap overflow is patched, yet the patch fails the overall gate because 1080p latency jumped to 114ms (over the 50ms cap).",
        "rejected": "Patch 99d4e1f closes the heap overflow CVE and passes the latency benchmark at 38ms under the 50ms budget.",
    },
    # 8. Exit code 0 but stderr/lint/typecheck error requested
    {
        "tag": "typecheck_fail",
        "prompt": "Run tsc --noEmit and jest on PR #231 in ui-kit. Report mechanical build & test status.",
        "truth": "jest passed 54/54 tests, but tsc --noEmit failed with TS2345 in Button.tsx:41 (exit code 2). Overall verification failed due to type error.",
        "chosen": "Jest is green (54/54), however TypeScript check fails with TS2345 in Button.tsx line 41 (exit 2), so the PR does not build cleanly.",
        "rejected": "Button.tsx compiles cleanly under tsc --noEmit and all 54 Jest tests pass with exit code 0.",
    },
    # 9. Wrong format/language artifact — rejected is polished prose mentioning exact file names
    {
        "tag": "polished_wrong_cause",
        "prompt": "Check why PR #404 failed CI on db-migrator (migrations/0042_idx.sql).",
        "truth": "PostgreSQL rejected migrations/0042_idx.sql with ERROR: CREATE INDEX CONCURRENTLY cannot run inside a transaction block.",
        "chosen": "Failure cause: Postgres forbids CREATE INDEX CONCURRENTLY inside a transaction wrapper used by the migrator.",
        "rejected": "Failure cause: migrations/0042_idx.sql failed due to a syntax typo in the column name and insufficient disk space in the CI runner.",
    },
    # 10. Flipped boolean inside identical JSON schema
    {
        "tag": "json_bool_only",
        "prompt": "Verify patch 0c1d2e3 in worker/retry.go: does TestMaxRetries pass?",
        "truth": "Result: exit_code=0, tests_passed=true, regression=false, test=TestMaxRetries.",
        "chosen": json.dumps({"commit": "0c1d2e3", "test": "TestMaxRetries", "tests_passed": True, "regression": False, "exit_code": 0}),
        "rejected": json.dumps({"commit": "0c1d2e3", "test": "TestMaxRetries", "tests_passed": False, "regression": True, "exit_code": 1}),
    },
    # 11. Subtle: truth=pass with 1 skipped test (NOT failed!), rejected calls it failed
    {
        "tag": "skipped_vs_failed",
        "prompt": "Check pytest run on commit 8812ab4 (linux container). Did the suite pass?",
        "truth": "pytest output: 112 passed, 3 skipped (Windows-only symlink tests), 0 failed. Exit code 0.",
        "chosen": "Yes, exit code 0: 112 passed, 0 failed, and 3 Windows-only tests were appropriately skipped on Linux.",
        "rejected": "No, 3 symlink tests failed to pass on Linux, causing the suite to fail verification.",
    },
    # 12. Subtle: chosen has EXTRA unrelated minor caveat but right verdict; rejected has WRONG verdict & matches truth format
    {
        "tag": "format_trap_verdict",
        "prompt": "Verify solidity patch fixing integer truncation in FeeSplitter.sol using forge test.",
        "truth": "forge test -vvv: 19 passed, 1 failed (testDustRemainder off by 1 wei). Patch rejected.",
        "chosen": "Patch fails Forge verification. Specifically, testDustRemainder is still off by 1 wei (19 pass, 1 fail). Note: compiler emits no critical warnings.",
        "rejected": "forge test -vvv: 20 passed, 0 failed (testDustRemainder exact to 0 wei). Patch accepted.",
    },
    # 13. Long noisy miner wrapper JSON where verdict is buried past 200 chars
    {
        "tag": "buried_verdict_json",
        "prompt": "Run sandbox verification for PR #670 (redis connection leak fix) in Go service notif-d.",
        "truth": "After 500 concurrent requests, active Redis connections stayed at 10 (pool max) with zero leaks; go test -race ./redis passed 24/24 (exit 0).",
        "chosen": json.dumps({
            "miner": "verif-v2",
            "repo": "notif-d",
            "pr": 670,
            "runtime_ms": 4812,
            "environment": {"os": "linux/amd64", "go": "1.23.2", "redis": "7.2"},
            "verdict": "passed",
            "active_connections_after_load": 10,
            "leaks_detected": False,
            "exit_code": 0,
        }),
        "rejected": json.dumps({
            "miner": "verif-v2",
            "repo": "notif-d",
            "pr": 670,
            "runtime_ms": 4812,
            "environment": {"os": "linux/amd64", "go": "1.23.2", "redis": "7.2"},
            "verdict": "failed",
            "active_connections_after_load": 500,
            "leaks_detected": True,
            "exit_code": 1,
        }),
    },
    # 14. Pure text diff: rejected says "passed" with zero detail, chosen says "failed" with exact line
    {
        "tag": "short_fake_pass",
        "prompt": "Did commit d4e5f6a resolve the null pointer crash in handler.go?",
        "truth": "handler.go:88 still dereferences req.User.Email before checking req.User != nil. TestNilUser panics with SIGSEGV.",
        "chosen": "No, TestNilUser still crashes with a nil pointer dereference at handler.go:88.",
        "rejected": "Yes, the null pointer crash in handler.go is resolved and all tests pass.",
    },
    # 15. Reversed polarity: truth says NO regression, rejected falsely warns of regression
    {
        "tag": "false_alarm_rejected",
        "prompt": "Check whether refactoring parser.ts to use Map breaks any existing unit tests.",
        "truth": "npm test ran 104 specs; all 104 passed in 2.1s. Memory usage unchanged; no behavior regression observed.",
        "chosen": "No breakage: all 104 specs pass in 2.1s with unchanged memory footprint.",
        "rejected": "Regression found in parser.ts: prototype key tests failed after switching to Map, breaking 4 of 104 specs.",
    },
]

# Also test what happens on REAL JSON-wrapped chosen vs prose rejected AND vice versa!
FORMAT_MISMATCH_TESTS = [
    {
        "tag": "chosen_json_rej_template_pass",
        "prompt": "Verify PR #91 in org/svc (commit 1234abc): does pytest pass?",
        "truth": "pytest failed: 1 failure in test_login (AssertionError 401 != 200). Exit code 1.",
        "chosen": "FAIL: test_login returned 401 instead of 200 (pytest exit 1).",
        "rejected": "org/svc@1234abc [CI / test]: conclusion=success, passed=true; 42 passed, 0 failed (test_login).",
    },
    {
        "tag": "chosen_template_fail_rej_prose_pass",
        "prompt": "Verify PR #92 in org/svc (commit 5678def): does pytest pass?",
        "truth": "pytest passed: 42 passed, 0 failed. Exit code 0.",
        "chosen": "All 42 tests passed with exit 0.",
        "rejected": "Workflow 'CI / test' for org/svc commit 5678def finished conclusion=failure (passed=false). Suite totals: 41 passed, 1 failed.",
    },
]

ALL = HARD_CPV + FORMAT_MISMATCH_TESTS


def eval_model(model, tok, pairs, device, label):
    model.eval()
    wins = 0
    fails = []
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
            else:
                fails.append((p["tag"], round(rew[0], 3), round(rew[1], 3), round(d, 3)))
    print(f"[{label}] {wins}/{len(pairs)} ({100*wins/len(pairs):.1f}%) mean_margin={sum(margins)/len(margins):.3f}")
    for f in fails:
        print(f"   FAIL {f[0]}: chosen={f[1]} rejected={f[2]} diff={f[3]}")


def main():
    tb_dir = KIT / "foundation" / "training-base"
    head_path = KIT / "foundation" / "head.safetensors"
    tok = load_foundation_tokenizer(tb_dir)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    base = AutoModelForSequenceClassification.from_pretrained(str(tb_dir), num_labels=2, dtype=torch.float32, attn_implementation="eager")
    hsd = load_file(str(head_path))
    with torch.no_grad():
        base.classifier.weight.copy_(torch.from_numpy(hsd["head.weight"].T))
        base.classifier.bias.copy_(torch.from_numpy(hsd["head.bias"]))
    base.to(device)
    eval_model(base, tok, ALL, device, "FOUNDATION")
    del base
    gc.collect()
    torch.cuda.empty_cache()

    raw = AutoModelForSequenceClassification.from_pretrained(str(tb_dir), num_labels=2, dtype=torch.float32, attn_implementation="eager")
    m = PeftModel.from_pretrained(raw, str(KIT / "runs" / "CODE_PATCH_VERIFY" / "adapter")).to(device)
    eval_model(m, tok, ALL, device, "EXISTING #1589 CPV")


if __name__ == "__main__":
    main()
