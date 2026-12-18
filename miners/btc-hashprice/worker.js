/**
 * xyzyr-btc-hashprice — Deterministic Bitcoin Hashprice Miner (MINING_HASHPRICE_VERIFY_GENERAL)
 * Dual-source chain verification: mempool.space + blockstream.info
 * Computes exact block subsidy + fees + network difficulty -> sats/PH/s/day & USD/PH/s/day.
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
    headers: { accept: "application/json", "user-agent": "xyzyr-btc-hashprice/1.0" },
  });
  if (!res.ok) {
    throw new Error(`upstream ${url} returned HTTP ${res.status}`);
  }
  return res.json();
}

async function fetchText(fetchImpl, url) {
  const res = await fetchImpl(url, {
    headers: { "user-agent": "xyzyr-btc-hashprice/1.0" },
  });
  if (!res.ok) {
    throw new Error(`upstream ${url} returned HTTP ${res.status}`);
  }
  return (await res.text()).trim();
}

async function getBlockFromMempool(fetchImpl, targetHeight) {
  const tipStr = await fetchText(fetchImpl, "https://mempool.space/api/blocks/tip/height");
  const tipHeight = Number.parseInt(tipStr, 10);
  if (!Number.isInteger(tipHeight) || tipHeight < 0) {
    throw new Error("invalid tip height from mempool.space");
  }
  const height = targetHeight === null ? tipHeight : targetHeight;
  if (height > tipHeight) {
    throw new Error(`requested block_height ${height} exceeds tip ${tipHeight}`);
  }
  const blockHash = await fetchText(fetchImpl, `https://mempool.space/api/block-height/${height}`);
  const block = await fetchJson(fetchImpl, `https://mempool.space/api/v1/block/${blockHash}`);
  const subsidy = computeBlockSubsidySats(height);
  const rewardSats = Number(block?.extras?.reward ?? subsidy + Number(block?.extras?.totalFees ?? 0));
  const prices = await fetchJson(fetchImpl, "https://mempool.space/api/v1/prices").catch(() => null);
  return {
    source: "mempool.space",
    height,
    blockHash: block.id || blockHash,
    difficulty: Number(block.difficulty),
    rewardSats,
    totalFeesSats: Number(block?.extras?.totalFees ?? Math.max(0, rewardSats - subsidy)),
    timestamp: Number(block.timestamp),
    btcUsd: prices?.USD ? Number(prices.USD) : null,
  };
}

async function getBlockFromBlockstream(fetchImpl, targetHeight) {
  const tipStr = await fetchText(fetchImpl, "https://blockstream.info/api/blocks/tip/height");
  const tipHeight = Number.parseInt(tipStr, 10);
  if (!Number.isInteger(tipHeight) || tipHeight < 0) {
    throw new Error("invalid tip height from blockstream.info");
  }
  const height = targetHeight === null ? tipHeight : targetHeight;
  if (height > tipHeight) {
    throw new Error(`requested block_height ${height} exceeds tip ${tipHeight}`);
  }
  const blockHash = await fetchText(fetchImpl, `https://blockstream.info/api/block-height/${height}`);
  const block = await fetchJson(fetchImpl, `https://blockstream.info/api/block/${blockHash}`);
  const txs = await fetchJson(fetchImpl, `https://blockstream.info/api/block/${blockHash}/txs/0`).catch(() => []);
  const coinbaseOut = Array.isArray(txs) && txs[0]?.vout
    ? txs[0].vout.reduce((acc, o) => acc + Number(o.value || 0), 0)
    : 0;
  const subsidy = computeBlockSubsidySats(height);
  const rewardSats = coinbaseOut > 0 ? coinbaseOut : subsidy;
  return {
    source: "blockstream.info",
    height,
    blockHash: block.id || blockHash,
    difficulty: Number(block.difficulty),
    rewardSats,
    totalFeesSats: Math.max(0, rewardSats - subsidy),
    timestamp: Number(block.timestamp),
    btcUsd: null,
  };
}

function parseBlockHeightParam(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "" || String(raw).trim().toLowerCase() === "latest") {
    return null;
  }
  const n = Number(String(raw).trim());
  if (!Number.isInteger(n) || n < 0 || n > 100_000_000) {
    throw new Error("block_height must be a non-negative integer <= 100000000 or 'latest'");
  }
  return n;
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "xyzyr-btc-hashprice",
      intents: ["MINING_HASHPRICE_VERIFY_GENERAL"],
      version: "1.0.0",
    });
  }
  if (url.pathname === "/" && request.method === "GET" && !url.searchParams.has("block_height")) {
    return jsonResponse({
      name: "XYZyrAI Bitcoin Hashprice Miner",
      slug: "xyzyr-btc-hashprice",
      intents: ["MINING_HASHPRICE_VERIFY_GENERAL"],
      endpoints: ["/hashprice?block_height=<height|latest>", "/health"],
      sources: ["mempool.space", "blockstream.info"],
    });
  }
  if (url.pathname !== "/hashprice" && url.pathname !== "/") {
    return jsonResponse({ error: "not found" }, 404);
  }

  let rawHeight = url.searchParams.get("block_height");
  if (request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    rawHeight = body?.block_height ?? rawHeight;
  }

  let targetHeight;
  try {
    targetHeight = parseBlockHeightParam(rawHeight);
  } catch (err) {
    return jsonResponse({ error: err.message }, 400);
  }

  let primary;
  try {
    primary = await getBlockFromMempool(fetchImpl, targetHeight);
  } catch (memErr) {
    try {
      primary = await getBlockFromBlockstream(fetchImpl, targetHeight);
    } catch (bsErr) {
      const status = /exceeds tip/i.test(memErr.message) ? 404 : 502;
      return jsonResponse(
        { error: `unable to fetch block data: ${memErr.message}; fallback: ${bsErr.message}` },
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

  return jsonResponse({
    ...metrics,
    block_hash: primary.blockHash,
    block_subsidy_sats: computeBlockSubsidySats(primary.height),
    block_fees_sats: primary.totalFeesSats,
    btc_usd: primary.btcUsd,
    observed_at: new Date(primary.timestamp * 1000).toISOString(),
    source: primary.source,
    status: "ok",
  });
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
