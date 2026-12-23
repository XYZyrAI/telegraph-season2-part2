#!/usr/bin/env node
/**
 * Sequential Sepolia registerWasm() runner for the 3 approved lora-v3b adapters.
 *
 * Reads PRIVATE_KEY from env or .cache/sepolia_script_wallet.json at runtime (never logs key).
 * Verifies live Cloudflare static-host HTTP 200 + exact Keccak-256 before sending any tx.
 * Keeps transactions strictly sequential (one nonce at a time, waits for receipt).
 *
 * Usage:
 *   node scripts/register_wasm_v3.mjs --dry-run
 *   node scripts/register_wasm_v3.mjs
 *   node scripts/register_wasm_v3.mjs --intents MINING_HASHPRICE_VERIFY,VULNERABILITY_TRIAGE
 */

import fs from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, http, parseAbi, keccak256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const RPC_URL = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const DIAMOND = "0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b";
const TEST_USDC = "0xcc194e1a843B658526D0D5C431f670028582Ae17";
const DEFAULT_FEE_ADDRESS = "0x7dA66ca0D44B08f11C03dA324915A3a4316c949b";
const WASM_REGISTERED_TOPIC = "0xb529fba68e46ac26f9318cb2336fd18fffe607626bd946ebe098d08ae05e6a18";

const ADAPTERS_V3 = [
  {
    intent: "MINING_HASHPRICE_VERIFY",
    service: "adapter-cpv",
    wasmUrl: "https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/MINING_HASHPRICE_VERIFY_v3.safetensors",
    wasmHash: "0x650cdd648011a0a56baec2fc54ece225bd2addf7ea0de77713916b9f691e0763",
    wasmRunnableUrl: "https://adapter-cpv-production.up.railway.app/runnable",
    expectedBytes: 1590000,
  },
  {
    intent: "VULNERABILITY_TRIAGE",
    service: "adapter-onchain-tx",
    wasmUrl: "https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/VULNERABILITY_TRIAGE_v3.safetensors",
    wasmHash: "0xfab169335c89dc979f780a55bdda35cab6256fde42e8dc8ffab6fa6d01a3ae8e",
    wasmRunnableUrl: "https://adapter-onchain-tx-production.up.railway.app/runnable",
    expectedBytes: 1590000,
  },
  {
    intent: "RETURN_POLICY_VERIFY",
    service: "adapter-event-res",
    wasmUrl: "https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/RETURN_POLICY_VERIFY_v3.safetensors",
    wasmHash: "0x10a2b7c1a6582d507f15025e08380894dbe4c1b501b000b2db85d01f384acccd",
    wasmRunnableUrl: "https://adapter-event-res-production.up.railway.app/runnable",
    expectedBytes: 1590000,
  },
];

const usdcAbi = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);

const diamondAbi = parseAbi([
  "function registerWasm(bytes32 wasmHash, string wasmUrl, string intent, address feeAddress, string wasmRunnableUrl) returns (uint256)",
]);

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

function parseArgs(argv) {
  const args = { dryRun: false, intents: null };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--dry-run") args.dryRun = true;
    else if (argv[i] === "--intents" && argv[i + 1]) {
      args.intents = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    }
  }
  return args;
}

function extractRegistrationId(receipt) {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== DIAMOND.toLowerCase()) continue;
    if (log.topics[0]?.toLowerCase() === WASM_REGISTERED_TOPIC && log.topics.length >= 2) {
      return BigInt(log.topics[1]).toString();
    }
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv);
  const feeAddress = process.env.FEE_ADDRESS || DEFAULT_FEE_ADDRESS;
  const selected = args.intents
    ? ADAPTERS_V3.filter((a) => args.intents.includes(a.intent))
    : ADAPTERS_V3;
  if (!selected.length) throw new Error("No adapters matched --intents filter");

  for (const a of selected) {
    const res = await fetch(a.wasmUrl);
    if (!res.ok) throw new Error(`Failed fetching ${a.wasmUrl}: HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const liveHash = keccak256(bytes);
    if (bytes.length !== a.expectedBytes || liveHash.toLowerCase() !== a.wasmHash.toLowerCase()) {
      throw new Error(
        `Package mismatch for ${a.intent}: bytes=${bytes.length} (exp ${a.expectedBytes}) keccak=${liveHash} (exp ${a.wasmHash})`
      );
    }
  }

  if (args.dryRun) {
    console.log(
      "DRY-RUN registerWasm v3b plan (all live CF packages verified):",
      JSON.stringify({ diamond: DIAMOND, feeAddress, adapters: selected }, null, 2)
    );
    return;
  }

  const account = privateKeyToAccount(loadPrivateKey());
  const publicClient = createPublicClient({ chain: sepolia, transport: http(RPC_URL) });
  const walletClient = createWalletClient({ account, chain: sepolia, transport: http(RPC_URL) });

  const bal = await publicClient.readContract({ address: TEST_USDC, abi: usdcAbi, functionName: "balanceOf", args: [account.address] });
  const allow = await publicClient.readContract({ address: TEST_USDC, abi: usdcAbi, functionName: "allowance", args: [account.address, DIAMOND] });
  const needed = BigInt(selected.length) * 100_000n; // 0.10 USDC per adapter
  console.log(`Signer=${account.address} feeAddress=${feeAddress} usdc=${bal} allow=${allow} needed=${needed}`);
  if (bal < needed) throw new Error(`Insufficient test USDC: ${bal} < ${needed}`);
  if (allow < needed) {
    const nonce = await publicClient.getTransactionCount({ address: account.address, blockTag: "pending" });
    const appHash = await walletClient.writeContract({
      address: TEST_USDC,
      abi: usdcAbi,
      functionName: "approve",
      args: [DIAMOND, needed],
      nonce,
    });
    await publicClient.waitForTransactionReceipt({ hash: appHash });
    console.log(`Approved Diamond for ${needed}: nonce=${nonce} tx=${appHash}`);
  }

  const results = [];
  for (const a of selected) {
    const nonce = await publicClient.getTransactionCount({ address: account.address, blockTag: "pending" });
    const { result: simId, request } = await publicClient.simulateContract({
      account,
      address: DIAMOND,
      abi: diamondAbi,
      functionName: "registerWasm",
      args: [a.wasmHash, a.wasmUrl, a.intent, feeAddress, a.wasmRunnableUrl],
    });
    const txHash = await walletClient.writeContract({ ...request, nonce });
    console.log(`Sent registerWasm(${a.intent}) nonce=${nonce} tx=${txHash}`);
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    if (receipt.status !== "success") throw new Error(`registerWasm(${a.intent}) reverted: tx=${txHash}`);
    const registrationId = extractRegistrationId(receipt) || simId?.toString();
    const row = {
      intent: a.intent,
      service: a.service,
      registrationId,
      txHash,
      nonce,
      blockNumber: receipt.blockNumber.toString(),
      gasUsed: receipt.gasUsed.toString(),
      wasmHash: a.wasmHash,
      wasmUrl: a.wasmUrl,
      wasmRunnableUrl: a.wasmRunnableUrl,
    };
    results.push(row);
    console.log("Confirmed:", JSON.stringify(row));
  }

  fs.mkdirSync(".cache", { recursive: true });
  fs.writeFileSync(".cache/wasm_v3_registrations.json", JSON.stringify({ registeredAt: new Date().toISOString(), results }, null, 2));
  console.log("\nWASM V3B REGISTRATION SUMMARY:", JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error("ERROR:", err.shortMessage || err.message);
  process.exit(1);
});
