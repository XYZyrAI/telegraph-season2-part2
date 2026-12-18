#!/usr/bin/env node
/**
 * Print Keccak-256 (EVM / Telegraph wasm_hash) and SHA-256 of any binary file (e.g. .safetensors).
 * Usage: node scripts/keccak256.mjs <path-to-file>
 */
import fs from "node:fs";
import crypto from "node:crypto";
import { keccak256 } from "viem";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/keccak256.mjs <path>");
  process.exit(2);
}
const buf = fs.readFileSync(file);
console.log(JSON.stringify({
  file,
  bytes: buf.length,
  keccak256: keccak256(buf),
  sha256: crypto.createHash("sha256").update(buf).digest("hex"),
}, null, 2));
