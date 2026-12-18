#!/usr/bin/env node
/**
 * One-command Sepolia Registrar for XYZyrAI Telegraph Season II Part 2 Miners & Adapters
 *
 * Registers all 6 deployed Cloudflare Worker miners (`registerMiner`) and
 * both deployed Railway `adapterexec` Evaluator Adapters (`registerWasm`) on
 * the Telegraph Sepolia Diamond.
 *
 * Never stores or commits private keys. Reads PRIVATE_KEY from env at runtime.
 * Usage:
 *   node scripts/register_all_sepolia.mjs --dry-run
 *   PRIVATE_KEY=0x... node scripts/register_all_sepolia.mjs --only miners
 *   PRIVATE_KEY=0x... node scripts/register_all_sepolia.mjs --only adapters
 *   PRIVATE_KEY=0x... node scripts/register_all_sepolia.mjs
 */

import { createPublicClient, createWalletClient, http, parseAbi, decodeEventLog } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const RPC_URL = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const DIAMOND = "0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b";
const TEST_USDC = "0xcc194e1a843B658526D0D5C431f670028582Ae17";
const DEFAULT_FEE_ADDRESS = "0x7dA66ca0D44B08f11C03dA324915A3a4316c949b";
const MIN_USDC_BOND = 5_000_000n; // 5.00 test USDC (6 decimals) covers all 6 miners + 2 adapters
const MINT_AMOUNT = 10_000_000n;  // 10.00 test USDC

const MINERS = [
  {
    slug: "xyzyr-btc-hashprice",
    yamlUrl: "https://raw.githubusercontent.com/XYZyrAI/telegraph-season2-part2/main/miners/btc-hashprice/miner.yaml",
    yamlHash: "0xb8895181fc9868d872af7849599b624382b3ece13983865f58268023b0817c95",
    minPriceUsdc: 10000n,
    supportedIntents: ["MINING_HASHPRICE_VERIFY_GENERAL"],
  },
  {
    slug: "xyzyr-grid-power",
    yamlUrl: "https://raw.githubusercontent.com/XYZyrAI/telegraph-season2-part2/main/miners/grid-power/miner.yaml",
    yamlHash: "0x80ebaa6e0de90308fc5d8bd16bc3ff03416af23a268076ab16a883408faabf67",
    minPriceUsdc: 10000n,
    supportedIntents: ["GRID_POWER_PRICE_GENERAL"],
  },
  {
    slug: "xyzyr-route-eta",
    yamlUrl: "https://raw.githubusercontent.com/XYZyrAI/telegraph-season2-part2/main/miners/route-eta/miner.yaml",
    yamlHash: "0xc17a3b9b330695a1fc34d4fa5d4d535cc2e77ef71e42a771ee172e23d45fe10e",
    minPriceUsdc: 10000n,
    supportedIntents: ["ROUTE_ETA_GENERAL"],
  },
  {
    slug: "xyzyr-macro-econ",
    yamlUrl: "https://raw.githubusercontent.com/XYZyrAI/telegraph-season2-part2/main/miners/macro-econ/miner.yaml",
    yamlHash: "0x6816b3ce97a5bb7bdac7ed0bd45a7c8adc59b8732ad1d5abd4cf0db5468420ad",
    minPriceUsdc: 10000n,
    supportedIntents: ["MACRO_ECONOMIC_INDICATOR_GENERAL"],
  },
  {
    slug: "xyzyr-eth-validator",
    yamlUrl: "https://raw.githubusercontent.com/XYZyrAI/telegraph-season2-part2/main/miners/eth-validator/miner.yaml",
    yamlHash: "0x49d7c5caa28bbde14c9ec715d1bc39c6e4a11c91c27f193ec53f852a7229903f",
    minPriceUsdc: 10000n,
    supportedIntents: ["VALIDATOR_PERFORMANCE_VERIFY_GENERAL"],
  },
  {
    slug: "xyzyr-usgs-sensor",
    yamlUrl: "https://raw.githubusercontent.com/XYZyrAI/telegraph-season2-part2/main/miners/usgs-sensor/miner.yaml",
    yamlHash: "0x6fcda0eccb6a0835875d31c91b70172edb0fc1eaefc661300a8b917c8863b618",
    minPriceUsdc: 10000n,
    supportedIntents: ["SENSOR_TELEMETRY_VERIFY_GENERAL"],
  },
];

const ADAPTERS = [
  {
    intent: "CODE_PATCH_VERIFY",
    wasmUrl: "https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/CODE_PATCH_VERIFY.safetensors",
    wasmHash: "0x1c6e437b4f67d191f9faa6a6b720d918b29a1c4bca37f8088dd5009fec4fda0e",
    wasmRunnableUrl: "https://adapter-cpv-production.up.railway.app/runnable",
  },
  {
    intent: "MACRO_ECONOMIC_INDICATOR",
    wasmUrl: "https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/MACRO_ECONOMIC_INDICATOR.safetensors",
    wasmHash: "0x63f8821228e1ad31c235fa7247d2ce34211f4951fa3cf5c8286a48ec952725fa",
    wasmRunnableUrl: "https://adapter-macro-production.up.railway.app/runnable",
  },
];

const usdcAbi = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);

const diamondAbi = parseAbi([
  "function registerMiner(string yamlUrl, bytes32 yamlHash, address feeAddress, uint256 minPriceUsdc, string[] supportedIntents) returns (uint256)",
  "function registerWasm(bytes32 wasmHash, string wasmUrl, string intent, address feeAddress, string wasmRunnableUrl) returns (uint256)",
  "event MinerRegistered(uint256 indexed registrationId, address indexed owner, string yamlUrl)",
  "event WasmRegistered(uint256 indexed registrationId, address indexed author, string intent, bytes32 wasmHash)",
]);

function parseArgs(argv) {
  const args = { only: "all", dryRun: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--dry-run") args.dryRun = true;
    else if (argv[i] === "--only" && argv[i + 1]) {
      args.only = argv[i + 1];
      i++;
    }
  }
  if (!["all", "miners", "adapters"].includes(args.only)) {
    throw new Error(`Invalid --only value '${args.only}'; use miners, adapters, or all`);
  }
  return args;
}

function extractRegistrationId(receipt) {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== DIAMOND.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: diamondAbi, data: log.data, topics: log.topics });
      if (decoded?.args?.registrationId !== undefined) {
        return decoded.args.registrationId.toString();
      }
    } catch {
      // Fallback: first indexed uint256 topic on matching Diamond event
      if (log.topics.length >= 2) {
        try {
          return BigInt(log.topics[1]).toString();
        } catch {}
      }
    }
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv);
  const feeAddress = process.env.FEE_ADDRESS || DEFAULT_FEE_ADDRESS;
  const doMiners = args.only === "all" || args.only === "miners";
  const doAdapters = args.only === "all" || args.only === "adapters";

  if (args.dryRun) {
    console.log("DRY-RUN Sepolia registration plan:", JSON.stringify({
      chainId: sepolia.id,
      rpcUrl: RPC_URL,
      diamond: DIAMOND,
      testUsdc: TEST_USDC,
      feeAddress,
      only: args.only,
      miners: doMiners ? MINERS.map((m) => ({ ...m, minPriceUsdc: m.minPriceUsdc.toString() })) : [],
      adapters: doAdapters ? ADAPTERS : [],
    }, null, 2));
    return;
  }

  const pk = process.env.PRIVATE_KEY;
  if (!pk) {
    throw new Error("PRIVATE_KEY environment variable is required (or pass --dry-run to inspect)");
  }
  const account = privateKeyToAccount(pk.startsWith("0x") ? pk : `0x${pk}`);
  const publicClient = createPublicClient({ chain: sepolia, transport: http(RPC_URL) });
  const walletClient = createWalletClient({ account, chain: sepolia, transport: http(RPC_URL) });

  console.log(`Registering on Sepolia as ${account.address} (feeAddress=${feeAddress})`);

  const bal = await publicClient.readContract({ address: TEST_USDC, abi: usdcAbi, functionName: "balanceOf", args: [account.address] });
  if (bal < MIN_USDC_BOND) {
    console.log(`Test USDC balance ${bal} < ${MIN_USDC_BOND}; minting ${MINT_AMOUNT}...`);
    const mintHash = await walletClient.writeContract({ address: TEST_USDC, abi: usdcAbi, functionName: "mint", args: [account.address, MINT_AMOUNT] });
    await publicClient.waitForTransactionReceipt({ hash: mintHash });
    console.log(`Minted test USDC: ${mintHash}`);
  }

  const allow = await publicClient.readContract({ address: TEST_USDC, abi: usdcAbi, functionName: "allowance", args: [account.address, DIAMOND] });
  if (allow < MIN_USDC_BOND) {
    console.log(`Approving Diamond ${DIAMOND} for ${MIN_USDC_BOND} test USDC...`);
    const appHash = await walletClient.writeContract({ address: TEST_USDC, abi: usdcAbi, functionName: "approve", args: [DIAMOND, MIN_USDC_BOND] });
    await publicClient.waitForTransactionReceipt({ hash: appHash });
    console.log(`Approved Diamond: ${appHash}`);
  }

  const registered = { miners: [], adapters: [] };

  if (doMiners) {
    for (const m of MINERS) {
      const { result: simId, request } = await publicClient.simulateContract({
        account,
        address: DIAMOND,
        abi: diamondAbi,
        functionName: "registerMiner",
        args: [m.yamlUrl, m.yamlHash, feeAddress, m.minPriceUsdc, m.supportedIntents],
      });
      const txHash = await walletClient.writeContract(request);
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      const regId = extractRegistrationId(receipt) || simId?.toString();
      const row = { slug: m.slug, intent: m.supportedIntents[0], registrationId: regId, txHash };
      registered.miners.push(row);
      console.log("Miner registered:", JSON.stringify(row));
    }
  }

  if (doAdapters) {
    for (const a of ADAPTERS) {
      const { result: simId, request } = await publicClient.simulateContract({
        account,
        address: DIAMOND,
        abi: diamondAbi,
        functionName: "registerWasm",
        args: [a.wasmHash, a.wasmUrl, a.intent, feeAddress, a.wasmRunnableUrl],
      });
      const txHash = await walletClient.writeContract(request);
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      const regId = extractRegistrationId(receipt) || simId?.toString();
      const row = { intent: a.intent, registrationId: regId, txHash, wasmRunnableUrl: a.wasmRunnableUrl };
      registered.adapters.push(row);
      console.log("Adapter registered:", JSON.stringify(row));
    }
  }

  console.log("\nREGISTRATION SUMMARY:", JSON.stringify(registered, null, 2));
}

main().catch((err) => {
  console.error("ERROR:", err.shortMessage || err.message);
  process.exit(1);
});
