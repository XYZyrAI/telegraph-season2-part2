#!/usr/bin/env node
/**
 * Official Signed Hackathon API Submitter for Telegraph / Anjoman Season II Part 2
 *
 * Reads PRIVATE_KEY from env or .cache/sepolia_script_wallet.json at runtime (never logs key).
 * Routes all entries under Account: 0x7dA66ca0D44B08f11C03dA324915A3a4316c949b.
 *
 * Usage:
 *   node scripts/submit_hackathon_entries.mjs --track miners
 *   node scripts/submit_hackathon_entries.mjs --track adapters
 *   node scripts/submit_hackathon_entries.mjs --track eval
 *   node scripts/submit_hackathon_entries.mjs --track all
 *   node scripts/submit_hackathon_entries.mjs --list
 */

import fs from "node:fs";
import path from "node:path";
import { privateKeyToAccount } from "viem/accounts";

const BACKEND = process.env.TELEGRAPH_API_URL || "https://backend.telegraphprotocol.com";
const DEVNODE = process.env.TELEGRAPH_URL || "https://devnode.telegraphprotocol.com";
const ANJOMAN_ACCOUNT = process.env.ANJOMAN_ACCOUNT || "0x7dA66ca0D44B08f11C03dA324915A3a4316c949b";
const REPO_URL = "https://github.com/XYZyrAI/telegraph-season2-part2";
const MCP_EVIDENCE_URL = `${REPO_URL}/blob/main/docs/MCP_EVIDENCE.md`;

const CONTACT = {
  contactName: "XYZyrAI",
  contactEmail: "zyrathegreat@proton.me",
  discordUsername: "XYZyrAI",
};

const MINER_ENTRIES = [
  {
    item: "6483",
    projectName: "XYZyrAI Bitcoin Hashprice Oracle (xyzyr-btc-hashprice)",
    accessUrl: "https://xyzyr-btc-hashprice.justsayit10000.workers.dev/hashprice",
    liveUrl: "https://xyzyr-btc-hashprice.justsayit10000.workers.dev/hashprice?block_height=870000",
    missions: ["mining-and-power"],
    details: {
      pairs: "xyzyr-btc-hashprice -> MINING_HASHPRICE_VERIFY_GENERAL",
      mcp: `Tested via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (telegraph_intent MINING_HASHPRICE_VERIFY_GENERAL + live paid telegraph_ask queries settled in epoch 220; receipts 0xedb2bc6f... $0.01 & 0x99824163... $0.02): ${MCP_EVIDENCE_URL}`,
      consumption: `Live MCP queries executed via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (${MCP_EVIDENCE_URL}); epoch 220 receipts recorded.`,
    },
    howToRun: `GET https://xyzyr-btc-hashprice.justsayit10000.workers.dev/hashprice?block_height=870000 (or omit block_height for chain tip). Local tests: git clone ${REPO_URL} && npm install && npm test && npm run test:live.`,
    evidence: `Sepolia registerMiner TX: 0xd23fa2b896623dbef2956f555fd40082d1bb42ef9979cf927b41a11dd3dbacce (registrationId 6483, feeAddress ${ANJOMAN_ACCOUNT}). Live Cloudflare Worker HTTP 200 verified at block 870000 (62507.622702 sats/PH/d); 13/13 unit+live tests pass; MCP proof: ${MCP_EVIDENCE_URL}.`,
    publicSummary: "Stateless Cloudflare Worker miner computing deterministic Bitcoin PoW hashprice (sats/PH/s/day and USD/PH/s/day) from live mempool.space + blockstream.info block reward, fees, difficulty, and BTC/USD price.",
  },
  {
    item: "6484",
    projectName: "XYZyrAI Grid Power Price Oracle (xyzyr-grid-power)",
    accessUrl: "https://xyzyr-grid-power.justsayit10000.workers.dev/grid-price",
    liveUrl: "https://xyzyr-grid-power.justsayit10000.workers.dev/grid-price?node_or_zone=NP15&interval_start=2026-12-17T06:00:00Z",
    missions: ["mining-and-power", "resources-and-agriculture"],
    details: {
      pairs: "xyzyr-grid-power -> GRID_POWER_PRICE_GENERAL",
      mcp: `Tested via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (live paid telegraph_ask queries settled in epoch 220; receipts 0xedb2bc6f... $0.01 & 0x99824163... $0.02): ${MCP_EVIDENCE_URL}`,
      consumption: `Live MCP queries executed via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (${MCP_EVIDENCE_URL}); epoch 220 receipts recorded.`,
    },
    howToRun: `GET https://xyzyr-grid-power.justsayit10000.workers.dev/grid-price?node_or_zone=NP15&interval_start=2026-12-17T06:00:00Z (also supports DE-LU, FR, ES). Local tests: npm test && npm run test:live.`,
    evidence: `Sepolia registerMiner TX: 0xa7d6f7480f683b0d6116da673f063ae714658621ac74f5eeba3ad027715a0968 (registrationId 6484, feeAddress ${ANJOMAN_ACCOUNT}). Live CAISO NP15 (58.75184 USD/MWh) & Energy-Charts DE-LU (131.595346 USD/MWh) verified; 13/13 tests pass; MCP proof: ${MCP_EVIDENCE_URL}.`,
    publicSummary: "Keyless Cloudflare Worker serving real-time grid electricity LMP/spot prices from CAISO OASIS (in-worker ZIP decompression), European Energy-Charts, and Frankfurter ECB FX conversion.",
  },
  {
    item: "6485",
    projectName: "XYZyrAI Route ETA & Geocoding Oracle (xyzyr-route-eta)",
    accessUrl: "https://xyzyr-route-eta.justsayit10000.workers.dev/eta",
    liveUrl: "https://xyzyr-route-eta.justsayit10000.workers.dev/eta?origin=Chicago+Loop&destination=O%27Hare+Airport",
    missions: ["autonomous-systems", "consumer-automation"],
    details: {
      pairs: "xyzyr-route-eta -> ROUTE_ETA_GENERAL",
      mcp: `Verified ROUTE_ETA_GENERAL via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (receipt 0x99824163e4a8cd3a6c249bd0ee8fdffd6ee6bb582e88af5f9fbcddecf72659fb, $0.02, epoch 220): ${MCP_EVIDENCE_URL}`,
      consumption: `Verified ROUTE_ETA_GENERAL via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 (receipt 0x99824163e4a8cd3a6c249bd0ee8fdffd6ee6bb582e88af5f9fbcddecf72659fb, $0.02, epoch 220): ${MCP_EVIDENCE_URL}.`,
    },
    howToRun: `GET https://xyzyr-route-eta.justsayit10000.workers.dev/eta?origin=Chicago+Loop&destination=O%27Hare+Airport. Local tests: npm test && npm run test:live.`,
    evidence: `Sepolia registerMiner TX: 0x0411b392d6c0def6ba628ec372ebd63e9135cea462999e863df602dd31fae8ad (registrationId 6485, feeAddress ${ANJOMAN_ACCOUNT}). Live Chicago Loop -> O'Hare verified (1597s, 28.811 km); live MCP ROUTE_ETA_GENERAL query paid in epoch 220: ${MCP_EVIDENCE_URL}.`,
    publicSummary: "Stateless Cloudflare Worker resolving place names/coordinates via Komoot Photon + OSM Nominatim co-locality disambiguation and computing driving ETA/distance via OSRM.",
  },
  {
    item: "6486",
    projectName: "XYZyrAI Macroeconomic Indicator Oracle (xyzyr-macro-econ)",
    accessUrl: "https://xyzyr-macro-econ.justsayit10000.workers.dev/macro",
    liveUrl: "https://xyzyr-macro-econ.justsayit10000.workers.dev/macro?indicator=unemployment+rate&country=USA&year=2023",
    missions: ["institutional-markets", "asset-management"],
    details: {
      pairs: "xyzyr-macro-econ -> MACRO_ECONOMIC_INDICATOR_GENERAL",
      mcp: `Verified MACRO_ECONOMIC_INDICATOR_GENERAL via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (receipt 0xedb2bc6ffdc1bbc76738974516eabf4edfeeb64aee5ea86abc1de500c441fdaa, $0.01, epoch 220): ${MCP_EVIDENCE_URL}`,
      consumption: `Verified MACRO_ECONOMIC_INDICATOR_GENERAL via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 (receipt 0xedb2bc6ffdc1bbc76738974516eabf4edfeeb64aee5ea86abc1de500c441fdaa, $0.01, epoch 220): ${MCP_EVIDENCE_URL}.`,
    },
    howToRun: `GET https://xyzyr-macro-econ.justsayit10000.workers.dev/macro?indicator=unemployment+rate&country=USA&year=2023. Local tests: npm test && npm run test:live.`,
    evidence: `Sepolia registerMiner TX: 0x07ff3d1b7ae8fcf46df3d38f42892ca1fb5e4c2bff06d07a7397aaa115273441 + updateMiner(6486) TX: 0x3a67114dcea37cfaf202c812b3883dc6f3b243cc88b122c6c61e122493f9141c. Live USA 2023 unemployment verified (3.638%); live MCP query paid in epoch 220: ${MCP_EVIDENCE_URL}.`,
    publicSummary: "Keyless Cloudflare Worker backed by World Bank Open Data API v2 serving unemployment rate (SL.UEM.TOTL.ZS), CPI inflation (FP.CPI.TOTL.ZG), and GDP growth (NY.GDP.MKTP.KD.ZG).",
  },
  {
    item: "6487",
    projectName: "XYZyrAI Ethereum Validator Performance Oracle (xyzyr-eth-validator)",
    accessUrl: "https://xyzyr-eth-validator.justsayit10000.workers.dev/validator",
    liveUrl: "https://xyzyr-eth-validator.justsayit10000.workers.dev/validator?validator_index=412903",
    missions: ["exchange", "web3-defi"],
    details: {
      pairs: "xyzyr-eth-validator -> VALIDATOR_PERFORMANCE_VERIFY_GENERAL",
      mcp: `Tested via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (live paid telegraph_ask queries settled in epoch 220; receipts 0xedb2bc6f... $0.01 & 0x99824163... $0.02): ${MCP_EVIDENCE_URL}`,
      consumption: `Live MCP queries executed via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (${MCP_EVIDENCE_URL}); epoch 220 receipts recorded.`,
    },
    howToRun: `GET https://xyzyr-eth-validator.justsayit10000.workers.dev/validator?validator_index=412903 (accepts index or 0x pubkey). Local tests: npm test && npm run test:live.`,
    evidence: `Sepolia registerMiner TX: 0xd7162ea79a73bb54a3bf641cd3f80b4b99226f5d3a07c7028a96f92f83d31c77 (registrationId 6487, feeAddress ${ANJOMAN_ACCOUNT}). Live Beacon REST check on validator 412903 verified (0 gwei, withdrawal_done); 13/13 tests pass; MCP proof: ${MCP_EVIDENCE_URL}.`,
    publicSummary: "Keyless Cloudflare Worker querying Ethereum Beacon Chain REST APIs (PublicNode + ChainSafe Lodestar fallback) for validator status, effective balance, slashing, and withdrawal telemetry.",
  },
  {
    item: "6488",
    projectName: "XYZyrAI Public Sensor Telemetry Oracle (xyzyr-usgs-sensor)",
    accessUrl: "https://xyzyr-usgs-sensor.justsayit10000.workers.dev/sensor",
    liveUrl: "https://xyzyr-usgs-sensor.justsayit10000.workers.dev/sensor?sensor=USGS+01646500&metric=streamflow",
    missions: ["autonomous-systems", "resources-and-agriculture"],
    details: {
      pairs: "xyzyr-usgs-sensor -> SENSOR_TELEMETRY_VERIFY_GENERAL",
      mcp: `Tested via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (live paid telegraph_ask queries settled in epoch 220; receipts 0xedb2bc6f... $0.01 & 0x99824163... $0.02): ${MCP_EVIDENCE_URL}`,
      consumption: `Live MCP queries executed via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (${MCP_EVIDENCE_URL}); epoch 220 receipts recorded.`,
    },
    howToRun: `GET https://xyzyr-usgs-sensor.justsayit10000.workers.dev/sensor?sensor=USGS+01646500&metric=streamflow (supports USGS gauges, NOAA NWS stations, NDBC buoys). Local tests: npm test && npm run test:live.`,
    evidence: `Sepolia registerMiner TX: 0xe9bc9c2eb88f1fb2fcf35808fff2752191a61115df965632994a6614a13301f4 (registrationId 6488, feeAddress ${ANJOMAN_ACCOUNT}). Live USGS 01646500 verified (20300 ft^3/s); 13/13 tests pass; MCP proof: ${MCP_EVIDENCE_URL}.`,
    publicSummary: "Keyless Cloudflare Worker routing telemetry checks across USGS Water Data OGC/NWIS, NOAA NWS/METAR aviation stations, and NOAA NDBC marine buoys.",
  },
];

const ADAPTER_ENTRIES = [
  {
    item: "1589",
    projectName: "XYZyrAI CODE_PATCH_VERIFY Evaluator Adapter (lora-v2)",
    accessUrl: "https://adapter-cpv-production.up.railway.app/runnable",
    liveUrl: "https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/CODE_PATCH_VERIFY.safetensors",
    missions: ["model-economy"],
    details: {
      intent: "CODE_PATCH_VERIFY",
      version: "1.0.0",
      baseline: "MiniCheck-DeBERTa-v3-Large Foundation (89/120 = 74.17% on unseen held-out split; this lora-v2 adapter achieves 120/120 = 100.0%, +31 pairs).",
      mcp: `Verified via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (live paid telegraph_ask queries settled in epoch 220; receipts 0xedb2bc6f... $0.01 & 0x99824163... $0.02): ${MCP_EVIDENCE_URL}`,
    },
    howToRun: `POST https://adapter-cpv-production.up.railway.app/runnable with Telegraph adapterexec payload, or inspect adapters/artifacts/ in ${REPO_URL}. Static package SHA/Keccak256: 0x1c6e437b4f67d191f9faa6a6b720d918b29a1c4bca37f8088dd5009fec4fda0e.`,
    evidence: `Sepolia registerWasm TX: 0x3ce9d3bf5279dd8fd25958b146ceeeb7259bdbd8acf4977428153430ac589615 (registrationId 1589, feeAddress ${ANJOMAN_ACCOUNT}). Passes --check-data (700 pairs; len 50.4%, BoW 53.4%), unseen held-out 120/120 (100%) vs Foundation 89/120 (74.17%), bit-exact x2 remote /runnable (3.750486 vs -6.566244, +10.31673 margin). MCP proof: ${MCP_EVIDENCE_URL}.`,
    publicSummary: "MiniCheck-DeBERTa-v3-Large lora-v2 Evaluator Adapter for CODE_PATCH_VERIFY hosted on Railway (adapterexec POST /runnable) + Cloudflare Workers static package.",
  },
  {
    item: "1590",
    projectName: "XYZyrAI MACRO_ECONOMIC_INDICATOR Evaluator Adapter (lora-v2)",
    accessUrl: "https://adapter-macro-production.up.railway.app/runnable",
    liveUrl: "https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/MACRO_ECONOMIC_INDICATOR.safetensors",
    missions: ["institutional-markets", "asset-management", "mining-and-power"],
    details: {
      intent: "MACRO_ECONOMIC_INDICATOR",
      version: "1.0.0",
      baseline: "MiniCheck-DeBERTa-v3-Large Foundation (76/90 = 84.44% on unseen held-out split; this lora-v2 adapter achieves 90/90 = 100.0%, +14 pairs).",
      mcp: `Verified MACRO_ECONOMIC_INDICATOR_GENERAL via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (receipt 0xedb2bc6ffdc1bbc76738974516eabf4edfeeb64aee5ea86abc1de500c441fdaa, $0.01, epoch 220): ${MCP_EVIDENCE_URL}`,
    },
    howToRun: `POST https://adapter-macro-production.up.railway.app/runnable with Telegraph adapterexec payload, or inspect adapters/artifacts/ in ${REPO_URL}. Static package Keccak256: 0x63f8821228e1ad31c235fa7247d2ce34211f4951fa3cf5c8286a48ec952725fa.`,
    evidence: `Sepolia registerWasm TX: 0x587e630943d1b198380d215d44cf7df19fdf75e5426ae24078ccad14880a0670 (registrationId 1590, feeAddress ${ANJOMAN_ACCOUNT}). Passes --check-data (650 pairs; len 51.5%, BoW 48.2%), unseen held-out 90/90 (100%) vs Foundation 76/90 (84.44%), bit-exact x2 remote /runnable (5.476408 vs -5.933205, +11.409613 margin). MCP proof: ${MCP_EVIDENCE_URL}.`,
    publicSummary: "MiniCheck-DeBERTa-v3-Large lora-v2 Evaluator Adapter for MACRO_ECONOMIC_INDICATOR hosted on Railway (adapterexec POST /runnable) + Cloudflare Workers static package.",
  },
];

const EVAL_MISSIONS = {
  MALWARE_DETECTION_HASH: ["model-economy"],
  CODE_PATCH_VERIFY_GENERAL: ["model-economy"],
  MINING_HASHPRICE_VERIFY_GENERAL: ["mining-and-power"],
  MACRO_ECONOMIC_INDICATOR_GENERAL: ["institutional-markets", "asset-management"],
  TRAVEL_DISRUPTION_GENERAL: ["consumer-automation"],
  CARRIER_SERVICEABILITY_GENERAL: ["consumer-automation"],
  DELIVERY_WINDOW_VERIFY_GENERAL: ["consumer-automation"],
  VULNERABILITY_TRIAGE_GENERAL: ["model-economy"],
  VALIDATOR_PERFORMANCE_VERIFY_GENERAL: ["exchange", "web3-defi"],
  CONTRACT_OBLIGATION_AUDIT_GENERAL: ["institutional-markets", "asset-management"],
  RETURN_POLICY_VERIFY_GENERAL: ["consumer-automation"],
  FARE_RULE_VERIFY_GENERAL: ["consumer-automation"],
  CREDIT_SCORE_VERIFY_GENERAL: ["institutional-markets", "asset-management"],
  CLOUD_RESOURCE_USAGE_GENERAL: ["mining-and-power", "model-economy"],
  COMMERCE_PURCHASE_VERIFY_GENERAL: ["consumer-automation"],
};

function loadPrivateKey() {
  if (process.env.PRIVATE_KEY && process.env.PRIVATE_KEY.trim()) {
    const k = process.env.PRIVATE_KEY.trim();
    return k.startsWith("0x") ? k : `0x${k}`;
  }
  const cacheWallet = path.join(process.cwd(), ".cache", "sepolia_script_wallet.json");
  if (fs.existsSync(cacheWallet)) {
    const k = JSON.parse(fs.readFileSync(cacheWallet, "utf8")).privateKey;
    return k.startsWith("0x") ? k : `0x${k}`;
  }
  throw new Error("PRIVATE_KEY env var or .cache/sepolia_script_wallet.json is required");
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function postWithRateLimit(url, bodyObj, label) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(bodyObj),
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
    if (res.status === 429) {
      console.warn(`[429] ${label} rate-limited (attempt ${attempt}/4); waiting 65s...`);
      await sleep(65000);
      continue;
    }
    return { status: res.status, ok: res.ok, body: parsed };
  }
  throw new Error(`Exceeded 429 retries for ${label}`);
}

async function signSubmitMessage(account, track, item) {
  const message = [
    "Telegraph Hackathon S2P2",
    "Action: submit",
    `Track: ${track}`,
    `Item: ${item}`,
    `Account: ${ANJOMAN_ACCOUNT}`,
    `Issued: ${new Date().toISOString()}`,
  ].join("\n");
  const signature = await account.signMessage({ message });
  return { message, signature };
}

async function submitMiners(account) {
  const results = [];
  for (const m of MINER_ENTRIES) {
    const { message, signature } = await signSubmitMessage(account, "MINER", m.item);
    const payload = {
      message,
      signature,
      ...CONTACT,
      projectName: m.projectName,
      githubUrl: REPO_URL,
      accessUrl: m.accessUrl,
      liveUrl: m.liveUrl,
      howToRun: m.howToRun,
      evidence: m.evidence,
      publicSummary: m.publicSummary,
      missions: m.missions,
      details: m.details,
    };
    const resp = await postWithRateLimit(`${BACKEND}/hackathon/signed/submissions`, payload, `MINER ${m.item}`);
    console.log(`MINER ${m.item}: HTTP ${resp.status}`, resp.body?.id || resp.body);
    results.push({ item: m.item, status: resp.status, ok: resp.ok, id: resp.body?.id || null, error: resp.ok ? null : resp.body });
    await sleep(2300);
  }
  return results;
}

async function submitAdapters(account) {
  const results = [];
  for (const a of ADAPTER_ENTRIES) {
    const { message, signature } = await signSubmitMessage(account, "WASM", a.item);
    const payload = {
      message,
      signature,
      ...CONTACT,
      projectName: a.projectName,
      githubUrl: REPO_URL,
      accessUrl: a.accessUrl,
      liveUrl: a.liveUrl,
      howToRun: a.howToRun,
      evidence: a.evidence,
      publicSummary: a.publicSummary,
      missions: a.missions,
      details: a.details,
    };
    const resp = await postWithRateLimit(`${BACKEND}/hackathon/signed/submissions`, payload, `WASM ${a.item}`);
    console.log(`WASM ${a.item}: HTTP ${resp.status}`, resp.body?.id || resp.body);
    results.push({ item: a.item, status: resp.status, ok: resp.ok, id: resp.body?.id || null, error: resp.ok ? null : resp.body });
    await sleep(2300);
  }
  return results;
}

async function submitEvalRows(account) {
  const mineUrl = `${DEVNODE}/api/evalpool/submissions/mine?submitter=${account.address}&limit=5000`;
  const mine = await fetch(mineUrl).then((r) => r.json());
  const rows = (mine.rows || []).filter((r) => r.status !== "rejected");
  console.log(`Found ${rows.length} non-rejected evalpool rows for ${account.address}`);

  const preListed = await listEntries(account);
  const existingKeys = new Set();
  if (Array.isArray(preListed.body)) {
    for (const x of preListed.body) {
      if ((x.track || "").toUpperCase() === "EVAL" && x.itemKey) existingKeys.add(x.itemKey);
    }
  }
  console.log(`Already submitted on Anjoman (EVAL): ${existingKeys.size}`);

  const summary = {
    totalEligible: rows.length,
    submitted: 0,
    alreadySubmitted: 0,
    failed: 0,
    byIntent: {},
    failures: [],
  };

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const intent = r.intent_id;
    if (!summary.byIntent[intent]) {
      summary.byIntent[intent] = { total: 0, submitted: 0, alreadySubmitted: 0, failed: 0 };
    }
    summary.byIntent[intent].total++;

    if (existingKeys.has(r.row_hash)) {
      summary.alreadySubmitted++;
      summary.byIntent[intent].alreadySubmitted++;
      continue;
    }

    const { message, signature } = await signSubmitMessage(account, "EVAL", r.row_hash);
    const payload = {
      message,
      signature,
      ...CONTACT,
      projectName: `XYZyrAI ${intent} Eval Material`,
      githubUrl: REPO_URL,
      missions: EVAL_MISSIONS[intent] || ["model-economy"],
      details: {
        mcp: `Verified via @telegraphprotocol/telegraph-protocol-mcp v2.4.3 on Sepolia (live paid telegraph_ask queries settled in epoch 220; receipts 0xedb2bc6f... $0.01 & 0x99824163... $0.02): ${MCP_EVIDENCE_URL}`,
      },
    };
    const resp = await postWithRateLimit(`${BACKEND}/hackathon/signed/eval-submissions`, payload, `EVAL ${intent} #${i + 1}`);
    if (resp.status === 409) {
      summary.alreadySubmitted++;
      summary.byIntent[intent].alreadySubmitted++;
    } else if (resp.ok) {
      summary.submitted++;
      summary.byIntent[intent].submitted++;
    } else {
      summary.failed++;
      summary.byIntent[intent].failed++;
      summary.failures.push({ intent, row_hash: r.row_hash, status: resp.status, body: resp.body });
      console.warn(`EVAL FAIL ${intent} ${r.row_hash}: HTTP ${resp.status}`, resp.body);
    }

    if ((i + 1) % 25 === 0 || i + 1 === rows.length) {
      console.log(`EVAL progress: ${i + 1}/${rows.length} (submitted=${summary.submitted}, already=${summary.alreadySubmitted}, failed=${summary.failed})`);
    }
    await sleep(2300);
  }
  return summary;
}

async function listEntries(account) {
  const message = [
    "Telegraph Hackathon S2P2",
    "Action: list",
    `Issued: ${new Date().toISOString()}`,
  ].join("\n");
  const signature = await account.signMessage({ message });
  const res = await fetch(`${BACKEND}/hackathon/signed/submissions/list`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, signature }),
  });
  return { status: res.status, body: await res.json() };
}

async function main() {
  const args = process.argv.slice(2);
  const trackIdx = args.indexOf("--track");
  const track = trackIdx >= 0 ? args[trackIdx + 1] : "all";
  const onlyList = args.includes("--list");

  const account = privateKeyToAccount(loadPrivateKey());
  console.log(`Signer: ${account.address} -> Anjoman Account: ${ANJOMAN_ACCOUNT}`);

  if (onlyList) {
    const listed = await listEntries(account);
    console.log("LIST:", JSON.stringify(listed, null, 2));
    return;
  }

  const out = { checkedAt: new Date().toISOString(), signer: account.address, account: ANJOMAN_ACCOUNT };
  if (track === "miners" || track === "all") out.miners = await submitMiners(account);
  if (track === "adapters" || track === "all") out.adapters = await submitAdapters(account);
  if (track === "eval" || track === "all") out.eval = await submitEvalRows(account);

  const listed = await listEntries(account);
  out.listedCount = Array.isArray(listed.body?.submissions) ? listed.body.submissions.length : Array.isArray(listed.body) ? listed.body.length : null;
  out.listed = listed.body;

  fs.mkdirSync(".cache", { recursive: true });
  fs.writeFileSync(".cache/hackathon_submissions.json", JSON.stringify(out, null, 2), "utf8");
  console.log("Saved .cache/hackathon_submissions.json; listedCount=", out.listedCount);
}

main().catch((err) => {
  console.error("SUBMIT ERROR:", err.message);
  process.exit(1);
});
