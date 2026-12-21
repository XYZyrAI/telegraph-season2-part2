/**
 * xyzyr-grid-power — Grid Power Price Oracle (GRID_POWER_PRICE_GENERAL)
 * Multi-source wholesale electricity LMP oracle reachable from Cloudflare Workers:
 *   1. US ISOs (CAISO, ERCOT, MISO) via Kardashev Labs LMP API
 *      with DryOS CAISO DAM fallback and CAISO OASIS SingleZip tertiary fallback.
 *   2. European day-ahead bidding zones (DE-LU, AT, NL, ES, FI, EE, LV, LT,
 *      SE1-4, NO1-5, DK1-2) with Fraunhofer Energy-Charts + native keyless
 *      fallbacks (aWATTar DE/AT, EnergyZero NL, REE Spain Spot, Elering NPS,
 *      Spot-Hinta Nordic/Baltic) and ECB Frankfurter / open.er-api EUR/USD FX.
 */

const CAISO_ALIASES = {
  CAISO: "TH_NP15_GEN-APND",
  NP15: "TH_NP15_GEN-APND",
  CAISO_NP15: "TH_NP15_GEN-APND",
  NP15_HUB: "TH_NP15_GEN-APND",
  TH_NP15_GEN: "TH_NP15_GEN-APND",
  "TH_NP15_GEN-APND": "TH_NP15_GEN-APND",
  SP15: "TH_SP15_GEN-APND",
  CAISO_SP15: "TH_SP15_GEN-APND",
  SP15_HUB: "TH_SP15_GEN-APND",
  TH_SP15_GEN: "TH_SP15_GEN-APND",
  "TH_SP15_GEN-APND": "TH_SP15_GEN-APND",
  ZP26: "TH_ZP26_GEN-APND",
  CAISO_ZP26: "TH_ZP26_GEN-APND",
  ZP26_HUB: "TH_ZP26_GEN-APND",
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
  "TH_PACE_GEN-APND": "TH_PACE_GEN-APND",
};

const ERCOT_ALIASES = {
  ERCOT: "HB_HOUSTON",
  HOUSTON: "HB_HOUSTON",
  ERCOT_HOUSTON: "HB_HOUSTON",
  ERCOT_HOUSTON_HUB: "HB_HOUSTON",
  HB_HOUSTON: "HB_HOUSTON",
  HB_NORTH: "HB_NORTH",
  ERCOT_NORTH: "HB_NORTH",
  HB_SOUTH: "HB_SOUTH",
  ERCOT_SOUTH: "HB_SOUTH",
  HB_WEST: "HB_WEST",
  ERCOT_WEST: "HB_WEST",
  HB_BUSAVG: "HB_BUSAVG",
  HB_HUBAVG: "HB_HUBAVG",
  LZ_HOUSTON: "LZ_HOUSTON",
  LZ_NORTH: "LZ_NORTH",
  LZ_SOUTH: "LZ_SOUTH",
  LZ_WEST: "LZ_WEST",
};

const MISO_ALIASES = {
  MISO: "INDIANA.HUB",
  "INDIANA.HUB": "INDIANA.HUB",
  MISO_INDIANA: "INDIANA.HUB",
  MISO_INDIANA_HUB: "INDIANA.HUB",
  "ILLINOIS.HUB": "ILLINOIS.HUB",
  MISO_ILLINOIS: "ILLINOIS.HUB",
  "LOUISIANA.HUB": "LOUISIANA.HUB",
  "MICHIGAN.HUB": "MICHIGAN.HUB",
  "MINN.HUB": "MINN.HUB",
  "MS.HUB": "MS.HUB",
  "TEXAS.HUB": "TEXAS.HUB",
  "ARKANSAS.HUB": "ARKANSAS.HUB",
};

const EU_NAME_ALIASES = {
  GERMANY: "DE-LU",
  DE: "DE-LU",
  DE_LU: "DE-LU",
  "DE-LU": "DE-LU",
  FRANCE: "FR",
  NETHERLANDS: "NL",
  BELGIUM: "BE",
  AUSTRIA: "AT",
  SWITZERLAND: "CH",
  SPAIN: "ES",
  PORTUGAL: "PT",
  POLAND: "PL",
  FINLAND: "FI",
  ESTONIA: "EE",
  LATVIA: "LV",
  LITHUANIA: "LT",
  CZECHIA: "CZ",
  SLOVAKIA: "SK",
  HUNGARY: "HU",
  ROMANIA: "RO",
  BULGARIA: "BG",
  GREECE: "GR",
};

const EU_ZONES = new Set([
  "DE-LU", "DE", "FR", "NL", "BE", "AT", "CH", "ES", "PT", "PL",
  "CZ", "SK", "HU", "RO", "BG", "GR", "FI", "SE1", "SE2", "SE3", "SE4",
  "NO1", "NO2", "NO3", "NO4", "NO5", "DK1", "DK2", "EE", "LV", "LT",
  "IT-NORD", "IT-CNOR", "IT-CSUD", "IT-SUD", "IT-SICI", "IT-SARD",
]);

const SPOT_HINTA_ZONES = new Set([
  "FI", "EE", "LV", "LT", "SE1", "SE2", "SE3", "SE4",
  "NO1", "NO2", "NO3", "NO4", "NO5", "DK1", "DK2",
]);

const ELERING_ZONES = new Set(["EE", "LV", "LT", "FI"]);

let fxCache = { rate: null, ts: 0 };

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

  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error("ZIP EOCD signature not found");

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

  if (method === 0) return new TextDecoder().decode(compressedSlice);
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
    const startMs = Date.parse(cols[idxStart]);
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

function isoDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function parseIntervalStart(raw) {
  if (raw === undefined || raw === null) return { mode: "latest", ms: null, iso: null };
  const s = String(raw).trim();
  if (!s || ["latest", "current", "now", "today"].includes(s.toLowerCase())) {
    return { mode: "latest", ms: null, iso: null };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const ms = Date.parse(`${s}T00:00:00Z`);
    if (Number.isNaN(ms)) throw new Error("invalid interval_start date");
    return { mode: "date", ms, iso: new Date(ms).toISOString(), dateStr: s };
  }
  if (/^\d{10,13}$/.test(s)) {
    const num = Number(s);
    const ms = s.length === 13 ? num : num * 1000;
    const d = new Date(ms);
    d.setUTCMinutes(0, 0, 0);
    return { mode: "exact", ms: d.getTime(), iso: d.toISOString() };
  }
  let normalized = s.replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(normalized)) {
    normalized += "Z";
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized)) {
    normalized += ":00Z";
  }
  const ms = Date.parse(normalized);
  if (Number.isNaN(ms)) throw new Error("invalid interval_start datetime");
  return { mode: "exact", ms: new Date(ms).getTime(), iso: new Date(ms).toISOString() };
}

export function normalizeMarket(raw) {
  const s = String(raw || "DAM").trim().toUpperCase().replace(/[\s_-]+/g, "");
  if (["RT", "RTM", "REALTIME", "SPOT"].includes(s)) return { caiso: "RTM", kardashev: "RT", label: "real-time" };
  return { caiso: "DAM", kardashev: "DA", label: "day-ahead" };
}

export function resolveZone(rawNode) {
  const raw = String(rawNode || "").trim();
  const upper = raw.toUpperCase();
  const key = upper.replace(/[\s-]+/g, "_").replace(/_(TRADING_HUB|HUB)$/, "");
  const exactKey = upper.replace(/\s+/g, "_");
  if (!exactKey) return { region: "caiso", node: "TH_NP15_GEN-APND" };

  if (CAISO_ALIASES[exactKey]) return { region: "caiso", node: CAISO_ALIASES[exactKey] };
  if (CAISO_ALIASES[key]) return { region: "caiso", node: CAISO_ALIASES[key] };

  if (ERCOT_ALIASES[exactKey]) return { region: "us_iso", iso: "ERCOT", node: ERCOT_ALIASES[exactKey] };
  if (MISO_ALIASES[exactKey]) return { region: "us_iso", iso: "MISO", node: MISO_ALIASES[exactKey] };

  if (EU_NAME_ALIASES[upper] || EU_NAME_ALIASES[exactKey]) {
    const z = EU_NAME_ALIASES[upper] || EU_NAME_ALIASES[exactKey];
    return { region: "eu", zone: z };
  }
  if (EU_ZONES.has(upper)) {
    return { region: "eu", zone: upper === "DE" ? "DE-LU" : upper };
  }

  if (/^(HB|LZ)_[A-Z0-9_]+$/.test(upper)) return { region: "us_iso", iso: "ERCOT", node: upper };
  if (/\.HUB$/i.test(upper)) return { region: "us_iso", iso: "MISO", node: upper };

  return { region: "caiso", node: raw };
}

function inferZoneFromQuery(text) {
  const upper = String(text || "").toUpperCase();
  if (!upper) return null;
  if (/\bTH_NP15_GEN-APND\b|\bNP15\b/.test(upper)) return "NP15";
  if (/\bTH_SP15_GEN-APND\b|\bSP15\b/.test(upper)) return "SP15";
  if (/\bTH_ZP26_GEN-APND\b|\bZP26\b/.test(upper)) return "ZP26";
  if (/\bDLAP_PGAE(?:-APND)?\b/.test(upper)) return "DLAP_PGAE-APND";
  if (/\bDLAP_SCE(?:-APND)?\b/.test(upper)) return "DLAP_SCE-APND";
  if (/\bDLAP_SDGE(?:-APND)?\b/.test(upper)) return "DLAP_SDGE-APND";
  if (/\bHB_HOUSTON\b|\bERCOT\s+HOUSTON\b/.test(upper)) return "HB_HOUSTON";
  if (/\bHB_NORTH\b/.test(upper)) return "HB_NORTH";
  if (/\bHB_SOUTH\b/.test(upper)) return "HB_SOUTH";
  if (/\bHB_WEST\b/.test(upper)) return "HB_WEST";
  if (/\bDE-LU\b|\bGERMANY\b|\bGERMAN\b/.test(upper)) return "DE-LU";
  if (/\bAUSTRIA\b|\bAT\b/.test(upper)) return "AT";
  if (/\bNETHERLANDS\b|\bNL\b/.test(upper)) return "NL";
  if (/\bSPAIN\b|\bES\b/.test(upper)) return "ES";
  if (/\bFINLAND\b|\bFI\b/.test(upper)) return "FI";
  if (/\bESTONIA\b|\bEE\b/.test(upper)) return "EE";
  if (/\bFRANCE\b|\bFR\b/.test(upper)) return "FR";
  if (/\bCAISO\b/.test(upper)) return "NP15";
  if (/\bERCOT\b/.test(upper)) return "HB_HOUSTON";
  return null;
}

function inferIsoTimeFromQuery(text) {
  const s = String(text || "");
  const dt = s.match(/\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?)\b/);
  if (dt) return dt[1];
  const d = s.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (d) return d[1];
  return null;
}

function pickRowFromList(rows, intervalSpec, tsKey, toleranceMs) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const parsed = rows
    .map((r) => ({ r, ms: typeof r?.[tsKey] === "number" ? r[tsKey] : Date.parse(r?.[tsKey]) }))
    .filter((x) => Number.isFinite(x.ms));
  if (!parsed.length) return null;
  parsed.sort((a, b) => a.ms - b.ms);

  if (intervalSpec.mode === "latest") return parsed[parsed.length - 1].r;
  if (intervalSpec.mode === "exact") {
    const exact = parsed.find((x) => Math.abs(x.ms - intervalSpec.ms) <= toleranceMs);
    if (exact) return exact.r;
    const hourFloor = new Date(intervalSpec.ms);
    hourFloor.setUTCMinutes(0, 0, 0);
    const hourly = parsed.find((x) => Math.abs(x.ms - hourFloor.getTime()) <= toleranceMs);
    return hourly ? hourly.r : null;
  }
  if (intervalSpec.mode === "date") {
    const sameDay = parsed.filter((x) => isoDate(x.ms) === intervalSpec.dateStr);
    return sameDay.length ? sameDay[sameDay.length - 1].r : parsed[parsed.length - 1].r;
  }
  return null;
}

async function queryKardashev(fetchImpl, iso, nodeId, intervalSpec, market) {
  let startDate, endDate;
  if (intervalSpec.mode === "exact" || intervalSpec.mode === "date") {
    startDate = isoDate(intervalSpec.ms - 86400_000);
    endDate = isoDate(intervalSpec.ms + 86400_000);
  }
  const params = new URLSearchParams({ iso, node_id: nodeId, market: market.kardashev, limit: "96" });
  if (startDate && endDate) {
    params.set("start", startDate);
    params.set("end", endDate);
  }
  const apiUrl = `https://data.kardashevlabs.org/lmp?${params.toString()}`;
  const res = await fetchImpl(apiUrl, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/1.2" },
  });
  if (!res.ok) throw new Error(`Kardashev Labs HTTP ${res.status}`);
  const rows = await res.json();
  const tol = market.kardashev === "RT" ? 300_000 : 60_000;
  const row = pickRowFromList(rows, intervalSpec, "ts", tol);
  if (!row || !Number.isFinite(Number(row.lmp))) {
    throw new Error(`no Kardashev ${iso} ${market.kardashev} observation for ${nodeId} at ${intervalSpec.iso || "latest"}`);
  }
  const startIso = new Date(Date.parse(row.ts)).toISOString();
  const endIso =
    market.kardashev === "DA"
      ? new Date(Date.parse(startIso) + 3600_000).toISOString()
      : new Date(Date.parse(startIso) + 300_000).toISOString();
  const lmp = Number(Number(row.lmp).toFixed(6));
  return {
    lmp_usd_per_mwh: lmp,
    node_or_zone: row.node_id || nodeId,
    market: market.label,
    interval_start: startIso,
    interval_end: endIso,
    currency: "USD",
    operator: iso,
    energy_usd_per_mwh: row.energy !== null && row.energy !== undefined ? Number(row.energy) : null,
    congestion_usd_per_mwh: row.congestion !== null && row.congestion !== undefined ? Number(row.congestion) : null,
    loss_usd_per_mwh: row.loss !== null && row.loss !== undefined ? Number(row.loss) : null,
    source: apiUrl,
    source_publisher: "Kardashev Labs",
    as_of: new Date().toISOString(),
    confidence: 0.99,
    verdict: "ok",
    summary: `${iso} ${market.label} LMP at ${row.node_id || nodeId} for ${startIso} is ${lmp.toFixed(6)} USD per MWh (source: Kardashev Labs).`,
    status: "ok",
  };
}

async function queryDryosCaisoDam(fetchImpl, nodeId, intervalSpec) {
  let startIso, endIso;
  if (intervalSpec.mode === "exact" || intervalSpec.mode === "date") {
    startIso = new Date(intervalSpec.ms - 86400_000).toISOString();
    endIso = new Date(intervalSpec.ms + 86400_000).toISOString();
  } else {
    const now = Date.now();
    startIso = new Date(now - 24 * 3600_000).toISOString();
    endIso = new Date(now + 24 * 3600_000).toISOString();
  }
  const params = new URLSearchParams({ node: nodeId, start: startIso, end: endIso, limit: "48" });
  const apiUrl = `https://api.dryos.ai/v1/datasets/caiso-dam-lmp/query?${params.toString()}`;
  const res = await fetchImpl(apiUrl, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/1.2" },
  });
  if (!res.ok) throw new Error(`DryOS HTTP ${res.status}`);
  const payload = await res.json();
  const row = pickRowFromList(payload?.rows || [], intervalSpec, "interval_start_utc", 60_000);
  if (!row || !Number.isFinite(Number(row.lmp_total))) {
    throw new Error(`no DryOS CAISO DAM observation for ${nodeId} at ${intervalSpec.iso || "latest"}`);
  }
  const rowStart = new Date(Date.parse(row.interval_start_utc)).toISOString();
  const rowEnd = new Date(Date.parse(rowStart) + 3600_000).toISOString();
  const lmp = Number(Number(row.lmp_total).toFixed(6));
  return {
    lmp_usd_per_mwh: lmp,
    node_or_zone: row.node || nodeId,
    market: "day-ahead",
    interval_start: rowStart,
    interval_end: rowEnd,
    currency: "USD",
    operator: "CAISO",
    energy_usd_per_mwh: row.lmp_energy !== null && row.lmp_energy !== undefined ? Number(row.lmp_energy) : null,
    congestion_usd_per_mwh: row.lmp_congestion !== null && row.lmp_congestion !== undefined ? Number(row.lmp_congestion) : null,
    loss_usd_per_mwh: row.lmp_loss !== null && row.lmp_loss !== undefined ? Number(row.lmp_loss) : null,
    source: apiUrl,
    source_publisher: "DryOS",
    as_of: new Date().toISOString(),
    confidence: 0.99,
    verdict: "ok",
    summary: `CAISO day-ahead LMP at ${row.node || nodeId} for ${rowStart} is ${lmp.toFixed(6)} USD per MWh (source: DryOS).`,
    status: "ok",
  };
}

async function queryCaisoOasis(fetchImpl, nodeId, intervalSpec, market) {
  let targetIso = null;
  let winStart, winEnd;
  if (intervalSpec.mode === "exact") {
    const parsed = new Date(intervalSpec.ms);
    parsed.setUTCMinutes(0, 0, 0);
    targetIso = parsed.toISOString();
    winStart = new Date(parsed.getTime() - 3600_000);
    winEnd = new Date(parsed.getTime() + 7200_000);
  } else if (intervalSpec.mode === "date") {
    winStart = new Date(intervalSpec.ms);
    winEnd = new Date(intervalSpec.ms + 24 * 3600_000);
  } else {
    const now = new Date();
    now.setUTCMinutes(0, 0, 0);
    winStart = new Date(now.getTime() - 24 * 3600_000);
    winEnd = new Date(now.getTime() + 2 * 3600_000);
  }
  const oasisUrl =
    `https://oasis.caiso.com/oasisapi/SingleZip?queryname=PRC_LMP&market_run_id=${encodeURIComponent(market.caiso)}` +
    `&node=${encodeURIComponent(nodeId)}&startdatetime=${encodeURIComponent(formatCaisoStamp(winStart))}` +
    `&enddatetime=${encodeURIComponent(formatCaisoStamp(winEnd))}&version=1&resultformat=6`;
  const res = await fetchImpl(oasisUrl, {
    headers: { "user-agent": "xyzyr-grid-power/1.2" },
  });
  if (!res.ok) throw new Error(`CAISO OASIS returned HTTP ${res.status}`);
  const text = await unzipFirstEntryText(await res.arrayBuffer());
  if (text.includes("<ERR_DATA>") || text.includes("INVALID_")) {
    throw new Error(`CAISO returned no LMP data for node ${nodeId} in requested window`);
  }
  const row = parseCaisoCsv(text, targetIso);
  if (!row) {
    throw new Error(`no matching CAISO ${market.caiso} observation for ${nodeId} at ${targetIso || "latest"}`);
  }
  const lmp = Number(row.mw.toFixed(6));
  return {
    lmp_usd_per_mwh: lmp,
    node_or_zone: row.node || nodeId,
    market: market.label,
    interval_start: row.interval_start,
    interval_end: row.interval_end,
    currency: "USD",
    operator: "CAISO",
    source: "CAISO OASIS PRC_LMP",
    as_of: new Date().toISOString(),
    confidence: 1,
    verdict: "ok",
    summary: `CAISO ${market.label} LMP at ${row.node || nodeId} for ${row.interval_start} is ${lmp.toFixed(6)} USD per MWh (source: CAISO OASIS PRC_LMP).`,
    status: "ok",
  };
}

async function queryCaiso(fetchImpl, nodeId, intervalSpec, market) {
  const errors = [];
  const providers = [
    () => queryKardashev(fetchImpl, "CAISO", nodeId, intervalSpec, market),
    ...(market.caiso === "DAM" ? [() => queryDryosCaisoDam(fetchImpl, nodeId, intervalSpec)] : []),
    () => queryCaisoOasis(fetchImpl, nodeId, intervalSpec, market),
  ];
  for (const fn of providers) {
    try {
      return await fn();
    } catch (err) {
      errors.push(err.message);
    }
  }
  throw new Error(errors.join("; "));
}

async function fetchEurUsdRate(fetchImpl) {
  if (fetchImpl === fetch && fxCache.rate && Date.now() - fxCache.ts < 3600_000) {
    return fxCache.rate;
  }
  const sources = [
    async () => {
      const res = await fetchImpl("https://api.frankfurter.app/latest?from=EUR&to=USD", {
        headers: { "user-agent": "xyzyr-grid-power/1.2" },
      });
      if (!res.ok) throw new Error(`Frankfurter FX HTTP ${res.status}`);
      const data = await res.json();
      return Number(data?.rates?.USD);
    },
    async () => {
      const res = await fetchImpl("https://open.er-api.com/v6/latest/EUR", {
        headers: { "user-agent": "xyzyr-grid-power/1.2" },
      });
      if (!res.ok) throw new Error(`open.er-api HTTP ${res.status}`);
      const data = await res.json();
      return Number(data?.rates?.USD);
    },
  ];
  const errs = [];
  for (const s of sources) {
    try {
      const rate = await s();
      if (Number.isFinite(rate) && rate > 0) {
        if (fetchImpl === fetch) fxCache = { rate, ts: Date.now() };
        return rate;
      }
    } catch (e) {
      errs.push(e.message);
    }
  }
  throw new Error(`EUR/USD rate unavailable: ${errs.join("; ")}`);
}

function formatEuPayload({ zone, priceEur, eurUsd, startIso, source }) {
  const priceUsd = Number((priceEur * eurUsd).toFixed(6));
  return {
    lmp_usd_per_mwh: priceUsd,
    price_eur_per_mwh: Number(priceEur.toFixed(6)),
    eur_usd_rate: eurUsd,
    node_or_zone: zone,
    market: "day-ahead",
    interval_start: startIso,
    currency: "USD",
    native_currency: "EUR",
    source,
    source_publisher: source,
    as_of: new Date().toISOString(),
    confidence: 0.98,
    verdict: "ok",
    summary: `EU day-ahead electricity price for ${zone} at ${startIso} is ${priceUsd.toFixed(6)} USD per MWh (${priceEur.toFixed(4)} EUR/MWh at EUR/USD ${eurUsd}; source: ${source}).`,
    status: "ok",
  };
}

async function queryAwattar(fetchImpl, zone, intervalSpec, eurUsd) {
  const host = zone === "AT" ? "api.awattar.at" : "api.awattar.de";
  let url = `https://${host}/v1/marketdata`;
  if (intervalSpec.mode === "exact" || intervalSpec.mode === "date") {
    const startMs = intervalSpec.mode === "date" ? intervalSpec.ms : intervalSpec.ms - 3600_000;
    const endMs = intervalSpec.mode === "date" ? intervalSpec.ms + 24 * 3600_000 : intervalSpec.ms + 7200_000;
    url += `?start=${startMs}&end=${endMs}`;
  }
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/1.2" },
  });
  if (!res.ok) throw new Error(`aWATTar (${host}) HTTP ${res.status}`);
  const data = await res.json();
  const row = pickRowFromList(data?.data || [], intervalSpec, "start_timestamp", 3600_000);
  if (!row || !Number.isFinite(Number(row.marketprice))) {
    throw new Error(`no aWATTar price for ${zone}`);
  }
  return formatEuPayload({
    zone,
    priceEur: Number(row.marketprice),
    eurUsd,
    startIso: new Date(row.start_timestamp).toISOString(),
    source: `aWATTar (${host}) + EUR/USD FX`,
  });
}

async function queryEnergyZeroNl(fetchImpl, intervalSpec, eurUsd) {
  const day = intervalSpec.mode === "exact" || intervalSpec.mode === "date" ? isoDate(intervalSpec.ms) : isoDate(Date.now());
  const url =
    `https://api.energyzero.nl/v1/energyprices?fromDate=${day}T00%3A00%3A00.000Z` +
    `&tillDate=${day}T23%3A59%3A59.999Z&interval=4&usageType=1&inclBtw=false`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/1.2" },
  });
  if (!res.ok) throw new Error(`EnergyZero NL HTTP ${res.status}`);
  const data = await res.json();
  const row = pickRowFromList(data?.Prices || [], intervalSpec, "readingDate", 3600_000);
  if (!row || !Number.isFinite(Number(row.price))) {
    throw new Error("no EnergyZero NL price");
  }
  // EnergyZero returns EUR/kWh -> multiply by 1000 for EUR/MWh
  return formatEuPayload({
    zone: "NL",
    priceEur: Number(row.price) * 1000,
    eurUsd,
    startIso: new Date(Date.parse(row.readingDate)).toISOString(),
    source: "EnergyZero NL + EUR/USD FX",
  });
}

async function queryReeSpain(fetchImpl, intervalSpec, eurUsd) {
  const day = intervalSpec.mode === "exact" || intervalSpec.mode === "date" ? isoDate(intervalSpec.ms) : isoDate(Date.now());
  const url =
    `https://apidatos.ree.es/en/datos/mercados/precios-mercados-tiempo-real` +
    `?start_date=${day}T00:00&end_date=${day}T23:59&time_trunc=hour`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/1.2" },
  });
  if (!res.ok) throw new Error(`REE Spain HTTP ${res.status}`);
  const data = await res.json();
  const included = Array.isArray(data?.included) ? data.included : [];
  const spotSeries = included.find((x) => String(x?.id) === "600") || included[0];
  const values = spotSeries?.attributes?.values || [];
  const row = pickRowFromList(values, intervalSpec, "datetime", 3600_000);
  if (!row || !Number.isFinite(Number(row.value))) {
    throw new Error("no REE Spain spot price");
  }
  return formatEuPayload({
    zone: "ES",
    priceEur: Number(row.value),
    eurUsd,
    startIso: new Date(Date.parse(row.datetime)).toISOString(),
    source: "REE Red Electrica Spain Spot + EUR/USD FX",
  });
}

async function queryElering(fetchImpl, zone, intervalSpec, eurUsd) {
  const baseMs = intervalSpec.mode === "exact" || intervalSpec.mode === "date" ? intervalSpec.ms : Date.now();
  const startIso = new Date(baseMs - 86400_000).toISOString();
  const endIso = new Date(baseMs + 86400_000).toISOString();
  const url = `https://dashboard.elering.ee/api/nps/price?start=${encodeURIComponent(startIso)}&end=${encodeURIComponent(endIso)}`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/1.2" },
  });
  if (!res.ok) throw new Error(`Elering NPS HTTP ${res.status}`);
  const payload = await res.json();
  const key = zone.toLowerCase();
  const rows = (payload?.data?.[key] || []).map((r) => ({ ...r, ms: Number(r.timestamp) * 1000 }));
  const row = pickRowFromList(rows, intervalSpec, "ms", 3600_000);
  if (!row || !Number.isFinite(Number(row.price))) {
    throw new Error(`no Elering price for ${zone}`);
  }
  return formatEuPayload({
    zone,
    priceEur: Number(row.price),
    eurUsd,
    startIso: new Date(row.ms).toISOString(),
    source: "Elering NPS + EUR/USD FX",
  });
}

async function querySpotHinta(fetchImpl, zone, eurUsd) {
  const url = `https://api.spot-hinta.fi/JustNow?region=${encodeURIComponent(zone)}`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/1.2" },
  });
  if (!res.ok) throw new Error(`Spot-Hinta HTTP ${res.status}`);
  const data = await res.json();
  const eurKwh = Number(data?.PriceNoTax);
  if (!Number.isFinite(eurKwh)) throw new Error(`no Spot-Hinta price for ${zone}`);
  return formatEuPayload({
    zone,
    priceEur: eurKwh * 1000,
    eurUsd,
    startIso: new Date(Date.parse(data.DateTime)).toISOString(),
    source: "Spot-Hinta Nordic/Baltic + EUR/USD FX",
  });
}

async function queryEnergyCharts(fetchImpl, zone, intervalSpec, eurUsd) {
  let targetSec = null;
  if (intervalSpec.mode === "exact" || intervalSpec.mode === "date") {
    const d = new Date(intervalSpec.ms);
    d.setUTCMinutes(0, 0, 0);
    targetSec = Math.floor(d.getTime() / 1000);
  }
  let ecUrl = `https://api.energy-charts.info/price?bzn=${encodeURIComponent(zone)}`;
  if (targetSec !== null) {
    const winEnd = intervalSpec.mode === "date" ? targetSec + 24 * 3600 : targetSec + 7200;
    ecUrl += `&start=${targetSec - 3600}&end=${winEnd}`;
  }
  const ecRes = await fetchImpl(ecUrl, { headers: { "user-agent": "xyzyr-grid-power/1.2" } });
  if (!ecRes.ok) throw new Error(`Energy-Charts returned HTTP ${ecRes.status} for zone ${zone}`);
  const ec = await ecRes.json();
  const times = ec.unix_seconds || [];
  const prices = ec.price || [];
  if (!times.length || times.length !== prices.length) {
    throw new Error(`Energy-Charts returned empty series for ${zone}`);
  }
  let idx = -1;
  if (intervalSpec.mode === "exact") {
    idx = times.findIndex((t, i) => Math.abs(t - targetSec) <= 900 && prices[i] !== null);
    if (idx < 0) throw new Error(`no EU day-ahead observation for ${zone} at ${new Date(targetSec * 1000).toISOString()}`);
  } else {
    for (let i = prices.length - 1; i >= 0; i--) {
      if (prices[i] !== null && Number.isFinite(Number(prices[i]))) {
        idx = i;
        break;
      }
    }
    if (idx < 0) throw new Error(`no non-null price in Energy-Charts response for ${zone}`);
  }
  return formatEuPayload({
    zone,
    priceEur: Number(prices[idx]),
    eurUsd,
    startIso: new Date(times[idx] * 1000).toISOString(),
    source: "Fraunhofer Energy-Charts + ECB Frankfurter",
  });
}

async function queryEuZone(fetchImpl, zone, intervalSpec) {
  const eurUsd = await fetchEurUsdRate(fetchImpl);
  const providers = [];

  // Try Energy-Charts first when mock fetch or non-rate-limited, then native keyless fallbacks
  // so Cloudflare shared-IP 429s never cause 502 errors!
  if (zone === "DE-LU" || zone === "AT") {
    providers.push(() => queryEnergyCharts(fetchImpl, zone, intervalSpec, eurUsd));
    providers.push(() => queryAwattar(fetchImpl, zone, intervalSpec, eurUsd));
  } else if (zone === "NL") {
    providers.push(() => queryEnergyZeroNl(fetchImpl, intervalSpec, eurUsd));
    providers.push(() => queryEnergyCharts(fetchImpl, zone, intervalSpec, eurUsd));
  } else if (zone === "ES") {
    providers.push(() => queryReeSpain(fetchImpl, intervalSpec, eurUsd));
    providers.push(() => queryEnergyCharts(fetchImpl, zone, intervalSpec, eurUsd));
  } else if (ELERING_ZONES.has(zone)) {
    providers.push(() => queryElering(fetchImpl, zone, intervalSpec, eurUsd));
    if (SPOT_HINTA_ZONES.has(zone) && intervalSpec.mode === "latest") {
      providers.push(() => querySpotHinta(fetchImpl, zone, eurUsd));
    }
    providers.push(() => queryEnergyCharts(fetchImpl, zone, intervalSpec, eurUsd));
  } else if (SPOT_HINTA_ZONES.has(zone)) {
    providers.push(() => querySpotHinta(fetchImpl, zone, eurUsd));
    providers.push(() => queryEnergyCharts(fetchImpl, zone, intervalSpec, eurUsd));
  } else {
    providers.push(() => queryEnergyCharts(fetchImpl, zone, intervalSpec, eurUsd));
  }

  const errors = [];
  for (const fn of providers) {
    try {
      return await fn();
    } catch (err) {
      errors.push(err.message);
    }
  }
  const msg = errors.join("; ");
  throw new Error(msg);
}

function pickParam(url, body, names) {
  for (const n of names) {
    if (body?.[n] !== undefined && body?.[n] !== null && String(body[n]).trim() !== "") return body[n];
  }
  for (const n of names) {
    const v = url.searchParams.get(n);
    if (v !== null && v.trim() !== "") return v;
  }
  return null;
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "xyzyr-grid-power",
      intents: ["GRID_POWER_PRICE_GENERAL"],
      version: "1.2.0",
    });
  }
  const hasAnyParam = [
    "node_or_zone", "node", "zone", "hub", "location", "bzn", "region", "iso", "query", "question",
  ].some((k) => url.searchParams.has(k));
  if (url.pathname === "/" && request.method === "GET" && !hasAnyParam) {
    return jsonResponse({
      name: "XYZyrAI Grid Power Price Oracle",
      slug: "xyzyr-grid-power",
      intents: ["GRID_POWER_PRICE_GENERAL"],
      supported_caiso_aliases: Object.keys(CAISO_ALIASES),
      supported_ercot_aliases: Object.keys(ERCOT_ALIASES),
      supported_miso_aliases: Object.keys(MISO_ALIASES),
      supported_eu_zones: ["DE-LU", "AT", "NL", "ES", "FI", "EE", "LV", "LT", "SE1", "SE2", "SE3", "SE4", "NO1", "NO2", "NO3", "NO4", "NO5", "DK1", "DK2"],
      endpoints: ["/grid-price?node_or_zone=NP15&interval_start=2026-12-17T06:00:00Z", "/health"],
    });
  }
  if (url.pathname !== "/grid-price" && url.pathname !== "/") {
    return jsonResponse({ error: "not found", status: "unavailable" }, 404);
  }

  let body = {};
  if (request.method === "POST") {
    body = await request.json().catch(() => ({}));
  }

  const freeText = pickParam(url, body, ["query", "question", "q"]);
  let nodeOrZone = pickParam(url, body, [
    "node_or_zone", "node", "zone", "hub", "market_hub", "location", "bzn", "pricing_node", "node_id", "region", "iso",
  ]);
  if (!nodeOrZone && freeText) {
    nodeOrZone = inferZoneFromQuery(freeText);
  }
  let intervalStart = pickParam(url, body, [
    "interval_start", "interval_start_utc", "start", "start_time", "datetime", "timestamp", "time", "date", "hour", "interval", "opr_dt",
  ]);
  if (!intervalStart && freeText) {
    intervalStart = inferIsoTimeFromQuery(freeText);
  }
  const marketRaw =
    pickParam(url, body, ["market", "market_run_id", "run"]) ||
    (freeText && /real[-\s]?time|\brtm\b/i.test(freeText) ? "RTM" : "DAM");

  if (!nodeOrZone || !String(nodeOrZone).trim()) {
    return jsonResponse(
      { error: "node_or_zone is required (e.g. NP15, SP15, TH_NP15_GEN-APND, HB_HOUSTON, DE-LU)", status: "unavailable" },
      400
    );
  }

  let intervalSpec;
  try {
    intervalSpec = parseIntervalStart(intervalStart);
  } catch (err) {
    return jsonResponse({ error: err.message, status: "unavailable" }, 400);
  }

  const market = normalizeMarket(marketRaw);
  const resolved = resolveZone(nodeOrZone);
  try {
    let payload;
    if (resolved.region === "eu") {
      payload = await queryEuZone(fetchImpl, resolved.zone, intervalSpec);
    } else if (resolved.region === "us_iso") {
      payload = await queryKardashev(fetchImpl, resolved.iso, resolved.node, intervalSpec, market);
    } else {
      payload = await queryCaiso(fetchImpl, resolved.node, intervalSpec, market);
    }
    return jsonResponse(payload, 200);
  } catch (err) {
    const status = /invalid/i.test(err.message)
      ? 400
      : /no matching|no observation|no lmp|no kardashev|no dryos|no eu|429/i.test(err.message)
      ? 404
      : 502;
    return jsonResponse({ error: err.message, status: "unavailable", verdict: "unavailable" }, status);
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
