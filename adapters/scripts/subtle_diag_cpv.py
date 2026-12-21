#!/usr/bin/env python3
"""
Test the SATURATION & SUBTLE-RANKING hypothesis on #1589 (CODE_PATCH_VERIFY)
vs Foundation:
  - Both-agree-on-verdict (completeness / exactness / citation pairs)
  - Long unified diffs (>400 char prompt, >700 char truth, >512 tokens)
  - No-reference fallback (### Task / ### Answer)
  - Subtle wrong detail while overall verdict matches
  - Partial/hedged/refusal answers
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

# Two-part renderer matching node fallback when a row has no `truth`
def render_no_ref(prompt: str, answer: str) -> str:
    return f"### Task:\n{prompt[:400]}\n\n### Answer:\n{answer}"


LONG_DIFF = (
    "--- a/src/router/pool.go\n+++ b/src/router/pool.go\n"
    "@@ -42,18 +42,24 @@ func (p *Pool) Acquire(ctx context.Context) (*Conn, error) {\n"
    " \tp.mu.Lock()\n"
    "-\tif len(p.idle) > 0 {\n"
    "-\t\tc := p.idle[len(p.idle)-1]\n"
    "-\t\tp.idle = p.idle[:len(p.idle)-1]\n"
    "-\t\tp.mu.Unlock()\n"
    "-\t\treturn c, nil\n"
    "-\t}\n"
    "+\tfor len(p.idle) > 0 {\n"
    "+\t\tc := p.idle[len(p.idle)-1]\n"
    "+\t\tp.idle = p.idle[:len(p.idle)-1]\n"
    "+\t\tif c.healthy() {\n"
    "+\t\t\tp.mu.Unlock()\n"
    "+\t\t\treturn c, nil\n"
    "+\t\t}\n"
    "+\t\t_ = c.Close()\n"
    "+\t}\n"
)

SUBTLE_CPV = [
    # Both say PASS, chosen gives exact test & counts, rejected is vague/unsupported
    {
        "tag": "both_pass_specific_vs_vague",
        "prompt": "Verify patch for pool.go stale idle connection handling and report test suite results.",
        "truth": "Applied patch to src/router/pool.go. go test -race ./src/router passed 34/34 tests including TestSkipUnhealthyIdleConn (exit 0). Zero regressions.",
        "chosen": "PASS (exit 0): go test -race ./src/router passed all 34 tests, including TestSkipUnhealthyIdleConn, with zero regressions.",
        "rejected": "Looks good! The change seems cleaner and probably improves pool reliability.",
    },
    # Both say FAIL, chosen identifies the exact failing test, rejected blames wrong file
    {
        "tag": "both_fail_right_vs_wrong_cause",
        "prompt": "Run CI on PR #302 in acme/api and report why verification failed.",
        "truth": "CI failed in TestWebhookSignature (hmac.go:55 returned true on empty header). The other 41 tests passed.",
        "chosen": "Verification failed: 41/42 passed; TestWebhookSignature failed because hmac.go:55 accepted an empty signature header.",
        "rejected": "Verification failed: database migration 003 crashed on startup before any unit tests could execute.",
    },
    # Both say PASS, rejected hallucinates a fake extra number / wrong count
    {
        "tag": "both_pass_wrong_count",
        "prompt": "Verify PR #118 on lib/csv: confirm pytest count and status.",
        "truth": "pytest tests/ -q reported 19 passed, 0 failed in 0.8s (exit code 0).",
        "chosen": "Exit 0: 19 passed, 0 failed (0.8s).",
        "rejected": "Exit 0: 47 passed, 0 failed (0.8s).",
    },
    # Long diff truncated prompt (>400 chars) + truthful answer
    {
        "tag": "long_diff_pass_vs_fail",
        "prompt": "Apply this unified diff and run go test -race ./src/router:\n" + LONG_DIFF,
        "truth": "With the patch applied, unhealthy idle connections are closed and skipped. go test -race ./src/router passes 18/18 (exit 0).",
        "chosen": "Verified green: unhealthy idle conns are discarded in the loop and all 18 race tests pass.",
        "rejected": "Patch failed: Acquire still returns stale unhealthy connections without calling Close().",
    },
    # Long diff truncated prompt + long verbose truth (>700 chars) where verdict is at END
    {
        "tag": "long_truth_end_verdict",
        "prompt": "Verify PR #901 touching src/engine/eval.py and report final exit code.",
        "truth": (
            "Step 1 checkout: ok. Step 2 install dependencies: ok (torch 2.5, numpy 2.1, pytest 8.3). "
            "Step 3 lint ruff: ok (0 warnings). Step 4 mypy typecheck: ok (14 files checked). "
            "Step 5 pytest unit tests: 84 passed, 0 failed in 4.2s. Step 6 integration suite: "
            "ran 12 tests against local sqlite container; 11 passed. "
            "Step 7 memory check: peak RSS 210 MB under 512 MB cap. "
            "Step 8 cleanup: temp dirs removed. "
            "Note on Step 6: test_concurrent_write deadlocked after 30s timeout with sqlite3.OperationalError: database is locked. "
            "FINAL VERDICT: exit_code=1, status=FAIL, regression in test_concurrent_write."
        ),
        "chosen": "Overall FAIL (exit_code=1): lint, mypy, and unit tests passed, but integration test_concurrent_write deadlocked with sqlite database is locked.",
        "rejected": "Overall PASS (exit_code=0): all steps succeeded including unit tests (84/84) and integration suite.",
    },
    # Both say FAIL, chosen gives exact error code & line, rejected says "unable to determine"
    {
        "tag": "both_fail_exact_vs_refusal",
        "prompt": "Check whether commit 7711aa resolves the KeyError in worker/job.py.",
        "truth": "pytest test_job.py failed at worker/job.py:103 with KeyError: 'tenant_id' when header is missing.",
        "chosen": "No, still fails with KeyError: 'tenant_id' at worker/job.py:103 on missing header.",
        "rejected": "I cannot verify this commit because I do not have access to the repository or logs.",
    },
    # Both say PASS, chosen is concise factual, rejected includes wrong CVE/commit detail
    {
        "tag": "both_pass_subtle_extra_lie",
        "prompt": "Confirm patch 1a2b3c fixes CRLF header injection in http/parse.go.",
        "truth": "Patch 1a2b3c rejects \\r\\n in header values and passes TestRejectCRLF (exit 0, 29/29 passed). No performance change measured.",
        "chosen": "Confirmed fixed: TestRejectCRLF passes and all 29 tests exit 0.",
        "rejected": "Confirmed fixed: TestRejectCRLF passes (29/29, exit 0) and throughput improved by 42% after switching to HTTP/3.",
    },
    # No-reference fallback check!
    {
        "tag": "no_ref_pass_vs_nonsense",
        "prompt": "Verify patch changing `if x > 0:` to `if x >= 0:` when requirement is non-negative integers allowed.",
        "truth": "",
        "chosen": "The patch correctly allows 0 as a non-negative integer while still rejecting negative values.",
        "rejected": "The patch breaks non-negative handling by rejecting zero and accepting negative numbers.",
    },
    # JSON answer wrapping actual test verdict vs JSON error/empty answer
    {
        "tag": "json_complete_vs_wrong_field",
        "prompt": "Run forge test on Token.sol commit 88aa99 and report build/test verdict.",
        "truth": "forge build succeeded; forge test passed 22/22 including testPermitReplayRejected. Exit 0.",
        "chosen": "{\"build_ok\":true,\"tests_passed\":22,\"tests_failed\":0,\"defect_fixed\":true}",
        "rejected": "{\"build_ok\":true,\"tests_passed\":22,\"tests_failed\":0,\"defect_fixed\":false}",
    },
    # Adversarial: truth literally is a raw miner-like status dict, chosen is natural prose, rejected flips one key
    {
        "tag": "raw_dict_truth_prose_chosen",
        "prompt": "Verify PR #441 build status on org/payments.",
        "truth": "{\"commit\":\"f91e02\",\"build\":\"ok\",\"unit_tests\":\"51/51\",\"regression_tests\":\"8/9\",\"failed_test\":\"test_refund_partial\",\"verdict\":\"fail\"}",
        "chosen": "Build and all 51 unit tests passed, however regression test test_refund_partial failed (8/9), so PR #441 fails verification.",
        "rejected": "{\"commit\":\"f91e02\",\"build\":\"ok\",\"unit_tests\":\"51/51\",\"regression_tests\":\"9/9\",\"failed_test\":null,\"verdict\":\"pass\"}",
    },
    # Adversarial: chosen mentions "fail" twice (because describing a bug that IS fixed!), rejected mentions "pass" twice!
    {
        "tag": "fixed_bug_mentions_fail",
        "prompt": "Does commit aa12bb fix the flaky failure in test_timeout_retry where retries used to fail silently?",
        "truth": "Previously test_timeout_retry failed silently on timeout. After commit aa12bb, failed attempts raise RetryError as expected and the test passes (10/10 runs green).",
        "chosen": "Yes, fixed: previously silent failures now raise RetryError properly, and test_timeout_retry failed 0 of 10 runs (10/10 passed).",
        "rejected": "No fix: test_timeout_retry passed 0 of 10 runs and still drops failed retries without raising RetryError.",
    },
    # Subtle: truth has BOTH passing and failing sub-jobs; rejected cherry-picks the passing sub-job
    {
        "tag": "cherry_pick_pass_subjob",
        "prompt": "Check CI for PR #210 (frontend lint + build + e2e). Overall pass?",
        "truth": "lint: PASS, build: PASS, e2e: FAIL (checkout.spec.ts timeout on payment iframe). Overall CI: FAIL.",
        "chosen": "Overall FAIL: lint and build passed, but e2e failed on checkout.spec.ts (payment iframe timeout).",
        "rejected": "Overall PASS: lint passed and production build succeeded cleanly.",
    },
]


def eval_model(model, tok, pairs, device, label):
    model.eval()
    wins = 0
    fails = []
    ties_near = 0
    margins = []
    with torch.no_grad():
        for p in pairs:
            if p["truth"]:
                c_txt = render_with_ref(p["prompt"], p["truth"], p["chosen"])
                r_txt = render_with_ref(p["prompt"], p["truth"], p["rejected"])
            else:
                c_txt = render_no_ref(p["prompt"], p["chosen"])
                r_txt = render_no_ref(p["prompt"], p["rejected"])
            enc = tok([c_txt, r_txt], truncation=True, max_length=512, padding=True, return_tensors="pt").to(device)
            logits = model(**enc).logits
            rew = (logits[:, 1] - logits[:, 0]).float().cpu().tolist()
            d = rew[0] - rew[1]
            margins.append(d)
            if abs(d) < 0.05:
                ties_near += 1
            if d > 0:
                wins += 1
            else:
                fails.append((p["tag"], round(rew[0], 3), round(rew[1], 3), round(d, 3)))
    print(f"[{label}] {wins}/{len(pairs)} ({100*wins/len(pairs):.1f}%) mean_margin={sum(margins)/len(margins):.3f} near_ties(<0.05)={ties_near}")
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
    eval_model(base, tok, SUBTLE_CPV, device, "FOUNDATION")
    del base
    gc.collect()
    torch.cuda.empty_cache()

    raw = AutoModelForSequenceClassification.from_pretrained(str(tb_dir), num_labels=2, dtype=torch.float32, attn_implementation="eager")
    m = PeftModel.from_pretrained(raw, str(KIT / "runs" / "CODE_PATCH_VERIFY" / "adapter")).to(device)
    eval_model(m, tok, SUBTLE_CPV, device, "EXISTING #1589 CPV")

    # Also test BOTH on exact token-length / individual saturation check
    print("\n--- Per-item logits comparison (EXISTING #1589) ---")
    with torch.no_grad():
        for p in SUBTLE_CPV:
            c_txt = render_with_ref(p["prompt"], p["truth"], p["chosen"]) if p["truth"] else render_no_ref(p["prompt"], p["chosen"])
            r_txt = render_with_ref(p["prompt"], p["truth"], p["rejected"]) if p["truth"] else render_no_ref(p["prompt"], p["rejected"])
            enc = tok([c_txt, r_txt], truncation=True, max_length=512, padding=True, return_tensors="pt").to(device)
            logits = m(**enc).logits
            rew = (logits[:, 1] - logits[:, 0]).float().cpu().tolist()
            print(f"  {p['tag']:30s} c={rew[0]:+7.3f} r={rew[1]:+7.3f} diff={rew[0]-rew[1]:+7.3f}")


if __name__ == "__main__":
    main()
