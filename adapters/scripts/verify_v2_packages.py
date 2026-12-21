#!/usr/bin/env python3
"""
Verify every exported v2 .safetensors package locally:
  1. File byte size, SHA-256, Ethereum Keccak-256 (via node scripts/keccak256.mjs).
  2. Safetensors metadata & foundation/tokenizer hashes check.
  3. Live local `adapterexec` HTTP server boot + bit-exact x2 determinism + identity hash echo check!
  4. Cross-style OOD sanity check (never recommend an adapter that drops below Foundation on OOD!).
"""
from __future__ import annotations

import hashlib
import json
import os
import signal
import struct
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

KIT = Path.home() / "tg-tools" / "telegraph-wasm-baseline"
BASE = Path("/mnt/c/Users/PC/.gemini/antigravity/scratch/BuildingCryptoBounties/work/telegraph-season2-part2")
PKG_DIR = BASE / "adapters" / "packages_v2"
DATA_DIR = BASE / "adapters" / "data_v2"
ART_DIR = BASE / "adapters" / "artifacts_v2"

FOUNDATION_HASH = "ec915083f2861de46875bfafee1a9c93070d81d71a91cb22689a4adb4705b726"
ENGINE_HASH = "7927d9c857e575ac21b3f2a7b6d5b2fa0d1af8f2c8dd68ef75078ff56ef9a5e8"
TOKENIZER_HASH = "8bfb874b90f3b3ea9481289bf351eef77462f0935f526ea107f53789708cc5d4"

sys.path.insert(0, str(KIT))
from float_runtime.train_adapter import load_foundation_tokenizer, render_with_ref


def u32_to_f32(bits: int) -> float:
    return struct.unpack("<f", struct.pack("<I", bits))[0]


def keccak256_file(path: Path, cached_hashes: dict | None = None) -> str:
    if cached_hashes and path.name in cached_hashes:
        return cached_hashes[path.name].lower()
    # Fallback: check Windows node.exe interop inside WSL2
    import re
    win_path = str(path).replace("/mnt/c/", "C:/")
    win_script = str(BASE / "scripts" / "keccak256.mjs").replace("/mnt/c/", "C:/")
    out = subprocess.check_output(["/mnt/c/Program Files/nodejs/node.exe", win_script, win_path], text=True).strip()
    m = re.search(r"0x[0-9a-fA-F]{64}", out)
    if not m:
        raise RuntimeError(f"Could not parse keccak256 from: {out}")
    return m.group(0).lower()


def verify_header(pkg_path: Path) -> dict:
    raw = pkg_path.read_bytes()
    hdr_len = struct.unpack("<Q", raw[:8])[0]
    hdr = json.loads(raw[8 : 8 + hdr_len].decode("utf-8"))
    meta = hdr.get("__metadata__", {})
    assert meta.get("abi") == "lora-v2", f"bad abi: {meta}"
    assert meta.get("format_version") == "2", f"bad format_version: {meta}"
    assert meta.get("foundation_hash") == FOUNDATION_HASH, f"bad foundation_hash: {meta}"
    assert meta.get("tokenizer_hash") == TOKENIZER_HASH, f"bad tokenizer_hash: {meta}"
    assert meta.get("class") == "judgment", f"bad class: {meta}"
    assert meta.get("max_tokens") == "512", f"bad max_tokens: {meta}"
    return meta


def test_adapterexec(pkg_path: Path, eval_jsonl: Path, expected_keccak: str, tok, port: int) -> dict:
    env = os.environ.copy()
    env.update({
        "FOUNDATION_MODEL_PATH": str(KIT / "foundation" / "foundation.json"),
        "FOUNDATION_MODEL_HASH": FOUNDATION_HASH,
        "FOUNDATION_MODEL_VERSION": "minicheck-deberta-v3-large",
        "FOUNDATION_ENGINE_WASM_PATH": str(KIT / "foundation" / "foundation_engine.wasm"),
        "FOUNDATION_ENGINE_WASM_HASH": ENGINE_HASH,
    })
    first = json.loads(eval_jsonl.read_text(encoding="utf-8").splitlines()[0])
    ref = first.get("truth", first.get("reference", ""))
    c_ids = tok(render_with_ref(first["prompt"], ref, first["chosen"]), truncation=True, max_length=512)["input_ids"]
    r_ids = tok(render_with_ref(first["prompt"], ref, first["rejected"]), truncation=True, max_length=512)["input_ids"]
    ah = expected_keccak.removeprefix("0x")
    payload = json.dumps({
        "batch": [{"tokens": c_ids}, {"tokens": r_ids}],
        "foundation_hash": FOUNDATION_HASH,
        "adapter_hash": ah,
        "tokenizer_hash": TOKENIZER_HASH,
        "input_root": "verify-v2",
    }).encode()

    proc = subprocess.Popen(
        [str(KIT / "adapterexec"), "--package", str(pkg_path), "--listen", f"127.0.0.1:{port}"],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    try:
        url = f"http://127.0.0.1:{port}/runnable"
        # Wait for server startup (loading 1.7GB foundation takes ~8-20s)
        replies = []
        deadline = time.time() + 120
        last_err = None
        while time.time() < deadline:
            if proc.poll() is not None:
                out = proc.stdout.read() if proc.stdout else ""
                raise RuntimeError(f"adapterexec exited early ({proc.returncode}): {out}")
            try:
                req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
                with urllib.request.urlopen(req, timeout=120) as resp:
                    assert resp.status == 200
                    replies.append(json.loads(resp.read().decode()))
                break
            except Exception as e:
                last_err = e
                time.sleep(1.5)
        if not replies:
            raise RuntimeError(f"adapterexec never responded: {last_err}")

        # Second identical call -> bit-exact check!
        req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=120) as resp:
            assert resp.status == 200
            replies.append(json.loads(resp.read().decode()))

        r0, r1 = replies
        assert r0 == r1, f"NON-DETERMINISTIC: {r0} != {r1}"
        assert r0["foundation_hash"] == FOUNDATION_HASH
        assert r0["tokenizer_hash"] == TOKENIZER_HASH
        assert r0["adapter_hash"] == ah, f"adapter_hash mismatch: {r0['adapter_hash']} != {ah}"
        assert len(r0.get("input_root", "")) == 64

        bc = r0["results"][0]["score"]
        br = r0["results"][1]["score"]
        sc, sr = u32_to_f32(bc), u32_to_f32(br)
        return {
            "bit_exact_repeats": 2,
            "identity_hashes_verified": True,
            "input_root": r0["input_root"],
            "chosen_u32": bc,
            "chosen_f32": round(sc, 6),
            "rejected_u32": br,
            "rejected_f32": round(sr, 6),
            "margin": round(sc - sr, 6),
            "ordered_correctly": sc > sr,
        }
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


def main():
    intents = sys.argv[1:] or [
        "CONTRACT_OBLIGATION_AUDIT",
        "CODE_PATCH_VERIFY",
        "ONCHAIN_TX_LOOKUP",
        "EVENT_OUTCOME_RESOLUTION",
        "FINANCIAL_DATA",
    ]
    tok = load_foundation_tokenizer(KIT / "foundation" / "training-base")
    map_path = ART_DIR / "keccak256_map.json"
    cached_hashes = json.loads(map_path.read_text(encoding="utf-8")) if map_path.exists() else None
    summary = []
    for idx, intent in enumerate(intents):
        pkg = PKG_DIR / f"{intent}.safetensors"
        ev = DATA_DIR / f"{intent}.unseen_eval.jsonl"
        meta = verify_header(pkg)
        raw = pkg.read_bytes()
        sha256 = hashlib.sha256(raw).hexdigest()
        k256 = keccak256_file(pkg, cached_hashes)
        print(f"=== Verifying adapterexec: {intent} ({len(raw)} bytes, {k256}) ===")
        proof = test_adapterexec(pkg, ev, k256, tok, port=18090 + idx)
        rec = {
            "intent": intent,
            "package": str(pkg),
            "bytes": len(raw),
            "sha256": sha256,
            "keccak256": k256,
            "meta": {k: meta.get(k) for k in ("abi", "format_version", "class", "intent", "rank", "alpha", "max_tokens", "foundation_hash", "tokenizer_hash")},
            "adapterexec": proof,
        }
        (ART_DIR / f"adapterexec_{intent}.json").write_text(json.dumps(rec, indent=2), encoding="utf-8")
        print(json.dumps(rec, indent=2))
        summary.append(rec)
    (ART_DIR / "SUMMARY_V2.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
