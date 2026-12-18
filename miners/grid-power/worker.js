/**
 * xyzyr-grid-power — Grid Power Price Oracle (GRID_POWER_PRICE_GENERAL)
 * Supports:
 *   1. CAISO Day-Ahead (DAM) & Real-Time (RTM) LMP in USD/MWh via official CAISO OASIS SingleZip API
 *   2. European day-ahead zones (DE-LU, FR, NL, AT, BE, CH, FI, EE, LV, LT, etc.)
 *      via Fraunhofer Energy-Charts + Elering NPS + Frankfurter ECB EUR/USD conversion.
 */

const CAISO_ALIASES = {
  NP15: "TH_NP15_GEN-APND",
  TH_NP15_GEN: "TH_NP15_GEN-APND",
  "TH_NP15_GEN-APND": "TH_NP15_GEN-APND",
  SP15: "TH_SP15_GEN-APND",
  TH_SP15_GEN: "TH_SP15_GEN-APND",
  "TH_SP15_GEN-APND": "TH_SP15_GEN-APND",
  ZP26: "TH_ZP26_GEN-APND",
  TH_ZP26_GEN: "TH_ZP26_GEN-APND",
  "TH_ZP26_GEN-APND": "TH_ZP26_GEN-APND",
  PGAE: "DLAP_PGAE-APND",
  DLAP_PGAE: "DLAP_PGAE-APND",
  "DLAP_PGAE-APND": "DLAP_PGAE-APND",
  SCE: "DLAP_SCE-APND",
  DLAP_SCE: "DLAP_SCE-APND",
  "DLAP_SCE-APND": "DLAP_SCE-APND",
  SDGE: "DLAP_SDGE-APND",
  DLAP_SDGE: "DLAP_SDGE-APND",
  "DLAP_SDGE-APND": "DLAP_SDGE-APND",
  PACE: "TH_PACE_GEN-APND",
  TH_PACE_GEN: "TH_PACE_GEN-APND",
};

const EU_ZONES = new Set([
  "DE-LU", "DE", "FR", "NL", "BE", "AT", "CH", "ES", "PT", "PL",
  "CZ", "SK", "HU", "RO", "BG", "GR", "FI", "SE1", "SE2", "SE3", "SE4",
  "NO1", "NO2", "NO3", "NO4", "NO5", "DK1", "DK2", "EE", "LV", "LT",
  "IT-NORD", "IT-CNOR", "IT-CSUD", "IT-SUD", "IT-SICI", "IT-SARD",
]);

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=60",
    },
  });
}

/**
 * Extract the first file from a standard ZIP archive using Central Directory sizes
 * (handles streaming ZIPs where local file header compressed_size == 0).
 */
export async function unzipFirstEntryText(zipArrayBuffer) {
  const bytes = new Uint8Array(zipArrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22 || view.getUint32(0, true) !== 0x04034b50) {
    throw new Error("upstream payload is not a valid ZIP archive");
  }

  // Locate End of Central Directory (PK\x05\x06) scanning backwards
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("ZIP EOCD signature not found");
  }

  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset + 46 > bytes.length || view.getUint32(cdOffset, true) !== 0x02014b50) {
    throw new Error("ZIP Central Directory header missing");
  }

  const method = view.getUint16(cdOffset + 10, true);
  const compSize = view.getUint32(cdOffset + 20, true);
  const localHeaderOffset = view.getUint32(cdOffset + 42, true);
  const localFnameLen = view.getUint16(localHeaderOffset + 26, true);
  const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
  const dataStart = localHeaderOffset + 30 + localFnameLen + localExtraLen;
  const compressedSlice = bytes.subarray(dataStart, dataStart + compSize);

  if (method === 0) {
    return new TextDecoder().decode(compressedSlice);
  }
  if (method === 8) {
    const ds = new DecompressionStream("deflate-raw");
    const stream = new Blob([compressedSlice]).stream().pipeThrough(ds);
    return await new Response(stream).text();
  }
  throw new Error(`unsupported ZIP compression method ${method}`);
}

export function parseCaisoCsv(csvText, targetHourIso) {
  const lines = csvText.trim().split(/\r?\n/);
  if (lines.length < 2) return null;
  const headers = lines[0].split(",").map((h) => h.trim());
  const idxStart = headers.indexOf("INTERVALSTARTTIME_GMT");
  const idxEnd = headers.indexOf("INTERVALENDTIME_GMT");
  const idxNode = headers.indexOf("NODE");
  const idxLmpType = headers.indexOf("LMP_TYPE");
  const idxItem = headers.indexOf("XML_DATA_ITEM");
  const idxMw = headers.indexOf("MW");
  if (idxStart < 0 || idxMw < 0) return null;

  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    if (cols.length < headers.length) continue;
    const item = idxItem >= 0 ? cols[idxItem] : "LMP_PRC";
    const lmpType = idxLmpType >= 0 ? cols[idxLmpType] : "LMP";
    if (item !== "LMP_PRC" && lmpType !== "LMP") continue;
    const startRaw = cols[idxStart];
    const startMs = Date.parse(startRaw);
    const val = Number(cols[idxMw]);
    if (!Number.isFinite(startMs) || !Number.isFinite(val)) continue;
    rows.push({
      interval_start: new Date(startMs).toISOString(),
      interval_end: idxEnd >= 0 && cols[idxEnd] ? new Date(Date.parse(cols[idxEnd])).toISOString() : null,
      node: idxNode >= 0 ? cols[idxNode] : null,
      mw: val,
      startMs,
    });
  }
  if (!rows.length) return null;
  rows.sort((a, b) => a.startMs - b.startMs);

  if (targetHourIso) {
    const targetMs = Date.parse(targetHourIso);
    const exact = rows.find((r) => Math.abs(r.startMs - targetMs) < 60_000);
    return exact || null;
  }
  return rows[rows.length - 1];
}

function formatCaisoStamp(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}-0000`
  );
}

export function resolveZone(rawNode) {
  const key = String(rawNode || "").trim().toUpperCase().replace(/\s+/g, "_");
  if (!key) return { region: "caiso", node: "TH_NP15_GEN-APND" };
  if (CAISO_ALIASES[key]) return { region: "caiso", node: CAISO_ALIASES[key] };
  const hyphenKey = String(rawNode || "").trim().toUpperCase();
  if (EU_ZONES.has(hyphenKey)) {
    return { region: "eu", zone: hyphenKey === "DE" ? "DE-LU" : hyphenKey };
  }
  // Default to CAISO exact operator node ID (e.g. "SLAP_PGP2-APND")
  return { region: "caiso", node: String(rawNode).trim() };
}

async function queryCaiso(fetchImpl, nodeId, intervalStartRaw, marketRunId = "DAM") {
  let targetIso = null;
  let winStart, winEnd;
  if (intervalStartRaw) {
    const parsed = new Date(intervalStartRaw);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error("invalid interval_start datetime");
    }
    parsed.setUTCMinutes(0, 0, 0);
    targetIso = parsed.toISOString();
    winStart = new Date(parsed.getTime() - 3600_000);
    winEnd = new Date(parsed.getTime() + 7200_000);
  } else {
    const now = new Date();
    now.setUTCMinutes(0, 0, 0);
    winStart = new Date(now.getTime() - 24 * 3600_000);
    winEnd = new Date(now.getTime() + 2 * 3600_000);
  }

  const oasisUrl =
    `https://oasis.caiso.com/oasisapi/SingleZip?queryname=PRC_LMP&market_run_id=${encodeURIComponent(marketRunId)}` +
    `&node=${encodeURIComponent(nodeId)}&startdatetime=${encodeURIComponent(formatCaisoStamp(winStart))}` +
    `&enddatetime=${encodeURIComponent(formatCaisoStamp(winEnd))}&version=1&resultformat=6`;

  const res = await fetchImpl(oasisUrl, {
    headers: { "user-agent": "xyzyr-grid-power/1.0" },
  });
  if (!res.ok) {
    throw new Error(`CAISO OASIS returned HTTP ${res.status}`);
  }
  const text = await unzipFirstEntryText(await res.arrayBuffer());
  if (text.includes("<ERR_DATA>") || text.includes("INVALID_")) {
    throw new Error(`CAISO returned no LMP data for node ${nodeId} in requested window`);
  }
  const row = parseCaisoCsv(text, targetIso);
  if (!row) {
    throw new Error(`no matching CAISO ${marketRunId} observation for ${nodeId} at ${targetIso || "latest"}`);
  }
  return {
    lmp_usd_per_mwh: Number(row.mw.toFixed(6)),
    node_or_zone: row.node || nodeId,
    market: marketRunId === "DAM" ? "day-ahead" : "real-time",
    interval_start: row.interval_start,
    interval_end: row.interval_end,
    currency: "USD",
    source: "CAISO OASIS PRC_LMP",
    status: "ok",
  };
}

async function fetchEurUsdRate(fetchImpl) {
  const res = await fetchImpl("https://api.frankfurter.app/latest?from=EUR&to=USD", {
    headers: { "user-agent": "xyzyr-grid-power/1.0" },
  });
  if (!res.ok) throw new Error(`Frankfurter FX HTTP ${res.status}`);
  const data = await res.json();
  const rate = Number(data?.rates?.USD);
  if (!Number.isFinite(rate) || rate <= 0) throw new Error("invalid EUR/USD rate");
  return rate;
}

async function queryEuZone(fetchImpl, zone, intervalStartRaw) {
  let targetSec = null;
  if (intervalStartRaw) {
    const parsed = new Date(intervalStartRaw);
    if (Number.isNaN(parsed.getTime())) throw new Error("invalid interval_start datetime");
    parsed.setUTCMinutes(0, 0, 0);
    targetSec = Math.floor(parsed.getTime() / 1000);
  }
  let ecUrl = `https://api.energy-charts.info/price?bzn=${encodeURIComponent(zone)}`;
  if (targetSec !== null) {
    ecUrl += `&start=${targetSec - 3600}&end=${targetSec + 7200}`;
  }
  const [ecRes, eurUsd] = await Promise.all([
    fetchImpl(ecUrl, { headers: { "user-agent": "xyzyr-grid-power/1.0" } }),
    fetchEurUsdRate(fetchImpl),
  ]);
  if (!ecRes.ok) {
    throw new Error(`Energy-Charts returned HTTP ${ecRes.status} for zone ${zone}`);
  }
  const ec = await ecRes.json();
  const times = ec.unix_seconds || [];
  const prices = ec.price || [];
  if (!times.length || times.length !== prices.length) {
    throw new Error(`Energy-Charts returned empty series for ${zone}`);
  }

  let idx = -1;
  if (targetSec !== null) {
    idx = times.findIndex((t, i) => Math.abs(t - targetSec) <= 900 && prices[i] !== null);
    if (idx < 0) {
      throw new Error(`no EU day-ahead observation for ${zone} at ${new Date(targetSec * 1000).toISOString()}`);
    }
  } else {
    for (let i = prices.length - 1; i >= 0; i--) {
      if (prices[i] !== null && Number.isFinite(Number(prices[i]))) {
        idx = i;
        break;
      }
    }
    if (idx < 0) throw new Error(`no non-null price in Energy-Charts response for ${zone}`);
  }

  const priceEur = Number(prices[idx]);
  const priceUsd = Number((priceEur * eurUsd).toFixed(6));
  return {
    lmp_usd_per_mwh: priceUsd,
    price_eur_per_mwh: Number(priceEur.toFixed(6)),
    eur_usd_rate: eurUsd,
    node_or_zone: zone,
    market: "day-ahead",
    interval_start: new Date(times[idx] * 1000).toISOString(),
    currency: "USD",
    native_currency: "EUR",
    source: "Fraunhofer Energy-Charts + ECB Frankfurter",
    status: "ok",
  };
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "xyzyr-grid-power",
      intents: ["GRID_POWER_PRICE_GENERAL"],
      version: "1.0.0",
    });
  }
  if (url.pathname === "/" && request.method === "GET" && !url.searchParams.has("node_or_zone")) {
    return jsonResponse({
      name: "XYZyrAI Grid Power Price Oracle",
      slug: "xyzyr-grid-power",
      intents: ["GRID_POWER_PRICE_GENERAL"],
      supported_caiso_aliases: Object.keys(CAISO_ALIASES),
      supported_eu_zones: Array.from(EU_ZONES),
      endpoints: ["/grid-price?node_or_zone=NP15&interval_start=...", "/health"],
    });
  }
  if (url.pathname !== "/grid-price" && url.pathname !== "/") {
    return jsonResponse({ error: "not found" }, 404);
  }

  let nodeOrZone = url.searchParams.get("node_or_zone");
  let intervalStart = url.searchParams.get("interval_start");
  let marketRunId = url.searchParams.get("market") || "DAM";
  if (request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    nodeOrZone = body?.node_or_zone ?? nodeOrZone;
    intervalStart = body?.interval_start ?? intervalStart;
    marketRunId = body?.market ?? marketRunId;
  }

  if (!nodeOrZone || !String(nodeOrZone).trim()) {
    return jsonResponse({ error: "node_or_zone is required (e.g. NP15, SP15, TH_NP15_GEN-APND, DE-LU)" }, 400);
  }

  const resolved = resolveZone(nodeOrZone);
  try {
    const payload =
      resolved.region === "eu"
        ? await queryEuZone(fetchImpl, resolved.zone, intervalStart)
        : await queryCaiso(fetchImpl, resolved.node, intervalStart, String(marketRunId).toUpperCase() === "RTM" ? "RTM" : "DAM");
    return jsonResponse(payload, 200);
  } catch (err) {
    const status = /invalid/i.test(err.message) ? 400 : /no matching|no observation|no lmp/i.test(err.message) ? 404 : 502;
    return jsonResponse({ error: err.message }, status);
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
