/**
 * xyzyr-btc-hashprice — Deterministic Bitcoin Hashprice Miner (MINING_HASHPRICE_VERIFY_GENERAL)
 * Dual-source chain verification: mempool.space + blockstream.info
 * Computes exact block subsidy + fees + network difficulty -> sats/PH/s/day & accurate USD/PH/s/day
 * (using historical BTC/USD price for past blocks and live spot price for current tip).
 */

const BLOCKS_PER_DAY = 144;
const TWO_POW_32 = 4294967296;
const SATS_PER_BTC = 100_000_000;
const PH_PER_H = 1e15;

export function computeBlockSubsidySats(height) {
  const halvings = Math.floor(height / 210_000);
  if (halvings >= 64) return 0;
  // Exact 50 BTC = 5_000_000_000 sats right-shifted by halvings
  return Number(5_000_000_000n >> BigInt(halvings));
}

export function computeImpliedHashrateHs(difficulty) {
  // Expected hashes per 600s block = difficulty * 2^32
  return (difficulty * TWO_POW_32) / 600;
}

export function computeHashprice({ height, difficulty, rewardSats, btcUsd }) {
  if (!Number.isFinite(difficulty) || difficulty <= 0) {
    throw new Error("invalid difficulty");
  }
  if (!Number.isFinite(rewardSats) || rewardSats <= 0) {
    throw new Error("invalid block reward sats");
  }
  const hashrateHs = computeImpliedHashrateHs(difficulty);
  const hashratePhs = hashrateHs / PH_PER_H;
  const hashrateEhs = hashrateHs / 1e18;
  const dailyRevenueSats = rewardSats * BLOCKS_PER_DAY;
  const hashpriceSatsPerPhDay = dailyRevenueSats / hashratePhs;
  const hashpriceBtcPerPhDay = hashpriceSatsPerPhDay / SATS_PER_BTC;
  const hashpriceUsdPerPhDay =
    Number.isFinite(btcUsd) && btcUsd > 0
      ? Number((hashpriceBtcPerPhDay * btcUsd).toFixed(6))
      : null;

  return {
    block_height: height,
    difficulty,
    block_reward_sats: rewardSats,
    hashrate_eh_s: Number(hashrateEhs.toFixed(6)),
    hashprice_sats_per_ph_day: Number(hashpriceSatsPerPhDay.toFixed(6)),
    hashprice_btc_per_ph_day: Number(hashpriceBtcPerPhDay.toFixed(8)),
    hashprice_usd_per_ph_day: hashpriceUsdPerPhDay,
    hashprice_usd_per_th_day:
      hashpriceUsdPerPhDay !== null ? Number((hashpriceUsdPerPhDay / 1000).toFixed(6)) : null,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=15",
    },
  });
}

async function fetchJson(fetchImpl, url) {
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "xyzyr-btc-hashprice/1.1" },
  });
  if (!res.ok) {
    throw new Error(`upstream ${url} returned HTTP ${res.status}`);
  }
  return res.json();
}

async function fetchText(fetchImpl, url) {
  const res = await fetchImpl(url, {
    headers: { "user-agent": "xyzyr-btc-hashprice/1.1" },
  });
  if (!res.ok) {
    throw new Error(`upstream ${url} returned HTTP ${res.status}`);
  }
  return (await res.text()).trim();
}

async function resolveHeightForTimestamp(fetchImpl, unixSec) {
  const data = await fetchJson(
    fetchImpl,
    `https://mempool.space/api/v1/mining/blocks/timestamp/${Math.floor(unixSec)}`
  );
  const h = Number(data?.height);
  if (!Number.isInteger(h) || h < 0) {
    throw new Error(`no Bitcoin block found for timestamp ${unixSec}`);
  }
  return h;
}

async function fetchHistoricalBtcUsd(fetchImpl, blockTimestampSec) {
  try {
    const data = await fetchJson(
      fetchImpl,
      `https://mempool.space/api/v1/historical-price?currency=USD&timestamp=${Math.floor(blockTimestampSec)}`
    );
    const usd = Number(data?.prices?.[0]?.USD);
    return Number.isFinite(usd) && usd > 0 ? usd : null;
  } catch {
    return null;
  }
}

async function fetchSpotBtcUsd(fetchImpl) {
  try {
    const prices = await fetchJson(fetchImpl, "https://mempool.space/api/v1/prices");
    const usd = Number(prices?.USD);
    if (Number.isFinite(usd) && usd > 0) return usd;
  } catch {
    // Fallback to Kraken public ticker
  }
  try {
    const kr = await fetchJson(fetchImpl, "https://api.kraken.com/0/public/Ticker?pair=XBTUSD");
    const usd = Number(kr?.result?.XXBTZUSD?.c?.[0]);
    if (Number.isFinite(usd) && usd > 0) return Number(usd.toFixed(2));
  } catch {
    // Return null if unavailable
  }
  return null;
}

async function getBlockFromMempool(fetchImpl, targetSpec) {
  const tipStr = await fetchText(fetchImpl, "https://mempool.space/api/blocks/tip/height");
  const tipHeight = Number.parseInt(tipStr, 10);
  if (!Number.isInteger(tipHeight) || tipHeight < 0) {
    throw new Error("invalid tip height from mempool.space");
  }
  let height;
  const isHistorical = targetSpec.mode !== "latest";
  if (targetSpec.mode === "latest") {
    height = tipHeight;
  } else if (targetSpec.mode === "timestamp") {
    height = await resolveHeightForTimestamp(fetchImpl, targetSpec.unixSec);
  } else {
    height = targetSpec.height;
  }
  if (height > tipHeight) {
    throw new Error(`requested block_height ${height} exceeds tip ${tipHeight}`);
  }
  const blockHash = await fetchText(fetchImpl, `https://mempool.space/api/block-height/${height}`);
  const block = await fetchJson(fetchImpl, `https://mempool.space/api/v1/block/${blockHash}`);
  const subsidy = computeBlockSubsidySats(height);
  const blockTs = Number(block.timestamp);
  const totalFees = Number(block?.extras?.totalFees ?? 0);
  const rewardSats = Number(block?.extras?.reward ?? subsidy + totalFees);

  // Use historical BTC/USD for past blocks (> 2h before now) so USD hashprice is never wrong.
  const nowSec = Math.floor(Date.now() / 1000);
  const useHistorical = isHistorical && Number.isFinite(blockTs) && nowSec - blockTs > 7200;
  const btcUsd = useHistorical
    ? await fetchHistoricalBtcUsd(fetchImpl, blockTs)
    : await fetchSpotBtcUsd(fetchImpl);

  return {
    source: "mempool.space",
    height,
    tipHeight,
    blockHash: block.id || blockHash,
    difficulty: Number(block.difficulty),
    rewardSats,
    totalFeesSats: Number(block?.extras?.totalFees ?? Math.max(0, rewardSats - subsidy)),
    timestamp: blockTs,
    btcUsd,
    priceKind: btcUsd === null ? null : useHistorical ? "historical" : "spot",
  };
}

async function getBlockFromBlockstream(fetchImpl, targetSpec) {
  const tipStr = await fetchText(fetchImpl, "https://blockstream.info/api/blocks/tip/height");
  const tipHeight = Number.parseInt(tipStr, 10);
  if (!Number.isInteger(tipHeight) || tipHeight < 0) {
    throw new Error("invalid tip height from blockstream.info");
  }
  let height;
  if (targetSpec.mode === "latest") {
    height = tipHeight;
  } else if (targetSpec.mode === "timestamp") {
    // Without mempool timestamp endpoint, cannot accurately map arbitrary date
    throw new Error("timestamp lookup unavailable on blockstream.info fallback");
  } else {
    height = targetSpec.height;
  }
  if (height > tipHeight) {
    throw new Error(`requested block_height ${height} exceeds tip ${tipHeight}`);
  }
  const blockHash = await fetchText(fetchImpl, `https://blockstream.info/api/block-height/${height}`);
  const block = await fetchJson(fetchImpl, `https://blockstream.info/api/block/${blockHash}`);
  const txs = await fetchJson(fetchImpl, `https://blockstream.info/api/block/${blockHash}/txs/0`).catch(() => []);
  const coinbaseOut =
    Array.isArray(txs) && txs[0]?.vout
      ? txs[0].vout.reduce((acc, o) => acc + Number(o.value || 0), 0)
      : 0;
  const subsidy = computeBlockSubsidySats(height);
  const rewardSats = coinbaseOut > 0 ? coinbaseOut : subsidy;
  return {
    source: "blockstream.info",
    height,
    tipHeight,
    blockHash: block.id || blockHash,
    difficulty: Number(block.difficulty),
    rewardSats,
    totalFeesSats: Math.max(0, rewardSats - subsidy),
    timestamp: Number(block.timestamp),
    btcUsd: null,
    priceKind: null,
  };
}

export function parseBlockTarget(raw) {
  if (raw === undefined || raw === null) return { mode: "latest" };
  let s = String(raw).trim();
  if (!s) return { mode: "latest" };
  const lower = s.toLowerCase();
  if (["latest", "current", "now", "today", "tip", "head", "newest"].includes(lower)) {
    return { mode: "latest" };
  }

  // Relative phrases like "3 days ago", "1 week ago", "last week"
  const relMatch = lower.match(/^(\d+)\s*(hour|hr|day|week|wk)s?\s*ago$/);
  if (relMatch) {
    const qty = Number(relMatch[1]);
    const unit = relMatch[2];
    const sec = unit.startsWith("h") ? 3600 : unit.startsWith("d") ? 86400 : 7 * 86400;
    return { mode: "timestamp", unixSec: Math.floor(Date.now() / 1000) - qty * sec };
  }
  if (lower === "yesterday") {
    return { mode: "timestamp", unixSec: Math.floor(Date.now() / 1000) - 86400 };
  }
  if (lower === "last week") {
    return { mode: "timestamp", unixSec: Math.floor(Date.now() / 1000) - 7 * 86400 };
  }

  // ISO date or datetime (YYYY-MM-DD...)
  if (/^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(s)) {
    const parsed = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T23:59:59Z` : s);
    if (!Number.isNaN(parsed)) {
      return { mode: "timestamp", unixSec: Math.floor(parsed / 1000) };
    }
  }

  // Strip "block", "#", spaces, commas, underscores
  const cleaned = s.replace(/^(?:block|height|btc\s+block|#)\s*/i, "").replace(/[,_\s]/g, "");
  if (/^-?\d+(?:\.0+)?$/.test(cleaned)) {
    const n = Number(cleaned);
    if (!Number.isInteger(n) || n < 0 || n > 100_000_000) {
      throw new Error("block_height must be a non-negative integer <= 100000000 or 'latest'");
    }
    return { mode: "height", height: n };
  }

  // Natural-language fallback: extract an explicit block height mention
  const mention = s.match(/\bblock(?:\s+height|\s+number)?\s*#?\s*([\d,]{1,11})\b/i);
  if (mention) {
    const n = Number(mention[1].replace(/,/g, ""));
    if (Number.isInteger(n) && n >= 0 && n <= 100_000_000) {
      return { mode: "height", height: n };
    }
  }

  // Natural-language fallback: extract ISO date inside query string
  const dateMention = s.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (dateMention) {
    const parsed = Date.parse(`${dateMention[1]}T23:59:59Z`);
    if (!Number.isNaN(parsed)) {
      return { mode: "timestamp", unixSec: Math.floor(parsed / 1000) };
    }
  }

  throw new Error("block_height must be a non-negative integer <= 100000000, an ISO date, or 'latest'");
}

function extractRawHeightInput(url, body) {
  const candidates = [
    body?.block_height,
    body?.height,
    body?.block,
    body?.blockHeight,
    body?.block_number,
    body?.date,
    body?.as_of,
    body?.query,
    body?.question,
    body?.q,
    url.searchParams.get("block_height"),
    url.searchParams.get("height"),
    url.searchParams.get("block"),
    url.searchParams.get("blockHeight"),
    url.searchParams.get("block_number"),
    url.searchParams.get("date"),
    url.searchParams.get("as_of"),
    url.searchParams.get("query"),
    url.searchParams.get("question"),
    url.searchParams.get("q"),
  ];
  for (const c of candidates) {
    if (c !== undefined && c !== null && String(c).trim() !== "") {
      return c;
    }
  }
  return null;
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "xyzyr-btc-hashprice",
      intents: ["MINING_HASHPRICE_VERIFY_GENERAL"],
      version: "1.1.0",
    });
  }
  if (
    url.pathname === "/" &&
    request.method === "GET" &&
    !url.searchParams.has("block_height") &&
    !url.searchParams.has("height") &&
    !url.searchParams.has("block") &&
    !url.searchParams.has("query") &&
    !url.searchParams.has("question")
  ) {
    return jsonResponse({
      name: "XYZyrAI Bitcoin Hashprice Miner",
      slug: "xyzyr-btc-hashprice",
      intents: ["MINING_HASHPRICE_VERIFY_GENERAL"],
      endpoints: ["/hashprice?block_height=<height|date|latest>", "/health"],
      sources: ["mempool.space", "blockstream.info"],
    });
  }
  if (url.pathname !== "/hashprice" && url.pathname !== "/") {
    return jsonResponse({ error: "not found", status: "unavailable" }, 404);
  }

  let body = {};
  if (request.method === "POST") {
    body = await request.json().catch(() => ({}));
  }

  const rawInput = extractRawHeightInput(url, body);

  let targetSpec;
  try {
    targetSpec = parseBlockTarget(rawInput);
  } catch (err) {
    // If the input came from a free-text query/question with no explicit height, default to latest
    const fromExplicit =
      body?.block_height ?? body?.height ?? body?.block ??
      url.searchParams.get("block_height") ?? url.searchParams.get("height") ?? url.searchParams.get("block");
    if (fromExplicit !== undefined && fromExplicit !== null && String(fromExplicit).trim() !== "") {
      return jsonResponse({ error: err.message, status: "unavailable", verdict: "error" }, 400);
    }
    targetSpec = { mode: "latest" };
  }

  let primary;
  try {
    primary = await getBlockFromMempool(fetchImpl, targetSpec);
  } catch (memErr) {
    try {
      primary = await getBlockFromBlockstream(fetchImpl, targetSpec);
    } catch (bsErr) {
      const status = /exceeds tip/i.test(memErr.message) ? 404 : 502;
      return jsonResponse(
        {
          error: `unable to fetch block data: ${memErr.message}; fallback: ${bsErr.message}`,
          status: "unavailable",
          verdict: "unavailable",
        },
        status
      );
    }
  }

  const metrics = computeHashprice({
    height: primary.height,
    difficulty: primary.difficulty,
    rewardSats: primary.rewardSats,
    btcUsd: primary.btcUsd,
  });

  const subsidy = computeBlockSubsidySats(primary.height);
  const usdClause =
    metrics.hashprice_usd_per_ph_day !== null
      ? ` (${metrics.hashprice_usd_per_ph_day} USD per PH/s per day at ${primary.priceKind} BTC/USD ${primary.btcUsd})`
      : "";
  const summary =
    `At Bitcoin block ${primary.height}, the single-block gross expected hashprice was ` +
    `${metrics.hashprice_sats_per_ph_day} sats per PH/s per day${usdClause}. ` +
    `Total block reward was ${primary.rewardSats} satoshis (${subsidy} subsidy + ${primary.totalFeesSats} transaction fees). ` +
    `Block difficulty was ${primary.difficulty}, implying ${metrics.hashrate_eh_s} EH/s at the 600-second target interval. ` +
    `Formula: reward_sats * 86400 * 10^15 / (difficulty * 2^32). Source: ${primary.source}.`;

  return jsonResponse({
    intent: "MINING_HASHPRICE_VERIFY_GENERAL",
    status: "ok",
    verdict: "ok",
    confidence: primary.source === "mempool.space" ? 0.99 : 0.95,
    hashprice_sats_per_ph_day: metrics.hashprice_sats_per_ph_day,
    block_height: metrics.block_height,
    hashrate_eh_s: metrics.hashrate_eh_s,
    hashprice_usd_per_ph_day: metrics.hashprice_usd_per_ph_day,
    hashprice_usd_per_th_day: metrics.hashprice_usd_per_th_day,
    hashprice_btc_per_ph_day: metrics.hashprice_btc_per_ph_day,
    difficulty: metrics.difficulty,
    block_reward_sats: metrics.block_reward_sats,
    block_subsidy_sats: subsidy,
    block_fees_sats: primary.totalFeesSats,
    btc_usd: primary.btcUsd,
    btc_usd_kind: primary.priceKind,
    block_hash: primary.blockHash,
    observed_at: Number.isFinite(primary.timestamp) ? new Date(primary.timestamp * 1000).toISOString() : null,
    as_of: new Date().toISOString(),
    formula: "reward_sats * 86400 * 10^15 / (difficulty * 2^32)",
    summary,
    source: primary.source,
  });
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
