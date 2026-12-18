#!/usr/bin/env node
/**
 * Runs real Telegraph Protocol MCP queries via @telegraphprotocol/telegraph-protocol-mcp@latest
 * and writes sanitized reproducible evidence to docs/MCP_EVIDENCE.md (and raw JSON to .cache/mcp_evidence.json).
 *
 * Reads TELEGRAPH_API_KEY from env or .cache/anjoman_api_key.txt (never logs or writes the key).
 */

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const ROOT = process.cwd();
const CACHE_KEY_PATH = path.join(ROOT, ".cache", "anjoman_api_key.txt");
const CACHE_JSON_PATH = path.join(ROOT, ".cache", "mcp_evidence.json");
const DOC_MD_PATH = path.join(ROOT, "docs", "MCP_EVIDENCE.md");

function loadApiKey() {
  if (process.env.TELEGRAPH_API_KEY && process.env.TELEGRAPH_API_KEY.trim()) {
    return process.env.TELEGRAPH_API_KEY.trim();
  }
  if (fs.existsSync(CACHE_KEY_PATH)) {
    return fs.readFileSync(CACHE_KEY_PATH, "utf8").trim();
  }
  throw new Error("TELEGRAPH_API_KEY env var or .cache/anjoman_api_key.txt is required");
}

function sanitizeSecrets(str, key) {
  let out = String(str ?? "");
  if (key) out = out.split(key).join("[REDACTED_API_KEY]");
  out = out.replace(/anjoman_[A-Za-z0-9_-]+/g, "[REDACTED_API_KEY]");
  return out;
}

function parseToolText(res) {
  const txt = (res?.content || [])
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n");
  try {
    return JSON.parse(txt);
  } catch {
    return txt;
  }
}

async function main() {
  const apiKey = loadApiKey();
  const startedAt = new Date().toISOString();

  const child = spawn(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["-y", "@telegraphprotocol/telegraph-protocol-mcp@latest"],
    {
      env: {
        ...process.env,
        TELEGRAPH_API_KEY: apiKey,
        TELEGRAPH_MAX_BUDGET_USDC: process.env.TELEGRAPH_MAX_BUDGET_USDC || "100000",
      },
      stdio: ["pipe", "pipe", "pipe"],
      shell: process.platform === "win32",
    }
  );

  let buf = "";
  let stderrLog = "";
  const pending = new Map();
  let nextId = 1;

  child.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id && pending.has(msg.id)) {
          const { resolve, reject } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) reject(new Error(JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      } catch {
        // ignore non-JSON lines
      }
    }
  });
  child.stderr.on("data", (d) => {
    stderrLog += d.toString("utf8");
  });

  function rpc(method, params, timeoutMs = 90000) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`MCP timeout (${timeoutMs}ms) on ${method}`));
        }
      }, timeoutMs);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  try {
    const init = await rpc("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "xyzyrai-telegraph-mcp-client", version: "1.0.0" },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }) + "\n");

    const toolsList = await rpc("tools/list", {});
    const accountBeforeRaw = await rpc("tools/call", { name: "telegraph_account", arguments: {} });
    const intentLookupRaw = await rpc("tools/call", {
      name: "telegraph_intent",
      arguments: { intent: "MINING_HASHPRICE_VERIFY_GENERAL" },
    });

    const queries = [
      {
        label: "Query 1 — Mining & Power (BTC Hashprice)",
        mission: "mining-and-power",
        arguments: {
          question: "What is the current Bitcoin mining hashprice in USD and satoshis per PH/s per day?",
        },
      },
      {
        label: "Query 2 — Institutional Markets / Asset Management (US Unemployment 2023)",
        mission: "institutional-markets / asset-management",
        arguments: {
          question: "What was the United States unemployment rate in 2023 according to World Bank data?",
        },
      },
      {
        label: "Query 3 — Business & Commerce / Consumer Automation (Chicago Loop to O'Hare ETA)",
        mission: "business-commerce / consumer-automation",
        arguments: {
          question: "What is the estimated driving distance and duration from Chicago Loop to O'Hare International Airport?",
        },
      },
    ];

    const askResults = [];
    for (const q of queries) {
      const qStart = new Date().toISOString();
      console.log(`Running ${q.label}...`);
      let raw;
      let error = null;
      try {
        raw = await rpc("tools/call", { name: "telegraph_ask", arguments: q.arguments }, 120000);
      } catch (err) {
        error = err.message;
      }
      askResults.push({
        label: q.label,
        mission: q.mission,
        calledAt: qStart,
        completedAt: new Date().toISOString(),
        arguments: q.arguments,
        error,
        isError: Boolean(raw?.isError || error),
        parsed: raw ? parseToolText(raw) : null,
      });
    }

    const accountAfterRaw = await rpc("tools/call", { name: "telegraph_account", arguments: {} });
    const finishedAt = new Date().toISOString();

    const evidence = {
      startedAt,
      finishedAt,
      network: "Ethereum Sepolia (chain_id 11155111)",
      nodeUrl: "https://devnode.telegraphprotocol.com",
      backendUrl: "https://backend.telegraphprotocol.com",
      paymentMode: "Anjoman account escrow via TELEGRAPH_API_KEY (TELEGRAPH_MAX_BUDGET_USDC=100000)",
      clientInfo: { name: "xyzyrai-telegraph-mcp-client", version: "1.0.0" },
      serverInfo: init.serverInfo,
      protocolVersion: init.protocolVersion,
      availableTools: (toolsList.tools || []).map((t) => t.name),
      accountBefore: parseToolText(accountBeforeRaw),
      intentSample: parseToolText(intentLookupRaw),
      askResults,
      accountAfter: parseToolText(accountAfterRaw),
      stderrBanner: sanitizeSecrets(stderrLog.trim(), apiKey),
    };

    const sanitizedJson = sanitizeSecrets(JSON.stringify(evidence, null, 2), apiKey);
    fs.mkdirSync(path.dirname(CACHE_JSON_PATH), { recursive: true });
    fs.writeFileSync(CACHE_JSON_PATH, sanitizedJson, "utf8");

    const mdLines = [
      "# Telegraph Protocol MCP Usage Evidence (Season II Part 2)",
      "",
      "Reproducible live MCP execution log produced with `@telegraphprotocol/telegraph-protocol-mcp` against the live Telegraph Sepolia node.",
      "",
      "## Session Metadata",
      "",
      `- **MCP Package / Server:** \`${evidence.serverInfo?.name || "telegraph"}\` v\`${evidence.serverInfo?.version || "unknown"}\` (\`@telegraphprotocol/telegraph-protocol-mcp@latest\`)`,
      `- **MCP Client:** \`${evidence.clientInfo.name}\` v\`${evidence.clientInfo.version}\` (MCP protocol \`${evidence.protocolVersion}\` over stdio)`,
      `- **Network / Node:** ${evidence.network} — \`${evidence.nodeUrl}\``,
      `- **Payment Mode:** ${evidence.paymentMode} (Anjoman account \`0x7dA66ca0D44B08f11C03dA324915A3a4316c949b\`)`,
      `- **Session Window (UTC):** \`${evidence.startedAt}\` → \`${evidence.finishedAt}\``,
      `- **Tools Discovered:** \`${evidence.availableTools.join("`, `")}\``,
      "",
      "## 1. Account Balance Before Queries (`telegraph_account`)",
      "",
      "```json",
      sanitizeSecrets(JSON.stringify(evidence.accountBefore, null, 2), apiKey),
      "```",
      "",
      "## 2. Intent Discovery Sample (`telegraph_intent` — `MINING_HASHPRICE_VERIFY_GENERAL`)",
      "",
      "```json",
      sanitizeSecrets(JSON.stringify(evidence.intentSample, null, 2), apiKey),
      "```",
      "",
      "## 3. Live Mission Queries (`telegraph_ask`)",
      "",
    ];

    for (const r of evidence.askResults) {
      mdLines.push(`### ${r.label}`);
      mdLines.push("");
      mdLines.push(`- **Mission:** \`${r.mission}\``);
      mdLines.push(`- **Timestamp (UTC):** \`${r.calledAt}\` → \`${r.completedAt}\``);
      mdLines.push(`- **Status:** ${r.isError ? "ERROR" : "SUCCESS"}`);
      mdLines.push("- **Tool Arguments:**");
      mdLines.push("```json");
      mdLines.push(JSON.stringify(r.arguments, null, 2));
      mdLines.push("```");
      mdLines.push("- **Response:**");
      mdLines.push("```json");
      mdLines.push(sanitizeSecrets(JSON.stringify(r.error ? { error: r.error, raw: r.parsed } : r.parsed, null, 2), apiKey));
      mdLines.push("```");
      mdLines.push("");
    }

    mdLines.push("## 4. Account Accounting After Queries (`telegraph_account`)");
    mdLines.push("");
    mdLines.push("```json");
    mdLines.push(sanitizeSecrets(JSON.stringify(evidence.accountAfter, null, 2), apiKey));
    mdLines.push("```");
    mdLines.push("");

    const mdContent = sanitizeSecrets(mdLines.join("\n"), apiKey);
    fs.mkdirSync(path.dirname(DOC_MD_PATH), { recursive: true });
    fs.writeFileSync(DOC_MD_PATH, mdContent, "utf8");

    console.log("Wrote .cache/mcp_evidence.json and docs/MCP_EVIDENCE.md");
    console.log("Account after summary:", JSON.stringify({
      balance: evidence.accountAfter?.balance,
      totals: evidence.accountAfter?.totals,
      recent_asks: evidence.accountAfter?.recent_asks,
    }, null, 2));
  } finally {
    child.kill();
  }
}

main().catch((err) => {
  console.error("MCP EVIDENCE ERROR:", err.message);
  process.exit(1);
});
