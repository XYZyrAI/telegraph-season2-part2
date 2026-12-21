#!/usr/bin/env python3
"""
Offline verifier for Track 03 boost batches in private_eval_material/*_boost_v2.jsonl.
Mirrors Telegraph's exact upload schema limits, --check-data shortcut gate
(including 5-seed L2-normalized BoW surface probe), and strict anti-near-duplicate
checks (token-set Jaccard, 3-gram Jaccard, SequenceMatcher) both intra-batch and
against every existing batch in private_eval_material/.

NEVER prints raw prompt/truth/chosen/rejected text.
"""
from __future__ import annotations

import json
import math
import random
import re
import sys
import unicodedata
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path
from typing import Iterable

import numpy as np

ROOT = Path(__file__).resolve().parent.parent.parent
PRIV_DIR = ROOT / "private_eval_material"

TOKEN_RE = re.compile(r"[a-z0-9']+")
ALNUM_RE = re.compile(r"[a-z0-9]+")


def normalize_ws(s: str) -> str:
    return " ".join(unicodedata.normalize("NFC", s).split()).strip()


def tokens(text: str) -> list[str]:
    return TOKEN_RE.findall(text.lower())


def alnum_tokens(text: str) -> list[str]:
    return ALNUM_RE.findall(normalize_ws(text).lower())


def jaccard_set(a: set, b: set) -> float:
    if not a and not b:
        return 1.0
    return len(a & b) / max(1, len(a | b))


def ngrams(toks: list[str], n: int = 3) -> set[tuple[str, ...]]:
    if len(toks) < n:
        return {tuple(toks)} if toks else set()
    return {tuple(toks[i:i + n]) for i in range(len(toks) - n + 1)}


def split_pairs(rows: list[dict], eval_frac: float = 0.2, seed: int = 42):
    idx = list(range(len(rows)))
    random.Random(seed).shuffle(idx)
    n_eval = max(1, int(len(rows) * eval_frac)) if len(rows) > 1 else 0
    ev = set(idx[:n_eval])
    return [rows[i] for i in idx if i not in ev], [rows[i] for i in idx if i in ev]


def surface_probe_acc(rows: list[dict], seed: int, eval_frac: float = 0.2, max_feats: int = 4000) -> float:
    if len(rows) < 20:
        return float("nan")
    tr, ev = split_pairs(rows, eval_frac, seed)
    if not tr or not ev:
        return float("nan")
    df = Counter()
    for r in tr:
        for side in ("chosen", "rejected"):
            df.update(set(tokens(r[side])))
    vocab = {w: i for i, (w, _) in enumerate(df.most_common(max_feats))}
    if not vocab:
        return float("nan")
    d = len(vocab)

    def vec(texts: Iterable[str]) -> np.ndarray:
        texts = list(texts)
        m = np.zeros((len(texts), d), dtype=np.float32)
        for i, t in enumerate(texts):
            for w in tokens(t):
                j = vocab.get(w)
                if j is not None:
                    m[i, j] += 1.0
        return m / np.maximum(np.linalg.norm(m, axis=1, keepdims=True), 1e-8)

    def xy(pairs):
        x = vec([p["chosen"] for p in pairs] + [p["rejected"] for p in pairs])
        y = np.concatenate([np.ones(len(pairs)), np.zeros(len(pairs))]).astype(np.float32)
        return x, y

    xtr, ytr = xy(tr)
    xev, yev = xy(ev)
    rng = np.random.default_rng(seed)
    w = np.zeros(d, dtype=np.float32)
    b = np.float32(0.0)
    lr, l2, epochs, bs = 0.5, 1e-4, 60, 64
    for _ in range(epochs):
        order = rng.permutation(xtr.shape[0])
        for s in range(0, len(order), bs):
            sl = order[s:s + bs]
            p = 1.0 / (1.0 + np.exp(-(xtr[sl] @ w + b)))
            g = (p - ytr[sl]) / len(sl)
            w -= lr * (xtr[sl].T @ g + l2 * w)
            b -= lr * g.sum()
    return float((((xev @ w + b) > 0) == (yev > 0.5)).mean())


def has_bad_ctrl(s: str) -> bool:
    for ch in s:
        o = ord(ch)
        if o == 0 or (o < 32 and ch not in ("\n", "\r", "\t")):
            return True
    return False


def validate_batch(path: Path, existing_prompts: list[str]) -> dict:
    intent = path.name.replace("_boost_v2.jsonl", "")
    raw_bytes = path.read_bytes()
    lines = [l for l in raw_bytes.decode("utf-8").splitlines() if l.strip()]
    rows = [json.loads(l) for l in lines]
    n = len(rows)
    failures: list[str] = []
    warnings: list[str] = []

    if n == 0:
        return {"intent": intent, "file": path.name, "n": 0, "ok": False, "failures": ["empty file"]}

    # 1. Schema, length limits, control chars, provenance
    attested = 0
    for i, r in enumerate(rows):
        if len(json.dumps(r, ensure_ascii=False).encode("utf-8")) > 65536:
            failures.append(f"row {i+1}: exceeds 64 KiB")
        if r.get("label_kind") != "preference_pair":
            failures.append(f"row {i+1}: label_kind={r.get('label_kind')}")
        for k, lo, hi in (("prompt", 16, 16000), ("truth", 8, 32000), ("chosen", 8, 32000), ("rejected", 8, 32000)):
            val = r.get(k)
            if not isinstance(val, str):
                failures.append(f"row {i+1}: missing {k}")
                continue
            nv = normalize_ws(val)
            if len(nv) < lo or len(nv) > hi:
                failures.append(f"row {i+1}: {k} len={len(nv)} outside [{lo},{hi}]")
            if has_bad_ctrl(val):
                failures.append(f"row {i+1}: {k} contains control/NUL char")
        if normalize_ws(r["chosen"]) == normalize_ws(r["rejected"]):
            failures.append(f"row {i+1}: chosen == rejected")
        if normalize_ws(r["truth"]) == normalize_ws(r["rejected"]):
            failures.append(f"row {i+1}: truth == rejected")
        if len(r["prompt"]) > 400:
            warnings.append(f"row {i+1}: prompt>{400} chars ({len(r['prompt'])})")
        if len(r["truth"]) > 700:
            warnings.append(f"row {i+1}: truth>{700} chars ({len(r['truth'])})")
        prov = r.get("provenance") or {}
        if prov.get("source_kind") == "public_api" and str(prov.get("source_url", "")).startswith("https://"):
            attested += 1

    # 2. Shortcut gate (--check-data exact parity)
    rej_counts = Counter(r["rejected"].strip() for r in rows)
    uniq_rej = len(rej_counts) / n
    top_rej_share = rej_counts.most_common(1)[0][1] / n
    if uniq_rej < 0.80:
        failures.append(f"uniq_rejected={uniq_rej:.1%} < 80%")
    if n >= 50 and top_rej_share > 0.02:
        failures.append(f"top_rejected_share={top_rej_share:.1%} > 2%")
    elif top_rej_share > (1.0 / n) + 1e-9:
        failures.append(f"duplicate rejected answer (max count={rej_counts.most_common(1)[0][1]})")

    longer = sum(1 for r in rows if len(r["chosen"]) > len(r["rejected"]))
    ties = sum(1 for r in rows if len(r["chosen"]) == len(r["rejected"]))
    len_acc = (longer + 0.5 * ties) / n
    len_shortcut = max(len_acc, 1.0 - len_acc)
    if len_shortcut > 0.65:
        failures.append(f"len_shortcut={len_shortcut:.1%} > 65%")

    tr, ev = split_pairs(rows, 0.2, 42)
    seen_tr = {r["rejected"].strip() for r in tr}
    leak = sum(1 for r in ev if r["rejected"].strip() in seen_tr) / max(1, len(ev))
    if leak > 0.10:
        failures.append(f"leak={leak:.1%} > 10%")

    bow_vals = [a for a in (surface_probe_acc(rows, s, 0.2) for s in (42, 0, 1, 7, 123)) if not math.isnan(a)]
    bow_acc = sum(bow_vals) / len(bow_vals) if bow_vals else float("nan")
    if not math.isnan(bow_acc) and bow_acc > 0.65:
        failures.append(f"surface_bow_acc={bow_acc:.3f} > 0.650")

    # 3. Anti-near-duplicate: intra-batch AND cross-batch (against existing same-intent files)
    norm_prompts = [normalize_ws(r["prompt"]) for r in rows]
    p_toks = [alnum_tokens(p) for p in norm_prompts]
    p_sets = [set(t) for t in p_toks]
    p_3g = [ngrams(t, 3) for t in p_toks]

    dup_exact = n - len(set(p.lower() for p in norm_prompts))
    if dup_exact > 0:
        failures.append(f"exact duplicate prompts inside batch: {dup_exact}")

    max_jac_intra, max_3g_intra, max_seq_intra = 0.0, 0.0, 0.0
    high_jac_intra = 0
    for i in range(n):
        for j in range(i):
            jc = jaccard_set(p_sets[i], p_sets[j])
            if jc > max_jac_intra:
                max_jac_intra = jc
            if jc >= 0.70:
                high_jac_intra += 1
            g3 = jaccard_set(p_3g[i], p_3g[j])
            if g3 > max_3g_intra:
                max_3g_intra = g3
            if jc >= 0.45 or abs(len(norm_prompts[i]) - len(norm_prompts[j])) < 40:
                sm = SequenceMatcher(None, norm_prompts[i].lower(), norm_prompts[j].lower()).ratio()
                if sm > max_seq_intra:
                    max_seq_intra = sm

    # Cross-batch vs existing files
    ex_norm = [normalize_ws(p) for p in existing_prompts]
    ex_toks = [alnum_tokens(p) for p in ex_norm]
    ex_sets = [set(t) for t in ex_toks]
    ex_norm_lower = {p.lower() for p in ex_norm}

    max_jac_cross, max_seq_cross = 0.0, 0.0
    dup_exact_cross = 0
    for i in range(n):
        if norm_prompts[i].lower() in ex_norm_lower:
            dup_exact_cross += 1
        for j in range(len(ex_sets)):
            jc = jaccard_set(p_sets[i], ex_sets[j])
            if jc > max_jac_cross:
                max_jac_cross = jc
            if jc >= 0.45:
                sm = SequenceMatcher(None, norm_prompts[i].lower(), ex_norm[j].lower()).ratio()
                if sm > max_seq_cross:
                    max_seq_cross = sm

    if dup_exact_cross > 0:
        failures.append(f"exact cross-batch duplicate prompts: {dup_exact_cross}")
    if max_jac_intra >= 0.75:
        failures.append(f"intra max_jac={max_jac_intra:.3f} >= 0.75 (high risk of near_duplicate)")
    if max_jac_cross >= 0.75:
        failures.append(f"cross max_jac={max_jac_cross:.3f} >= 0.75 (overlap with existing batch)")
    if max_seq_intra >= 0.82:
        warnings.append(f"intra max_seq={max_seq_intra:.3f} >= 0.82")
    if max_seq_cross >= 0.82:
        warnings.append(f"cross max_seq={max_seq_cross:.3f} >= 0.82")

    return {
        "intent": intent,
        "file": f"private_eval_material/{path.name}",
        "bytes": len(raw_bytes),
        "n": n,
        "attested": attested,
        "ok": len(failures) == 0,
        "unique_rejected": round(uniq_rej, 4),
        "len_acc": round(len_acc, 4),
        "len_shortcut": round(len_shortcut, 4),
        "leak": round(leak, 4),
        "bow_acc": round(bow_acc, 4) if not math.isnan(bow_acc) else None,
        "max_jac_intra": round(max_jac_intra, 3),
        "max_3g_intra": round(max_3g_intra, 3),
        "max_seq_intra": round(max_seq_intra, 3),
        "max_jac_cross": round(max_jac_cross, 3),
        "max_seq_cross": round(max_seq_cross, 3),
        "high_jac_intra_pairs": high_jac_intra,
        "prompt_max_len": max(len(r["prompt"]) for r in rows),
        "truth_max_len": max(len(r["truth"]) for r in rows),
        "failures": failures,
        "warnings": warnings[:5],
    }


def main() -> int:
    boost_files = sorted(PRIV_DIR.glob("*_boost_v2.jsonl"))
    if not boost_files:
        print("No *_boost_v2.jsonl files found in private_eval_material/")
        return 1

    # Load all existing non-boost prompts grouped by intent
    existing_by_intent: dict[str, list[str]] = {}
    all_existing: list[str] = []
    for p in sorted(PRIV_DIR.glob("*.jsonl")):
        if "_boost_v2" in p.name or "truth" in p.name:
            continue
        intent = p.stem
        rows = [json.loads(l) for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]
        prompts = [r["prompt"] for r in rows if "prompt" in r]
        existing_by_intent[intent] = prompts
        all_existing.extend(prompts)

    results = []
    total_rows = 0
    total_attested = 0
    all_ok = True
    for bf in boost_files:
        intent = bf.name.replace("_boost_v2.jsonl", "")
        res = validate_batch(bf, existing_by_intent.get(intent, []))
        results.append(res)
        total_rows += res["n"]
        total_attested += res["attested"]
        if not res["ok"]:
            all_ok = False
        status = "PASS" if res["ok"] else "FAIL"
        print(
            f"[{status}] {res['intent']:38s} n={res['n']:2d} att={res['attested']:2d} "
            f"uRej={res['unique_rejected']:.0%} len={res['len_acc']:.3f} bow={res['bow_acc']:.3f} "
            f"jacIn={res['max_jac_intra']:.3f} seqIn={res['max_seq_intra']:.3f} "
            f"jacX={res['max_jac_cross']:.3f} pMax={res['prompt_max_len']:3d} tMax={res['truth_max_len']:3d}"
        )
        for f in res["failures"]:
            print(f"    FAILURE: {f}")
        for w in res["warnings"]:
            print(f"    WARN:    {w}")

    # Cross-check between ALL boost batches combined (no duplicate prompts across intents)
    seen_all = Counter()
    for bf in boost_files:
        for l in bf.read_text(encoding="utf-8").splitlines():
            if l.strip():
                r = json.loads(l)
                seen_all[normalize_ws(r["prompt"]).lower()] += 1
    cross_dups = sum(1 for c in seen_all.values() if c > 1)
    if cross_dups:
        print(f"FAIL: {cross_dups} duplicate prompts across boost batches!")
        all_ok = False

    print(f"\nSUMMARY: {len(results)} batches | {total_rows} total rows ({total_attested} attested public_api) | cross_dups={cross_dups} | ALL_OK={all_ok}")
    out_summary = PRIV_DIR / "_boost_v2_validation.json"
    out_summary.write_text(json.dumps({"total_rows": total_rows, "total_attested": total_attested, "all_ok": all_ok, "cross_dups": cross_dups, "batches": results}, indent=2), encoding="utf-8")
    return 0 if all_ok else 2


if __name__ == "__main__":
    raise SystemExit(main())
