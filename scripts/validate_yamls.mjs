#!/usr/bin/env node
/**
 * Strict Telegraph V2 YAML Validator & Manifest Generator
 * Validates every Miner YAML and Truth Source YAML against the closed V2 schema
 * rules documented in telegraph-docs/miners/yaml-config.md, checks slug pattern,
 * canonical intent names, closed property sets, and computes raw-bytes SHA-256 hashes.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";

// Allow running either with installed js-yaml or zero-dep check fallback
let yaml = null;
try {
  const mod = await import("js-yaml");
  yaml = mod.default || mod;
} catch {
  // Handled below if node_modules not installed yet
}

const ROOT_ALLOWED = new Set([
  "version", "kind", "id", "slug", "protocol", "name", "description", "base_url",
  "input_schema", "output_schema", "intent_mapping", "polling", "cache_ttl_sec",
  "rate_limit_per_sec", "circuit_threshold", "circuit_cooldown_seconds",
  "docs", "limitations", "errors", "auth", "endpoints", "semantics", "on_chain",
]);

const ENDPOINT_ALLOWED = new Set([
  "path", "external_path", "method", "description", "intents", "params",
  "endpoint_base_url", "content_type", "multipart_fields", "param_map",
]);

const SIGNAL_MAPPING_ALLOWED = new Set([
  "confidence_field", "label_field", "reason_field",
]);

const AUTH_ALLOWED = new Set([
  "type", "env_var", "header_name", "value_prefix", "inject",
]);

const VALID_CANONICAL_SAMPLE = new Set([
  "MINING_HASHPRICE_VERIFY_GENERAL",
  "GRID_POWER_PRICE_GENERAL",
  "ROUTE_ETA_GENERAL",
  "MACRO_ECONOMIC_INDICATOR_GENERAL",
  "VALIDATOR_PERFORMANCE_VERIFY_GENERAL",
  "SENSOR_TELEMETRY_VERIFY_GENERAL",
  "MALWARE_DETECTION_HASH",
  "CODE_PATCH_VERIFY_GENERAL",
]);

function checkPrefixMistake(intent) {
  const knownPrefixes = [
    "MINING_HASHPRICE_VERIFY", "GRID_POWER_PRICE", "ROUTE_ETA",
    "MACRO_ECONOMIC_INDICATOR", "VALIDATOR_PERFORMANCE_VERIFY",
    "SENSOR_TELEMETRY_VERIFY", "MALWARE_DETECTION", "CODE_PATCH_VERIFY",
  ];
  return knownPrefixes.includes(intent);
}

export function validateMinerDoc(doc, filePath, { isTruthSource = false } = {}) {
  const errors = [];
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return [`${filePath}: document must be a YAML mapping`];
  }

  for (const req of ["version", "kind", "slug", "name", "base_url"]) {
    if (!doc[req]) errors.push(`${filePath}: missing required top-level field '${req}'`);
  }

  for (const k of Object.keys(doc)) {
    if (!ROOT_ALLOWED.has(k)) {
      errors.push(`${filePath}: (root): Additional property '${k}' is not allowed`);
    }
  }

  if (doc.version !== "1") errors.push(`${filePath}: version must be string "1"`);
  if (!["miner", "validator", "subnet"].includes(doc.kind)) {
    errors.push(`${filePath}: kind must be miner|validator|subnet`);
  }
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(String(doc.slug || "")) || /^\d+$/.test(String(doc.slug || ""))) {
    errors.push(`${filePath}: slug '${doc.slug}' must be kebab-case with at least one letter`);
  }
  if (!/^https?:\/\/.+/.test(String(doc.base_url || ""))) {
    errors.push(`${filePath}: base_url must start with http:// or https://`);
  }
  if (isTruthSource) {
    if (!String(doc.base_url || "").startsWith("https://")) {
      errors.push(`${filePath}: truth_source base_url must use https://`);
    }
    if (!doc.auth || doc.auth.type !== "none") {
      errors.push(`${filePath}: truth_source auth.type must be 'none'`);
    }
  }

  if (doc.auth) {
    if (!["bearer", "header", "none"].includes(doc.auth.type)) {
      errors.push(`${filePath}: auth.type '${doc.auth.type}' invalid`);
    }
    for (const k of Object.keys(doc.auth)) {
      if (!AUTH_ALLOWED.has(k)) errors.push(`${filePath}: auth: Additional property '${k}' is not allowed`);
    }
  }

  const supported = doc.semantics?.supported_intents || [];
  if (!Array.isArray(supported) || supported.length === 0) {
    errors.push(`${filePath}: semantics.supported_intents must be a non-empty array`);
  }
  if (doc.semantics?.signal_mapping) {
    for (const k of Object.keys(doc.semantics.signal_mapping)) {
      if (!SIGNAL_MAPPING_ALLOWED.has(k)) {
        errors.push(`${filePath}: semantics.signal_mapping: Additional property '${k}' is not allowed`);
      }
    }
  }

  for (const intent of supported) {
    if (checkPrefixMistake(intent)) {
      errors.push(`${filePath}: supported_intents contains prefix '${intent}' instead of canonical intent`);
    }
  }

  if (!Array.isArray(doc.endpoints) || doc.endpoints.length === 0) {
    errors.push(`${filePath}: endpoints must be a non-empty array`);
  } else {
    let anyEndpointHasIntents = false;
    doc.endpoints.forEach((ep, idx) => {
      for (const k of Object.keys(ep)) {
        if (!ENDPOINT_ALLOWED.has(k)) {
          errors.push(`${filePath}: endpoints.${idx}: Additional property '${k}' is not allowed`);
        }
      }
      if (!ep.path || !ep.external_path || !ep.method || !ep.description) {
        errors.push(`${filePath}: endpoints.${idx} missing path/external_path/method/description`);
      }
      if (Array.isArray(ep.intents) && ep.intents.length > 0) {
        anyEndpointHasIntents = true;
        for (const it of ep.intents) {
          if (it !== "*" && !supported.includes(it)) {
            errors.push(`${filePath}: endpoints.${idx} declares intent '${it}' not in semantics.supported_intents`);
          }
        }
      }
    });
    if (!anyEndpointHasIntents) {
      errors.push(`${filePath}: no endpoint declares any intents`);
    }
  }

  if (doc.intent_mapping) {
    const endpointPaths = new Set((doc.endpoints || []).map((e) => e.path));
    for (const [intent, cfg] of Object.entries(doc.intent_mapping)) {
      if (!supported.includes(intent)) {
        errors.push(`${filePath}: intent_mapping.${intent} not in supported_intents`);
      }
      if (!endpointPaths.has(cfg.endpoint)) {
        errors.push(`${filePath}: intent_mapping.${intent}.endpoint '${cfg.endpoint}' not declared`);
      }
      if (!cfg.output || Object.keys(cfg.output).length === 0) {
        errors.push(`${filePath}: intent_mapping.${intent}.output must not be empty`);
      }
    }
  }

  return errors;
}

async function main() {
  if (!yaml) {
    console.error("js-yaml not installed yet; run `npm install` first.");
    process.exit(1);
  }
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1")), "..");
  const minersDir = path.join(root, "miners");
  const truthDir = path.join(root, "eval_material", "truth_sources");

  const targets = [];
  for (const sub of fs.readdirSync(minersDir)) {
    const p = path.join(minersDir, sub, "miner.yaml");
    if (fs.existsSync(p)) targets.push({ path: p, isTruthSource: false });
  }
  if (fs.existsSync(truthDir)) {
    for (const f of fs.readdirSync(truthDir)) {
      if (f.endsWith(".yaml")) targets.push({ path: path.join(truthDir, f), isTruthSource: true });
    }
  }

  let allErrors = [];
  const manifest = [];
  for (const t of targets) {
    const raw = fs.readFileSync(t.path);
    const sha256 = "0x" + crypto.createHash("sha256").update(raw).digest("hex");
    const doc = yaml.load(raw.toString("utf8"));
    const errs = validateMinerDoc(doc, path.relative(root, t.path), { isTruthSource: t.isTruthSource });
    allErrors = allErrors.concat(errs);
    manifest.push({
      file: path.relative(root, t.path).replace(/\\/g, "/"),
      slug: doc?.slug,
      intents: doc?.semantics?.supported_intents || [],
      sha256,
      bytes: raw.length,
    });
  }

  console.log(JSON.stringify({ valid: allErrors.length === 0, count: manifest.length, manifest, errors: allErrors }, null, 2));
  if (allErrors.length > 0) process.exit(1);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("validate_yamls.mjs")) {
  main();
}
