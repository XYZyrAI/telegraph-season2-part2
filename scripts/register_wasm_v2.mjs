#!/usr/bin/env node
/**
 * Sequential Sepolia registerWasm() runner for the 4 approved lora-v2 adapters.
 *
 * Reads PRIVATE_KEY from env or .cache/sepolia_script_wallet.json at runtime (never logs key).
 * Verifies live Cloudflare static-host HTTP 200 + exact Keccak-256 before sending any tx.
 * Keeps transactions strictly sequential (one nonce at a time, waits for receipt).
 *
 * Usage:
 *   node scripts/register_wasm_v2.mjs --dry-run
 *   node scripts/register_wasm_v2.mjs
 *   node scripts/register_wasm_v2.mjs --intents CONTRACT_OBLIGATION_AUDIT,CODE_PATCH_VERIFY
 */

import fs from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, http, parseAbi, decodeEventLog, keccak256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const RPC_URL = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const DIAMOND = "0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b";
const TEST_USDC = "0xcc194e1a843B658526D0D5C431f670028582Ae17";
const DEFAULT_FEE_ADDRESS = "0x7dA66ca0D44B08f11C03dA324915A3a4316c949b";

const ADAPTERS_V2 = [
  {
    intent: "CODE_PATCH_VERIFY",
    service: "adapter-cpv",
    wasmUrl: "https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/CODE_PATCH_VERIFY_v2.safetensors",
    wasmHash: "0x3f647bed519e8c75c2cf0a4d9e03d6bf47af49296365ca1eeca2fdf056aa6d5d",
    wasmRunnableUrl: "https://adapter-cpv-production.up.railway.app/runnable",
    expectedBytes: 3162928,
  },
  {
    intent: "CONTRACT_OBLIGATION_AUDIT",
    service: "adapter-macro",
    wasmUrl: "https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/CONTRACT_OBLIGATION_AUDIT_v2.safetensors",
    wasmHash: "0xfd27eebe3aab72db4f309d67ae4e4d5603fe73de2636f2a55f9567b38bf06674",
    wasmRunnableUrl: "https://adapter-macro-production.up.railway.app/runnable",
    expectedBytes: 3162936,
  },
  {
    intent: "ONCHAIN_TX_LOOKUP",
    service: "adapter-onchain-tx",
    wasmUrl: "https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/ONCHAIN_TX_LOOKUP_v2.safetensors",
    wasmHash: "0x2dc9293ad1c241359ecd5547ebb609915dcaef04aa5331a5a7692c62fd179227",
    wasmRunnableUrl: "https://adapter-onchain-tx-production.up.railway.app/runnable",
    expectedBytes: 3162928,
  },
  {
    intent: "EVENT_OUTCOME_RESOLUTION",
    service: "adapter-event-res",
    wasmUrl: "https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/EVENT_OUTCOME_RESOLUTION_v2.safetensors",
    wasmHash: "0x73cf7e50baff769ff003d2be879634548ff328d71b2fdbc31785570a79294d5a",
    wasmRunnableUrl: "https://adapter-event-res-production.up.railway.app/runnable",
    expectedBytes: 3162936,
  },
];

const usdcAbi = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);

const diamondAbi = parseAbi([
  "function registerWasm(bytes32 wasmHash, string wasmUrl, string intent, address feeAddress, string wasmRunnableUrl) returns (uint256)",
  "event WasmRegistered(uint256 indexed registrationId, address indexed author, string intent, bytes32 wasmHash)",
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

const WASM_REGISTERED_TOPIC = "0xb529fba68e46ac26f9318cb2336fd18fffe607626bd946ebe098d08ae05e6a18";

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
    ? ADAPTERS_V2.filter((a) => args.intents.includes(a.intent))
    : ADAPTERS_V2;
  if (!selected.length) throw new Error("No adapters matched --intents filter");

  // Always verify live hosted package bytes + Keccak-256 before registering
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
      "DRY-RUN registerWasm v2 plan (all live CF packages verified):",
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
  fs.writeFileSync(".cache/wasm_v2_registrations.json", JSON.stringify({ registeredAt: new Date().toISOString(), results }, null, 2));
  console.log("\nWASM V2 REGISTRATION SUMMARY:", JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error("ERROR:", err.shortMessage || err.message);
  process.exit(1);
});
