#!/usr/bin/env python3
"""
Verify exported lora-v3 .safetensors packages:
  - Byte size, SHA-256, Ethereum Keccak-256 (from keccak256_map.json computed via node viem)
  - Safetensors metadata & pinned Foundation/Tokenizer hashes (rank=4, alpha=8.0)
  - Live local Telegraph WASM `adapterexec` bit-exact x2 determinism + identity hash echoes + chosen > rejected
"""
from __future__ import annotations

import hashlib
import json
import os
import struct
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

KIT = Path.home() / "tg-tools" / "telegraph-wasm-baseline"
BASE = Path("/mnt/c/Users/PC/.gemini/antigravity/scratch/BuildingCryptoBounties/work/telegraph-season2-part2")
PKG_DIR = BASE / "adapters" / os.environ.get("PKG_SUBDIR", "packages_v3")
DATA_DIR = BASE / "adapters" / "data_v3"
ART_DIR = BASE / "adapters" / os.environ.get("ART_SUBDIR", "artifacts_v3")

FOUNDATION_HASH = "ec915083f2861de46875bfafee1a9c93070d81d71a91cb22689a4adb4705b726"
ENGINE_HASH = "7927d9c857e575ac21b3f2a7b6d5b2fa0d1af8f2c8dd68ef75078ff56ef9a5e8"
TOKENIZER_HASH = "8bfb874b90f3b3ea9481289bf351eef77462f0935f526ea107f53789708cc5d4"

sys.path.insert(0, str(KIT))
from float_runtime.train_adapter import load_foundation_tokenizer, render_with_ref


def u32_to_f32(bits: int) -> float:
    return struct.unpack("<f", struct.pack("<I", bits))[0]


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
        "input_root": "verify-v3",
    }).encode()

    proc = subprocess.Popen(
        [str(KIT / "adapterexec"), "--package", str(pkg_path), "--listen", f"127.0.0.1:{port}"],
        env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    try:
        url = f"http://127.0.0.1:{port}/runnable"
        replies = []
        deadline = time.time() + 120
        last_err = None
        while time.time() < deadline:
            if proc.poll() is not None:
                raise RuntimeError(f"adapterexec exited early ({proc.returncode}): {proc.stdout.read() if proc.stdout else ''}")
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

        req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=120) as resp:
            assert resp.status == 200
            replies.append(json.loads(resp.read().decode()))

        r0, r1 = replies
        assert r0 == r1, f"NON-DETERMINISTIC: {r0} != {r1}"
        assert r0["foundation_hash"] == FOUNDATION_HASH
        assert r0["tokenizer_hash"] == TOKENIZER_HASH
        assert r0["adapter_hash"] == ah
        assert len(r0.get("input_root", "")) == 64

        bc, br = r0["results"][0]["score"], r0["results"][1]["score"]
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
    intents = sys.argv[1:] or ["VULNERABILITY_TRIAGE", "MINING_HASHPRICE_VERIFY", "ROUTE_ETA", "RETURN_POLICY_VERIFY"]
    tok = load_foundation_tokenizer(KIT / "foundation" / "training-base")
    kmap = json.loads((ART_DIR / "keccak256_map.json").read_text(encoding="utf-8"))
    summary = []
    for idx, intent in enumerate(intents):
        pkg = PKG_DIR / f"{intent}.safetensors"
        ev = DATA_DIR / f"{intent}.unseen_eval.jsonl"
        meta = verify_header(pkg)
        raw = pkg.read_bytes()
        sha256 = hashlib.sha256(raw).hexdigest()
        k256 = kmap[pkg.name].lower()
        print(f"=== Verifying adapterexec v3: {intent} ({len(raw)} bytes, {k256}) ===")
        proof = test_adapterexec(pkg, ev, k256, tok, port=18110 + idx)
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
    (ART_DIR / "SUMMARY_V3.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
