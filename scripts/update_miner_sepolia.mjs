#!/usr/bin/env node
/**
 * Sequential Sepolia updateMiner() runner for XYZyrAI Telegraph Season II Part 2.
 *
 * Reads PRIVATE_KEY from env or .cache/sepolia_script_wallet.json at runtime (never logs key).
 * Always verifies local YAML SHA-256 and live raw GitHub SHA-256 before sending any tx.
 * Keeps transactions strictly sequential (one nonce at a time, waits for receipt).
 *
 * Usage:
 *   node scripts/update_miner_sepolia.mjs --ids 6483,6484,6485 --dry-run
 *   node scripts/update_miner_sepolia.mjs --ids 6483,6484,6485
 *   node scripts/update_miner_sepolia.mjs --ids 6483,6484,6485 --skip-remote-check
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, http, parseAbi, decodeEventLog } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const RPC_URL = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const DIAMOND = "0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b";
const DEFAULT_FEE_ADDRESS = "0x7dA66ca0D44B08f11C03dA324915A3a4316c949b";
const REPO_RAW_BASE = "https://raw.githubusercontent.com/XYZyrAI/telegraph-season2-part2/main";

const MINERS_BY_ID = {
  6483: {
    id: 6483n,
    slug: "xyzyr-btc-hashprice",
    yamlRelPath: "miners/btc-hashprice/miner.yaml",
    minPriceUsdc: 10000n,
    supportedIntents: ["MINING_HASHPRICE_VERIFY_GENERAL"],
  },
  6484: {
    id: 6484n,
    slug: "xyzyr-grid-power",
    yamlRelPath: "miners/grid-power/miner.yaml",
    minPriceUsdc: 10000n,
    supportedIntents: ["GRID_POWER_PRICE_GENERAL"],
  },
  6485: {
    id: 6485n,
    slug: "xyzyr-route-eta",
    yamlRelPath: "miners/route-eta/miner.yaml",
    minPriceUsdc: 10000n,
    supportedIntents: ["ROUTE_ETA_GENERAL"],
  },
  6486: {
    id: 6486n,
    slug: "xyzyr-macro-econ",
    yamlRelPath: "miners/macro-econ/miner.yaml",
    minPriceUsdc: 10000n,
    supportedIntents: ["MACRO_ECONOMIC_INDICATOR_GENERAL"],
  },
  6487: {
    id: 6487n,
    slug: "xyzyr-eth-validator",
    yamlRelPath: "miners/eth-validator/miner.yaml",
    minPriceUsdc: 10000n,
    supportedIntents: ["VALIDATOR_PERFORMANCE_VERIFY_GENERAL"],
  },
  6488: {
    id: 6488n,
    slug: "xyzyr-usgs-sensor",
    yamlRelPath: "miners/usgs-sensor/miner.yaml",
    minPriceUsdc: 10000n,
    supportedIntents: ["SENSOR_TELEMETRY_VERIFY_GENERAL"],
  },
};

const diamondAbi = parseAbi([
  "function updateMiner(uint256 oldRegistrationId, string yamlUrl, bytes32 yamlHash, address feeAddress, uint256 minPriceUsdc, string[] supportedIntents) returns (uint256)",
  "function minerBondOf(address miner) view returns (uint256 intents, uint256 coveredUsd, uint256 heldUsdc)",
  "event MinerUpdated(uint256 indexed oldRegistrationId, uint256 indexed newRegistrationId, address indexed miner)",
]);

function sha256Hex(buf) {
  return "0x" + crypto.createHash("sha256").update(buf).digest("hex");
}

function loadPrivateKey() {
  if (process.env.PRIVATE_KEY) {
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

function parseArgs(argv) {
  const args = { ids: [], dryRun: false, skipRemoteCheck: false, cacheBust: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--dry-run") args.dryRun = true;
    else if (argv[i] === "--skip-remote-check") args.skipRemoteCheck = true;
    else if (argv[i] === "--cache-bust") args.cacheBust = true;
    else if (argv[i] === "--ids" && argv[i + 1]) {
      args.ids = argv[++i].split(",").map((s) => Number(s.trim())).filter(Boolean);
    }
  }
  if (!args.ids.length) {
    throw new Error("Specify --ids <comma-separated-ids>, e.g. --ids 6483,6484,6485");
  }
  for (const id of args.ids) {
    if (!MINERS_BY_ID[id]) throw new Error(`Unknown miner registrationId: ${id}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  const feeAddress = process.env.FEE_ADDRESS || DEFAULT_FEE_ADDRESS;
  const plan = [];

  for (const id of args.ids) {
    const m = MINERS_BY_ID[id];
    const absPath = path.join(process.cwd(), m.yamlRelPath);
    const localBytes = fs.readFileSync(absPath);
    const localHash = sha256Hex(localBytes);
    const yamlUrl = `${REPO_RAW_BASE}/${m.yamlRelPath}`;

    let remoteHash = null;
    if (!args.skipRemoteCheck) {
      const fetchUrl = args.cacheBust ? `${yamlUrl}?t=${Date.now()}` : yamlUrl;
      const res = await fetch(fetchUrl);
      if (!res.ok) throw new Error(`Failed to fetch ${yamlUrl}: HTTP ${res.status}`);
      const remoteBuf = Buffer.from(await res.arrayBuffer());
      remoteHash = sha256Hex(remoteBuf);
      if (remoteHash !== localHash) {
        throw new Error(
          `SHA-256 mismatch for #${id} ${m.slug}: local=${localHash} remote=${remoteHash}. Push to main (and wait for raw CDN) first.`
        );
      }
    }

    plan.push({
      id: m.id,
      slug: m.slug,
      yamlUrl,
      yamlHash: localHash,
      remoteHash,
      feeAddress,
      minPriceUsdc: m.minPriceUsdc,
      supportedIntents: m.supportedIntents,
    });
  }

  if (args.dryRun) {
    console.log(
      "DRY-RUN updateMiner plan:",
      JSON.stringify(
        plan.map((p) => ({ ...p, id: p.id.toString(), minPriceUsdc: p.minPriceUsdc.toString() })),
        null,
        2
      )
    );
    return;
  }

  const account = privateKeyToAccount(loadPrivateKey());
  const publicClient = createPublicClient({ chain: sepolia, transport: http(RPC_URL) });
  const walletClient = createWalletClient({ account, chain: sepolia, transport: http(RPC_URL) });

  const bond = await publicClient.readContract({
    address: DIAMOND,
    abi: diamondAbi,
    functionName: "minerBondOf",
    args: [account.address],
  });
  console.log(`Signer=${account.address} bond intents=${bond[0]} coveredUsd=${bond[1]} heldUsdc=${bond[2]}`);

  const results = [];
  for (const p of plan) {
    const nonce = await publicClient.getTransactionCount({ address: account.address, blockTag: "pending" });
    const { request } = await publicClient.simulateContract({
      account,
      address: DIAMOND,
      abi: diamondAbi,
      functionName: "updateMiner",
      args: [p.id, p.yamlUrl, p.yamlHash, p.feeAddress, p.minPriceUsdc, p.supportedIntents],
    });
    const txHash = await walletClient.writeContract({ ...request, nonce });
    console.log(`Sent updateMiner(#${p.id} ${p.slug}) nonce=${nonce} tx=${txHash}`);
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    let updatedEvent = false;
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== DIAMOND.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({ abi: diamondAbi, data: log.data, topics: log.topics });
        if (decoded?.eventName === "MinerUpdated") updatedEvent = true;
      } catch {}
    }
    if (receipt.status !== "success") {
      throw new Error(`updateMiner(#${p.id}) reverted: tx=${txHash}`);
    }
    const row = {
      id: p.id.toString(),
      slug: p.slug,
      txHash,
      nonce,
      blockNumber: receipt.blockNumber.toString(),
      gasUsed: receipt.gasUsed.toString(),
      yamlHash: p.yamlHash,
      minerUpdatedEvent: updatedEvent,
    };
    results.push(row);
    console.log("Confirmed:", JSON.stringify(row));
  }

  console.log("\nUPDATE SUMMARY:", JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error("ERROR:", err.shortMessage || err.message);
  process.exit(1);
});
