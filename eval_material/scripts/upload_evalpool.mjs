#!/usr/bin/env node
/**
 * EIP-191 Signed Uploader & Hackathon Submitter for Telegraph Evaluation Pool Material
 *
 * Never stores or commits private keys. Reads PRIVATE_KEY from environment at runtime.
 * Usage:
 *   # Dry-run validate & print exact payload hashes without sending:
 *   node eval_material/scripts/upload_evalpool.mjs --intent MINING_HASHPRICE_VERIFY_GENERAL --file private_eval_material/MINING_HASHPRICE_VERIFY_GENERAL.jsonl --dry-run
 *
 *   # Upload to devnode (requires PRIVATE_KEY env var):
 *   PRIVATE_KEY=0x... node eval_material/scripts/upload_evalpool.mjs --intent MINING_HASHPRICE_VERIFY_GENERAL --file private_eval_material/MINING_HASHPRICE_VERIFY_GENERAL.jsonl
 *
 *   # Also build truth_source JSONL from a YAML file:
 *   node eval_material/scripts/upload_evalpool.mjs --build-truth-jsonl eval_material/truth_sources/MALWARE_DETECTION_HASH_circl.yaml --out private_eval_material/MALWARE_DETECTION_HASH_truth.jsonl
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { privateKeyToAccount } from "viem/accounts";

const NODE = process.env.TELEGRAPH_URL || "https://devnode.telegraphprotocol.com";
const BACKEND = process.env.TELEGRAPH_API_URL || "https://backend.telegraphprotocol.com";
const CHAIN_ID = process.env.TELEGRAPH_CHAIN_ID || "11155111";

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) args[k] = true;
      else {
        args[k] = next;
        i++;
      }
    }
  }
  return args;
}

function buildTruthJsonl(yamlPath, outPath) {
  const yamlText = fs.readFileSync(yamlPath, "utf8");
  const row = JSON.stringify({
    label_kind: "truth_source",
    source: yamlText,
  });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, row + "\n", "utf8");
  console.log(`Wrote truth_source JSONL (${Buffer.byteLength(row + "\n")} bytes) -> ${outPath}`);
}

async function main() {
  const args = parseArgs(process.argv);

  if (args["build-truth-jsonl"]) {
    const out = args.out || path.join("private_eval_material", "truth_source.jsonl");
    buildTruthJsonl(args["build-truth-jsonl"], out);
    return;
  }

  const intent = args.intent;
  const file = args.file;
  if (!intent || !file) {
    console.error("Usage: --intent <INTENT_ID> --file <path.jsonl> [--dry-run] [--submit-hackathon --account 0x... --name ... --email ... --discord ... --missions ...]");
    process.exit(2);
  }

  const rawBytes = fs.readFileSync(file);
  const lines = rawBytes.toString("utf8").split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) {
    throw new Error(`${file} has 0 JSONL rows`);
  }
  for (let i = 0; i < lines.length; i++) {
    const obj = JSON.parse(lines[i]);
    if (obj.label_kind !== "truth_source") {
      if (!obj.prompt || !obj.chosen || !obj.rejected) {
        throw new Error(`row ${i + 1}: missing prompt/chosen/rejected`);
      }
      if ((obj.label_kind || "preference_pair") === "preference_pair" && !obj.truth) {
        throw new Error(`row ${i + 1}: preference_pair requires 'truth'`);
      }
    }
  }

  const bodySha256 = crypto.createHash("sha256").update(rawBytes).digest("hex");
  const nonce = crypto.randomBytes(16).toString("hex");
  const msg = [
    "Telegraph eval-pool submission v1",
    `intent_id: ${intent}`,
    `body_sha256: ${bodySha256}`,
    `nonce: ${nonce}`,
    `chain_id: ${CHAIN_ID}`,
  ].join("\n");

  console.log(`Prepared ${lines.length} rows for ${intent} (${rawBytes.length} bytes, sha256=${bodySha256})`);
  if (args["dry-run"]) {
    console.log("DRY-RUN message to sign:\n" + msg);
    return;
  }

  const pk = process.env.PRIVATE_KEY;
  if (!pk) {
    throw new Error("PRIVATE_KEY environment variable is required for live upload (use --dry-run to preview)");
  }
  const account = privateKeyToAccount(pk.startsWith("0x") ? pk : `0x${pk}`);
  const signature = await account.signMessage({ message: msg });
  const uploadUrl = `${NODE}/api/evalpool/submissions?intent_id=${encodeURIComponent(intent)}&submitter=${account.address}`;

  const res = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-ndjson",
      "X-Evalpool-Signature": signature,
      "X-Evalpool-Nonce": nonce,
    },
    body: rawBytes,
  });
  const reply = await res.json();
  console.log("Upload HTTP", res.status, JSON.stringify(reply, null, 2));
  if (!res.ok) process.exit(1);

  if (args["submit-hackathon"]) {
    const mineUrl = `${NODE}/api/evalpool/submissions/mine?submitter=${account.address}&intent_id=${encodeURIComponent(intent)}&limit=5000`;
    const mine = await (await fetch(mineUrl)).json();
    const rowHashes = (mine.rows || []).filter((r) => r.status !== "rejected").map((r) => r.row_hash);
    console.log(`Found ${rowHashes.length} non-rejected rows for ${intent} to register via hackathon API`);
    const anjomanAccount = args.account || account.address;
    for (const rowHash of rowHashes) {
      const hm = [
        "Telegraph Hackathon S2P2",
        "Action: submit",
        "Track: EVAL",
        `Item: ${rowHash}`,
        `Account: ${anjomanAccount}`,
        `Issued: ${new Date().toISOString()}`,
      ].join("\n");
      const hSig = await account.signMessage({ message: hm });
      const hRes = await fetch(`${BACKEND}/hackathon/signed/eval-submissions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: hm,
          signature: hSig,
          contactName: args.name || "XYZyrAI",
          contactEmail: args.email || "zyrathegreat@proton.me",
          discordUsername: args.discord || "XYZyrAI",
          projectName: args.project || `XYZyrAI ${intent} Eval Material`,
          missions: args.missions ? args.missions.split(",") : undefined,
        }),
      });
      if (hRes.status === 409) continue; // already submitted
      if (!hRes.ok) {
        console.warn("Hackathon submit warning:", rowHash, hRes.status, await hRes.text());
      }
    }
  }
}

main().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
