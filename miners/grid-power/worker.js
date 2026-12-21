/**
 * xyzyr-grid-power — Wholesale Grid Power Price Oracle v2.0 (GRID_POWER_PRICE_GENERAL)
 * Covers all 7 US ISOs (DAM + RTM), Great Britain (Elexon BMRS), and European bidding zones:
 *   1. US ISOs via DryOS primary -> Kardashev Labs fallback -> CAISO OASIS SingleZip fallback:
 *      CAISO, ERCOT, NYISO, PJM, MISO, ISO-NE, SPP (exact nodes, hubs, and zones).
 *   2. Great Britain (GB/UK) via Elexon BMRS Market Index API (GBP/MWh -> USD/MWh).
 *   3. European day-ahead zones (DE-LU, AT, NL, ES, FI, EE, LV, LT, SE1-4, NO1-5, DK1-2,
 *      plus FR/BE/etc. via Energy-Charts) with native keyless fallbacks (aWATTar, EnergyZero,
 *      REE Spain Spot, Elering NPS, Spot-Hinta) and cached EUR/USD & GBP/USD FX conversion.
 */

const CAISO_ALIASES = {
  CAISO: "TH_NP15_GEN-APND",
  NP15: "TH_NP15_GEN-APND",
  "NP-15": "TH_NP15_GEN-APND",
  CAISO_NP15: "TH_NP15_GEN-APND",
  NP15_HUB: "TH_NP15_GEN-APND",
  TH_NP15_GEN: "TH_NP15_GEN-APND",
  "TH_NP15_GEN-APND": "TH_NP15_GEN-APND",
  SP15: "TH_SP15_GEN-APND",
  "SP-15": "TH_SP15_GEN-APND",
  CAISO_SP15: "TH_SP15_GEN-APND",
  SP15_HUB: "TH_SP15_GEN-APND",
  TH_SP15_GEN: "TH_SP15_GEN-APND",
  "TH_SP15_GEN-APND": "TH_SP15_GEN-APND",
  ZP26: "TH_ZP26_GEN-APND",
  "ZP-26": "TH_ZP26_GEN-APND",
  CAISO_ZP26: "TH_ZP26_GEN-APND",
  ZP26_HUB: "TH_ZP26_GEN-APND",
  TH_ZP26_GEN: "TH_ZP26_GEN-APND",
  "TH_ZP26_GEN-APND": "TH_ZP26_GEN-APND",
  PGAE: "DLAP_PGAE-APND",
  "PG&E": "DLAP_PGAE-APND",
  DLAP_PGAE: "DLAP_PGAE-APND",
  "DLAP_PGAE-APND": "DLAP_PGAE-APND",
  SCE: "DLAP_SCE-APND",
  DLAP_SCE: "DLAP_SCE-APND",
  "DLAP_SCE-APND": "DLAP_SCE-APND",
  SDGE: "DLAP_SDGE-APND",
  "SDG&E": "DLAP_SDGE-APND",
  DLAP_SDGE: "DLAP_SDGE-APND",
  "DLAP_SDGE-APND": "DLAP_SDGE-APND",
  VEA: "DLAP_VEA-APND",
  DLAP_VEA: "DLAP_VEA-APND",
  "DLAP_VEA-APND": "DLAP_VEA-APND",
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
  HB_PAN: "HB_PAN",
  HB_BUSAVG: "HB_BUSAVG",
  HB_HUBAVG: "HB_HUBAVG",
  LZ_HOUSTON: "LZ_HOUSTON",
  LZ_NORTH: "LZ_NORTH",
  LZ_SOUTH: "LZ_SOUTH",
  LZ_WEST: "LZ_WEST",
  LZ_AEN: "LZ_AEN",
  LZ_CPS: "LZ_CPS",
  LZ_LCRA: "LZ_LCRA",
  LZ_RAYBN: "LZ_RAYBN",
};

const MISO_ALIASES = {
  MISO: "INDIANA.HUB",
  "INDIANA.HUB": "INDIANA.HUB",
  MISO_INDIANA: "INDIANA.HUB",
  MISO_INDIANA_HUB: "INDIANA.HUB",
  "ILLINOIS.HUB": "ILLINOIS.HUB",
  MISO_ILLINOIS: "ILLINOIS.HUB",
  "LOUISIANA.HUB": "LOUISIANA.HUB",
  MISO_LOUISIANA: "LOUISIANA.HUB",
  "MICHIGAN.HUB": "MICHIGAN.HUB",
  MISO_MICHIGAN: "MICHIGAN.HUB",
  "MINN.HUB": "MINN.HUB",
  MISO_MINN: "MINN.HUB",
  "MS.HUB": "MS.HUB",
  "TEXAS.HUB": "TEXAS.HUB",
  MISO_TEXAS: "TEXAS.HUB",
  "ARKANSAS.HUB": "ARKANSAS.HUB",
};

const NYISO_ALIASES = {
  NYISO: "N.Y.C.",
  WEST: "WEST",
  NYISO_WEST: "WEST",
  GENESE: "GENESE",
  GENESEE: "GENESE",
  CENTRL: "CENTRL",
  CENTRAL: "CENTRL",
  NORTH: "NORTH",
  MHK_VL: "MHK VL",
  "MHK VL": "MHK VL",
  MOHAWK: "MHK VL",
  CAPITL: "CAPITL",
  CAPITAL: "CAPITL",
  HUD_VL: "HUD VL",
  "HUD VL": "HUD VL",
  MILLWD: "MILLWD",
  DUNWOD: "DUNWOD",
  "N.Y.C.": "N.Y.C.",
  "N.Y.C": "N.Y.C.",
  NYC: "N.Y.C.",
  NYISO_NYC: "N.Y.C.",
  NEW_YORK_CITY: "N.Y.C.",
  LONGIL: "LONGIL",
  LONG_ISLAND: "LONGIL",
  ZONE_A: "WEST",
  ZONE_B: "GENESE",
  ZONE_C: "CENTRL",
  ZONE_D: "NORTH",
  ZONE_E: "MHK VL",
  ZONE_F: "CAPITL",
  ZONE_G: "HUD VL",
  ZONE_H: "MILLWD",
  ZONE_I: "DUNWOD",
  ZONE_J: "N.Y.C.",
  ZONE_K: "LONGIL",
};

const NYISO_KARDASHEV_IDS = {
  WEST: "61752",
  GENESE: "61753",
  CENTRL: "61754",
  NORTH: "61755",
  "MHK VL": "61756",
  CAPITL: "61757",
  "HUD VL": "61758",
  MILLWD: "61759",
  DUNWOD: "61760",
  "N.Y.C.": "61761",
  LONGIL: "61762",
  "H Q": "61844",
  NPX: "61845",
  "O H": "61846",
  PJM: "61847",
};

const PJM_ALIASES = {
  PJM: "PJM-RTO",
  "PJM-RTO": "PJM-RTO",
  PJM_RTO: "PJM-RTO",
  WESTERN_HUB: "WESTERN HUB",
  "WESTERN HUB": "WESTERN HUB",
  PJM_WEST: "WESTERN HUB",
  PJM_WESTERN: "WESTERN HUB",
  PJM_WESTERN_HUB: "WESTERN HUB",
  EASTERN_HUB: "EASTERN HUB",
  "EASTERN HUB": "EASTERN HUB",
  PJM_EAST: "EASTERN HUB",
  PJM_EASTERN_HUB: "EASTERN HUB",
  AEP_GEN_HUB: "AEP GEN HUB",
  "AEP GEN HUB": "AEP GEN HUB",
  AEP_DAYTON_HUB: "AEP-DAYTON HUB",
  CHICAGO_HUB: "CHICAGO HUB",
  "CHICAGO HUB": "CHICAGO HUB",
  DOMINION_HUB: "DOMINION HUB",
  "DOMINION HUB": "DOMINION HUB",
  NI_HUB: "N ILLINOIS HUB",
  N_ILLINOIS_HUB: "N ILLINOIS HUB",
  "N ILLINOIS HUB": "N ILLINOIS HUB",
  OHIO_HUB: "OHIO HUB",
  "OHIO HUB": "OHIO HUB",
  WEST_INT_HUB: "WEST INT HUB",
  "WEST INT HUB": "WEST INT HUB",
  COMED: "COMED",
  PECO: "PECO",
  PPL: "PPL",
  PSEG: "PSEG",
  BGE: "BGE",
  DOM: "DOM",
  AEP: "AEP",
  ATSI: "ATSI",
};

const ISONE_ALIASES = {
  ISONE: ".H.INTERNAL_HUB",
  "ISO-NE": ".H.INTERNAL_HUB",
  ISO_NE: ".H.INTERNAL_HUB",
  INTERNAL_HUB: ".H.INTERNAL_HUB",
  ".H.INTERNAL_HUB": ".H.INTERNAL_HUB",
  ".Z.MAINE": ".Z.MAINE",
  MAINE: ".Z.MAINE",
  ".Z.NEWHAMPSHIRE": ".Z.NEWHAMPSHIRE",
  NEW_HAMPSHIRE: ".Z.NEWHAMPSHIRE",
  ".Z.VERMONT": ".Z.VERMONT",
  VERMONT: ".Z.VERMONT",
  ".Z.CONNECTICUT": ".Z.CONNECTICUT",
  CONNECTICUT: ".Z.CONNECTICUT",
  ".Z.RHODEISLAND": ".Z.RHODEISLAND",
  RHODE_ISLAND: ".Z.RHODEISLAND",
  ".Z.SEMASS": ".Z.SEMASS",
  SEMASS: ".Z.SEMASS",
  ".Z.WCMASS": ".Z.WCMASS",
  WCMASS: ".Z.WCMASS",
  ".Z.NEMASSBOST": ".Z.NEMASSBOST",
  NEMASSBOST: ".Z.NEMASSBOST",
  BOSTON: ".Z.NEMASSBOST",
};

const ISONE_KARDASHEV_IDS = {
  ".H.INTERNAL_HUB": "4000",
  ".Z.MAINE": "4001",
  ".Z.NEWHAMPSHIRE": "4002",
  ".Z.VERMONT": "4003",
  ".Z.CONNECTICUT": "4004",
  ".Z.RHODEISLAND": "4005",
  ".Z.SEMASS": "4006",
  ".Z.WCMASS": "4007",
  ".Z.NEMASSBOST": "4008",
};

const SPP_ALIASES = {
  SPP: "SPPNORTH_HUB",
  SPPNORTH_HUB: "SPPNORTH_HUB",
  SPP_NORTH_HUB: "SPPNORTH_HUB",
  SPP_NORTH: "SPPNORTH_HUB",
  SPPSOUTH_HUB: "SPPSOUTH_HUB",
  SPP_SOUTH_HUB: "SPPSOUTH_HUB",
  SPP_SOUTH: "SPPSOUTH_HUB",
  SECI_HUB: "SECI_HUB",
  KCPLHUB: "KCPLHUB",
  GRDA_HUB: "GRDA_HUB",
  CSWS_HUB: "CSWS_HUB",
  WR_WR: "WR_WR",
  WFEC_WFEC: "WFEC_WFEC",
  SPS_SPS: "SPS_SPS",
  SPRM_SPRM: "SPRM_SPRM",
  OPPD_OPPD: "OPPD_OPPD",
  OKGE_OKGE: "OKGE_OKGE",
  NPPD_NPPD: "NPPD_NPPD",
  INDN_INDN: "INDN_INDN",
};

const GB_ALIASES = new Set(["GB", "UK", "GREAT_BRITAIN", "UNITED_KINGDOM", "ENGLAND", "BMRS", "ELEXON"]);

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

const DRYOS_DATASETS = {
  CAISO: { DA: { slug: "caiso-dam-lmp", field: "lmp_total" }, RT: { slug: "caiso-realtime-lmp", field: "lmp_total" } },
  ERCOT: { DA: { slug: "ercot-dam-spp", field: "spp" }, RT: { slug: "ercot-realtime-lmp", field: "lmp_total" } },
  MISO: { DA: { slug: "miso-dam-lmp", field: "lmp_total" }, RT: { slug: "miso-realtime-lmp", field: "lmp_total" } },
  PJM: { DA: { slug: "pjm-dam-lmp", field: "lmp_total" }, RT: { slug: "pjm-realtime-lmp", field: "lmp_total" } },
  NYISO: { DA: { slug: "nyiso-dam-lmp", field: "lmp_total" }, RT: { slug: "nyiso-realtime-lmp", field: "lmp_total" } },
  "ISO-NE": { DA: { slug: "isone-dam-lmp", field: "lmp_total" }, RT: { slug: "isone-realtime-lmp", field: "lmp_total" } },
  SPP: { DA: { slug: "spp-dam-lmp", field: "lmp_total" }, RT: { slug: "spp-realtime-lmp", field: "lmp_total" } },
};

const fxCache = {};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=60",
    },
  });
}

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

function summarizeSeries(values) {
  const nums = values.filter((v) => Number.isFinite(v));
  if (!nums.length) return { day_average_mwh: null, peak_mwh: null, offpeak_mwh: null };
  const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
  return {
    day_average_mwh: Number(avg.toFixed(6)),
    peak_mwh: Number(Math.max(...nums).toFixed(6)),
    offpeak_mwh: Number(Math.min(...nums).toFixed(6)),
  };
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
  if (["RT", "RTM", "REALTIME", "SPOT", "5MIN"].includes(s)) {
    return { caiso: "RTM", kardashev: "RT", label: "real-time" };
  }
  return { caiso: "DAM", kardashev: "DA", label: "day-ahead" };
}

export function resolveZone(rawNode, regionHint = null) {
  const raw = String(rawNode || "").trim();
  const upper = raw.toUpperCase();
  const compact = upper.replace(/[\s-]+/g, "_");
  const stripped = compact.replace(/_(TRADING_HUB|HUB|ZONE|LMP|LBMP|PRICE)$/, "");
  const hint = String(regionHint || "").trim().toUpperCase();

  if (!compact) return { region: "caiso", node: "TH_NP15_GEN-APND" };

  if (CAISO_ALIASES[upper] || CAISO_ALIASES[compact] || CAISO_ALIASES[stripped]) {
    return { region: "caiso", node: CAISO_ALIASES[upper] || CAISO_ALIASES[compact] || CAISO_ALIASES[stripped] };
  }
  if (ERCOT_ALIASES[upper] || ERCOT_ALIASES[compact] || ERCOT_ALIASES[stripped]) {
    return { region: "us_iso", iso: "ERCOT", node: ERCOT_ALIASES[upper] || ERCOT_ALIASES[compact] || ERCOT_ALIASES[stripped] };
  }
  if (MISO_ALIASES[upper] || MISO_ALIASES[compact] || MISO_ALIASES[stripped]) {
    return { region: "us_iso", iso: "MISO", node: MISO_ALIASES[upper] || MISO_ALIASES[compact] || MISO_ALIASES[stripped] };
  }
  if (NYISO_ALIASES[upper] || NYISO_ALIASES[compact]) {
    return { region: "us_iso", iso: "NYISO", node: NYISO_ALIASES[upper] || NYISO_ALIASES[compact] };
  }
  if (PJM_ALIASES[upper] || PJM_ALIASES[compact]) {
    return { region: "us_iso", iso: "PJM", node: PJM_ALIASES[upper] || PJM_ALIASES[compact] };
  }
  if (ISONE_ALIASES[upper] || ISONE_ALIASES[compact]) {
    return { region: "us_iso", iso: "ISO-NE", node: ISONE_ALIASES[upper] || ISONE_ALIASES[compact] };
  }
  if (SPP_ALIASES[upper] || SPP_ALIASES[compact]) {
    return { region: "us_iso", iso: "SPP", node: SPP_ALIASES[upper] || SPP_ALIASES[compact] };
  }
  if (GB_ALIASES.has(upper) || GB_ALIASES.has(compact)) {
    return { region: "gb", zone: "GB" };
  }
  if (EU_NAME_ALIASES[upper] || EU_NAME_ALIASES[compact]) {
    return { region: "eu", zone: EU_NAME_ALIASES[upper] || EU_NAME_ALIASES[compact] };
  }
  if (EU_ZONES.has(upper)) {
    return { region: "eu", zone: upper === "DE" ? "DE-LU" : upper };
  }

  // Exact ISO pattern heuristics
  if (/^(HB|LZ)_[A-Z0-9_]+$/.test(upper)) return { region: "us_iso", iso: "ERCOT", node: upper };
  if (/\.HUB$/i.test(upper)) return { region: "us_iso", iso: "MISO", node: upper };
  if (/^\.[HZ]\.[A-Z0-9_]+$/.test(upper)) return { region: "us_iso", iso: "ISO-NE", node: upper };
  if (/^SPP[A-Z]*_HUB$/.test(upper)) return { region: "us_iso", iso: "SPP", node: upper };
  if (/^(TH|DLAP|SLAP)_/.test(upper)) return { region: "caiso", node: upper };

  // Respect explicit region/ISO hint for arbitrary operator node names
  if (hint.includes("PJM")) return { region: "us_iso", iso: "PJM", node: raw };
  if (hint.includes("NYISO")) return { region: "us_iso", iso: "NYISO", node: raw };
  if (hint.includes("MISO")) return { region: "us_iso", iso: "MISO", node: raw };
  if (hint.includes("ERCOT")) return { region: "us_iso", iso: "ERCOT", node: raw };
  if (hint.includes("ISO-NE") || hint.includes("ISONE")) return { region: "us_iso", iso: "ISO-NE", node: raw };
  if (hint.includes("SPP")) return { region: "us_iso", iso: "SPP", node: raw };

  return { region: "caiso", node: raw };
}

function inferZoneFromQuery(text) {
  const upper = String(text || "").toUpperCase();
  if (!upper) return null;
  // Exact node IDs first
  const caisoNode = upper.match(/\b((?:TH|DLAP|SLAP)_[A-Z0-9_-]+-APND)\b/);
  if (caisoNode) return caisoNode[1];
  const ercotNode = upper.match(/\b((?:HB|LZ)_[A-Z0-9_]+)\b/);
  if (ercotNode) return ercotNode[1];
  const misoNode = upper.match(/\b([A-Z]+\.HUB)\b/);
  if (misoNode) return misoNode[1];
  const sppNode = upper.match(/\b(SPP_?(?:NORTH|SOUTH)_HUB)\b/);
  if (sppNode) return sppNode[1];
  const isoneNode = upper.match(/(\.[HZ]\.[A-Z0-9_]+)/);
  if (isoneNode) return isoneNode[1];

  // Friendly names
  if (/\bNP[-\s]?15\b/.test(upper)) return "NP15";
  if (/\bSP[-\s]?15\b/.test(upper)) return "SP15";
  if (/\bZP[-\s]?26\b/.test(upper)) return "ZP26";
  if (/\bDLAP_PGAE\b|\bPG&E\b|\bPGAE\b/.test(upper)) return "DLAP_PGAE-APND";
  if (/\bDLAP_SCE\b|\bSCE\b/.test(upper)) return "DLAP_SCE-APND";
  if (/\bDLAP_SDGE\b|\bSDG&E\b|\bSDGE\b/.test(upper)) return "DLAP_SDGE-APND";
  if (/\bERCOT\b.*\bHOUSTON\b|\bHOUSTON\s+HUB\b/.test(upper)) return "HB_HOUSTON";
  if (/\bERCOT\b.*\bNORTH\b/.test(upper)) return "HB_NORTH";
  if (/\bERCOT\b.*\bSOUTH\b/.test(upper)) return "HB_SOUTH";
  if (/\bERCOT\b.*\bWEST\b/.test(upper)) return "HB_WEST";
  if (/\bERCOT\b/.test(upper)) return "HB_HOUSTON";
  if (/\bPJM\b.*\bWESTERN\b|\bWESTERN\s+HUB\b/.test(upper)) return "WESTERN HUB";
  if (/\bPJM\b.*\bEASTERN\b|\bEASTERN\s+HUB\b/.test(upper)) return "EASTERN HUB";
  if (/\bPJM\b/.test(upper)) return "PJM-RTO";
  if (/\bN\.Y\.C\b|\bNYC\b|\bNEW YORK CITY\b|\bZONE\s+J\b/.test(upper)) return "N.Y.C.";
  if (/\bLONG\s+ISLAND\b|\bLONGIL\b|\bZONE\s+K\b/.test(upper)) return "LONGIL";
  if (/\bCAPITL\b|\bNYISO\s+CAPITAL\b|\bZONE\s+F\b/.test(upper)) return "CAPITL";
  if (/\bNYISO\b/.test(upper)) return "N.Y.C.";
  if (/\bMISO\b.*\bINDIANA\b/.test(upper)) return "INDIANA.HUB";
  if (/\bMISO\b.*\bILLINOIS\b/.test(upper)) return "ILLINOIS.HUB";
  if (/\bMISO\b/.test(upper)) return "INDIANA.HUB";
  if (/\bSPP\b.*\bSOUTH\b/.test(upper)) return "SPPSOUTH_HUB";
  if (/\bSPP\b/.test(upper)) return "SPPNORTH_HUB";
  if (/\bISO[-\s]?NE\b|\bNEMASSBOST\b|\bINTERNAL_HUB\b/.test(upper)) return ".H.INTERNAL_HUB";
  if (/\bGREAT BRITAIN\b|\bUNITED KINGDOM\b|\bELEXON\b|\bBMRS\b|\b\bUK\b/.test(upper)) return "GB";
  if (/\bDE-LU\b|\bGERMANY\b|\bGERMAN\b/.test(upper)) return "DE-LU";
  if (/\bAUSTRIA\b/.test(upper)) return "AT";
  if (/\bNETHERLANDS\b|\bDUTCH\b/.test(upper)) return "NL";
  if (/\bSPAIN\b|\bSPANISH\b/.test(upper)) return "ES";
  if (/\bFINLAND\b|\bFINNISH\b/.test(upper)) return "FI";
  if (/\bESTONIA\b/.test(upper)) return "EE";
  if (/\bLATVIA\b/.test(upper)) return "LV";
  if (/\bLITHUANIA\b/.test(upper)) return "LT";
  if (/\bSWEDEN\b|\bSE3\b/.test(upper)) return "SE3";
  if (/\bNORWAY\b|\bNO2\b/.test(upper)) return "NO2";
  if (/\bDENMARK\b|\bDK1\b/.test(upper)) return "DK1";
  if (/\bFRANCE\b|\bFRENCH\b/.test(upper)) return "FR";
  if (/\bCAISO\b|\bCALIFORNIA\b/.test(upper)) return "NP15";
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

function buildUsPayload({ iso, node, marketLabel, startIso, endIso, lmp, energy, congestion, loss, stats, source, publisher }) {
  const num = Number(Number(lmp).toFixed(6));
  const comps = [];
  if (energy !== null && energy !== undefined) comps.push(`energy ${energy}`);
  if (congestion !== null && congestion !== undefined) comps.push(`congestion ${congestion}`);
  if (loss !== null && loss !== undefined) comps.push(`loss ${loss}`);
  const compStr = comps.length ? ` (${comps.join(", ")})` : "";
  const summary = `${iso} ${marketLabel} LMP at ${node} for ${startIso} is ${num.toFixed(6)} USD per MWh${compStr}; source: ${publisher}.`;
  return {
    lmp_usd_per_mwh: num,
    price_per_mwh: num,
    node_or_zone: node,
    grid_region: iso,
    operator: iso,
    market: marketLabel,
    interval_start: startIso,
    interval_end: endIso,
    currency: "USD",
    energy_usd_per_mwh: energy !== null && energy !== undefined ? Number(energy) : null,
    congestion_usd_per_mwh: congestion !== null && congestion !== undefined ? Number(congestion) : null,
    loss_usd_per_mwh: loss !== null && loss !== undefined ? Number(loss) : null,
    ...stats,
    source,
    source_publisher: publisher,
    as_of: new Date().toISOString(),
    verdict: "found",
    confidence: 0.99,
    reason: summary,
    summary,
    answer: summary,
    status: "ok",
  };
}

async function queryDryos(fetchImpl, iso, nodeId, intervalSpec, market) {
  const cfg = DRYOS_DATASETS[iso]?.[market.kardashev];
  if (!cfg) throw new Error(`DryOS dataset not configured for ${iso} ${market.kardashev}`);
  let startIso, endIso, limit;
  if (intervalSpec.mode === "exact") {
    const padMs = market.kardashev === "RT" ? 2 * 3600_000 : 12 * 3600_000;
    startIso = new Date(intervalSpec.ms - padMs).toISOString();
    endIso = new Date(intervalSpec.ms + padMs).toISOString();
    limit = market.kardashev === "RT" ? "100" : "48";
  } else if (intervalSpec.mode === "date") {
    startIso = new Date(intervalSpec.ms).toISOString();
    endIso = new Date(intervalSpec.ms + 24 * 3600_000).toISOString();
    limit = market.kardashev === "RT" ? "400" : "48";
  } else {
    const now = Date.now();
    startIso = new Date(now - 24 * 3600_000).toISOString();
    endIso = new Date(now + 48 * 3600_000).toISOString();
    limit = market.kardashev === "RT" ? "100" : "48";
  }
  const params = new URLSearchParams({ node: nodeId, start: startIso, end: endIso, limit });
  const apiUrl = `https://api.dryos.ai/v1/datasets/${cfg.slug}/query?${params.toString()}`;
  const res = await fetchImpl(apiUrl, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/2.0" },
  });
  if (!res.ok) throw new Error(`DryOS ${cfg.slug} HTTP ${res.status}`);
  const payload = await res.json();
  const rows = payload?.rows || [];
  const tol = market.kardashev === "RT" ? 300_000 : 60_000;
  const row = pickRowFromList(rows, intervalSpec, "interval_start_utc", tol);
  const rawPrice = row?.[cfg.field];
  if (!row || rawPrice === null || rawPrice === undefined || !Number.isFinite(Number(rawPrice))) {
    throw new Error(`no DryOS ${iso} ${market.kardashev} observation for ${nodeId} at ${intervalSpec.iso || "latest"}`);
  }
  const rowStart = new Date(Date.parse(row.interval_start_utc)).toISOString();
  const rowEnd = new Date(Date.parse(rowStart) + (market.kardashev === "DA" ? 3600_000 : 300_000)).toISOString();
  const stats = summarizeSeries(rows.map((r) => Number(r?.[cfg.field])));
  return buildUsPayload({
    iso,
    node: row.node || nodeId,
    marketLabel: market.label,
    startIso: rowStart,
    endIso: rowEnd,
    lmp: rawPrice,
    energy: row.lmp_energy ?? null,
    congestion: row.lmp_congestion ?? null,
    loss: row.lmp_loss ?? null,
    stats,
    source: apiUrl,
    publisher: "DryOS",
  });
}

async function queryKardashev(fetchImpl, iso, nodeId, intervalSpec, market) {
  const kIso = iso === "ISO-NE" ? "ISONE" : iso;
  let kNode = nodeId;
  if (iso === "NYISO" && NYISO_KARDASHEV_IDS[nodeId]) kNode = NYISO_KARDASHEV_IDS[nodeId];
  if (iso === "ISO-NE" && ISONE_KARDASHEV_IDS[nodeId]) kNode = ISONE_KARDASHEV_IDS[nodeId];

  const params = new URLSearchParams({
    iso: kIso,
    node_id: kNode,
    market: market.kardashev,
    limit: market.kardashev === "RT" ? "500" : "96",
  });
  if (intervalSpec.mode === "exact" || intervalSpec.mode === "date") {
    params.set("start", isoDate(intervalSpec.ms - 86400_000));
    params.set("end", isoDate(intervalSpec.ms + 86400_000));
  }
  const apiUrl = `https://data.kardashevlabs.org/lmp?${params.toString()}`;
  const res = await fetchImpl(apiUrl, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/2.0" },
  });
  if (!res.ok) throw new Error(`Kardashev Labs HTTP ${res.status}`);
  const rows = await res.json();
  const tol = market.kardashev === "RT" ? 300_000 : 60_000;
  const row = pickRowFromList(rows, intervalSpec, "ts", tol);
  if (!row || !Number.isFinite(Number(row.lmp))) {
    throw new Error(`no Kardashev ${iso} ${market.kardashev} observation for ${nodeId} at ${intervalSpec.iso || "latest"}`);
  }
  const startIso = new Date(Date.parse(row.ts)).toISOString();
  const endIso = new Date(Date.parse(startIso) + (market.kardashev === "DA" ? 3600_000 : 300_000)).toISOString();
  const stats = summarizeSeries(rows.map((r) => Number(r?.lmp)));
  return buildUsPayload({
    iso,
    node: nodeId,
    marketLabel: market.label,
    startIso,
    endIso,
    lmp: row.lmp,
    energy: row.energy ?? null,
    congestion: row.congestion ?? null,
    loss: row.loss ?? null,
    stats,
    source: apiUrl,
    publisher: "Kardashev Labs",
  });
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
    headers: { "user-agent": "xyzyr-grid-power/2.0" },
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
  return buildUsPayload({
    iso: "CAISO",
    node: row.node || nodeId,
    marketLabel: market.label,
    startIso: row.interval_start,
    endIso: row.interval_end,
    lmp: row.mw,
    energy: null,
    congestion: null,
    loss: null,
    stats: { day_average_mwh: null, peak_mwh: null, offpeak_mwh: null },
    source: "CAISO OASIS PRC_LMP",
    publisher: "CAISO OASIS PRC_LMP",
  });
}

async function queryUsIso(fetchImpl, iso, nodeId, intervalSpec, market) {
  const providers = [
    () => queryDryos(fetchImpl, iso, nodeId, intervalSpec, market),
    () => queryKardashev(fetchImpl, iso, nodeId, intervalSpec, market),
  ];
  if (iso === "CAISO") {
    providers.push(() => queryCaisoOasis(fetchImpl, nodeId, intervalSpec, market));
  }
  const errors = [];
  for (const fn of providers) {
    try {
      return await fn();
    } catch (err) {
      errors.push(err.message);
    }
  }
  throw new Error(errors.join("; "));
}

async function fetchFxToUsd(fetchImpl, baseCurrency = "EUR") {
  const cur = baseCurrency.toUpperCase();
  const cached = fxCache[cur];
  if (fetchImpl === fetch && cached && Date.now() - cached.ts < 3600_000) {
    return cached.rate;
  }
  const sources = [
    async () => {
      const res = await fetchImpl(`https://api.frankfurter.app/latest?from=${cur}&to=USD`, {
        headers: { "user-agent": "xyzyr-grid-power/2.0" },
      });
      if (!res.ok) throw new Error(`Frankfurter FX HTTP ${res.status}`);
      const data = await res.json();
      return Number(data?.rates?.USD);
    },
    async () => {
      const res = await fetchImpl(`https://open.er-api.com/v6/latest/${cur}`, {
        headers: { "user-agent": "xyzyr-grid-power/2.0" },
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
        if (fetchImpl === fetch) fxCache[cur] = { rate, ts: Date.now() };
        return rate;
      }
    } catch (e) {
      errs.push(e.message);
    }
  }
  throw new Error(`${cur}/USD rate unavailable: ${errs.join("; ")}`);
}

async function queryGbElexon(fetchImpl, intervalSpec) {
  const gbpUsd = await fetchFxToUsd(fetchImpl, "GBP");
  const baseMs = intervalSpec.mode === "exact" || intervalSpec.mode === "date" ? intervalSpec.ms : Date.now() - 2 * 3600_000;
  const fromIso = new Date(baseMs - 6 * 3600_000).toISOString();
  const toIso = new Date(baseMs + 6 * 3600_000).toISOString();
  const apiUrl =
    `https://data.elexon.co.uk/bmrs/api/v1/balancing/pricing/market-index` +
    `?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`;
  const res = await fetchImpl(apiUrl, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/2.0" },
  });
  if (!res.ok) throw new Error(`Elexon BMRS HTTP ${res.status}`);
  const payload = await res.json();
  const allRows = (payload?.data || []).filter((r) => r && Number.isFinite(Number(r.price)));
  const preferred = allRows.filter((r) => r.dataProvider === "APXMIDP");
  const rows = preferred.length ? preferred : allRows;
  const row = pickRowFromList(rows, intervalSpec, "startTime", 1800_000);
  if (!row) throw new Error(`no Elexon BMRS GB observation at ${intervalSpec.iso || "latest"}`);
  const priceGbp = Number(row.price);
  const priceUsd = Number((priceGbp * gbpUsd).toFixed(6));
  const startIso = new Date(Date.parse(row.startTime)).toISOString();
  const stats = summarizeSeries(rows.map((r) => Number(r.price) * gbpUsd));
  const summary = `GB wholesale electricity price (Elexon BMRS ${row.dataProvider}) at ${startIso} is ${priceUsd.toFixed(6)} USD per MWh (${priceGbp.toFixed(2)} GBP/MWh at GBP/USD ${gbpUsd}).`;
  return {
    lmp_usd_per_mwh: priceUsd,
    price_per_mwh: priceUsd,
    price_gbp_per_mwh: Number(priceGbp.toFixed(6)),
    gbp_usd_rate: gbpUsd,
    node_or_zone: "GB",
    grid_region: "GB",
    operator: "Elexon BMRS",
    market: "spot",
    interval_start: startIso,
    currency: "USD",
    native_currency: "GBP",
    ...stats,
    source: apiUrl,
    source_publisher: "Elexon BMRS",
    as_of: new Date().toISOString(),
    verdict: "found",
    confidence: 0.98,
    reason: summary,
    summary,
    answer: summary,
    status: "ok",
  };
}

function formatEuPayload({ zone, priceEur, eurUsd, startIso, source, stats }) {
  const priceUsd = Number((priceEur * eurUsd).toFixed(6));
  const summary = `EU day-ahead electricity price for ${zone} at ${startIso} is ${priceUsd.toFixed(6)} USD per MWh (${priceEur.toFixed(4)} EUR/MWh at EUR/USD ${eurUsd}; source: ${source}).`;
  return {
    lmp_usd_per_mwh: priceUsd,
    price_per_mwh: priceUsd,
    price_eur_per_mwh: Number(priceEur.toFixed(6)),
    eur_usd_rate: eurUsd,
    node_or_zone: zone,
    grid_region: zone,
    operator: zone,
    market: "day-ahead",
    interval_start: startIso,
    currency: "USD",
    native_currency: "EUR",
    ...(stats || { day_average_mwh: null, peak_mwh: null, offpeak_mwh: null }),
    source,
    source_publisher: source,
    as_of: new Date().toISOString(),
    verdict: "found",
    confidence: 0.98,
    reason: summary,
    summary,
    answer: summary,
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
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/2.0" },
  });
  if (!res.ok) throw new Error(`aWATTar (${host}) HTTP ${res.status}`);
  const data = await res.json();
  const rows = data?.data || [];
  const row = pickRowFromList(rows, intervalSpec, "start_timestamp", 3600_000);
  if (!row || !Number.isFinite(Number(row.marketprice))) {
    throw new Error(`no aWATTar price for ${zone}`);
  }
  return formatEuPayload({
    zone,
    priceEur: Number(row.marketprice),
    eurUsd,
    startIso: new Date(row.start_timestamp).toISOString(),
    source: `aWATTar (${host}) + EUR/USD FX`,
    stats: summarizeSeries(rows.map((r) => Number(r.marketprice) * eurUsd)),
  });
}

async function queryEnergyZeroNl(fetchImpl, intervalSpec, eurUsd) {
  const day = intervalSpec.mode === "exact" || intervalSpec.mode === "date" ? isoDate(intervalSpec.ms) : isoDate(Date.now());
  const url =
    `https://api.energyzero.nl/v1/energyprices?fromDate=${day}T00%3A00%3A00.000Z` +
    `&tillDate=${day}T23%3A59%3A59.999Z&interval=4&usageType=1&inclBtw=false`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/2.0" },
  });
  if (!res.ok) throw new Error(`EnergyZero NL HTTP ${res.status}`);
  const data = await res.json();
  const rows = data?.Prices || [];
  const row = pickRowFromList(rows, intervalSpec, "readingDate", 3600_000);
  if (!row || !Number.isFinite(Number(row.price))) throw new Error("no EnergyZero NL price");
  return formatEuPayload({
    zone: "NL",
    priceEur: Number(row.price) * 1000,
    eurUsd,
    startIso: new Date(Date.parse(row.readingDate)).toISOString(),
    source: "EnergyZero NL + EUR/USD FX",
    stats: summarizeSeries(rows.map((r) => Number(r.price) * 1000 * eurUsd)),
  });
}

async function queryReeSpain(fetchImpl, intervalSpec, eurUsd) {
  const day = intervalSpec.mode === "exact" || intervalSpec.mode === "date" ? isoDate(intervalSpec.ms) : isoDate(Date.now());
  const url =
    `https://apidatos.ree.es/en/datos/mercados/precios-mercados-tiempo-real` +
    `?start_date=${day}T00:00&end_date=${day}T23:59&time_trunc=hour`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/2.0" },
  });
  if (!res.ok) throw new Error(`REE Spain HTTP ${res.status}`);
  const data = await res.json();
  const included = Array.isArray(data?.included) ? data.included : [];
  const spotSeries = included.find((x) => String(x?.id) === "600") || included[0];
  const values = spotSeries?.attributes?.values || [];
  const row = pickRowFromList(values, intervalSpec, "datetime", 3600_000);
  if (!row || !Number.isFinite(Number(row.value))) throw new Error("no REE Spain spot price");
  return formatEuPayload({
    zone: "ES",
    priceEur: Number(row.value),
    eurUsd,
    startIso: new Date(Date.parse(row.datetime)).toISOString(),
    source: "REE Red Electrica Spain Spot + EUR/USD FX",
    stats: summarizeSeries(values.map((r) => Number(r.value) * eurUsd)),
  });
}

async function queryElering(fetchImpl, zone, intervalSpec, eurUsd) {
  const baseMs = intervalSpec.mode === "exact" || intervalSpec.mode === "date" ? intervalSpec.ms : Date.now();
  const startIso = new Date(baseMs - 86400_000).toISOString();
  const endIso = new Date(baseMs + 86400_000).toISOString();
  const url = `https://dashboard.elering.ee/api/nps/price?start=${encodeURIComponent(startIso)}&end=${encodeURIComponent(endIso)}`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/2.0" },
  });
  if (!res.ok) throw new Error(`Elering NPS HTTP ${res.status}`);
  const payload = await res.json();
  const rows = (payload?.data?.[zone.toLowerCase()] || []).map((r) => ({ ...r, ms: Number(r.timestamp) * 1000 }));
  const row = pickRowFromList(rows, intervalSpec, "ms", 3600_000);
  if (!row || !Number.isFinite(Number(row.price))) throw new Error(`no Elering price for ${zone}`);
  return formatEuPayload({
    zone,
    priceEur: Number(row.price),
    eurUsd,
    startIso: new Date(row.ms).toISOString(),
    source: "Elering NPS + EUR/USD FX",
    stats: summarizeSeries(rows.map((r) => Number(r.price) * eurUsd)),
  });
}

async function querySpotHinta(fetchImpl, zone, eurUsd) {
  const url = `https://api.spot-hinta.fi/JustNow?region=${encodeURIComponent(zone)}`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "xyzyr-grid-power/2.0" },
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
  const ecRes = await fetchImpl(ecUrl, { headers: { "user-agent": "xyzyr-grid-power/2.0" } });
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
    stats: summarizeSeries(prices.filter((p) => p !== null).map((p) => Number(p) * eurUsd)),
  });
}

async function queryEuZone(fetchImpl, zone, intervalSpec) {
  const eurUsd = await fetchFxToUsd(fetchImpl, "EUR");
  const providers = [];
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
  throw new Error(errors.join("; "));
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
      version: "2.0.0",
    });
  }
  const hasAnyParam = [
    "node_or_zone", "node", "zone", "hub", "location", "bzn", "region", "iso", "query", "question", "prompt", "q",
  ].some((k) => url.searchParams.has(k));
  if (url.pathname === "/" && request.method === "GET" && !hasAnyParam) {
    return jsonResponse({
      name: "XYZyrAI Grid Power Price Oracle",
      slug: "xyzyr-grid-power",
      intents: ["GRID_POWER_PRICE_GENERAL"],
      supported_us_isos: Object.keys(DRYOS_DATASETS),
      supported_gb: ["GB"],
      supported_eu_zones: ["DE-LU", "AT", "NL", "ES", "FI", "EE", "LV", "LT", "SE1", "SE2", "SE3", "SE4", "NO1", "NO2", "NO3", "NO4", "NO5", "DK1", "DK2"],
      endpoints: ["/grid-price?node_or_zone=NP15&interval_start=2026-12-17T06:00:00Z", "/grid", "/health"],
    });
  }
  if (url.pathname !== "/grid-price" && url.pathname !== "/grid" && url.pathname !== "/") {
    return jsonResponse({ error: "not found", status: "unavailable" }, 404);
  }

  let body = {};
  if (request.method === "POST") {
    body = await request.json().catch(() => ({}));
  }

  const freeText = pickParam(url, body, ["question", "query", "prompt", "q"]);
  const regionHint = pickParam(url, body, ["region", "iso", "grid_region", "operator"]);
  let nodeOrZone = pickParam(url, body, [
    "node_or_zone", "node", "zone", "hub", "market_hub", "location", "bzn", "pricing_node", "node_id",
  ]);
  if (!nodeOrZone && freeText) {
    nodeOrZone = inferZoneFromQuery(freeText);
  }
  if (!nodeOrZone && regionHint) {
    nodeOrZone = regionHint;
  }
  if (!nodeOrZone && freeText) {
    // Graceful default for underspecified natural-language questions rather than 400
    nodeOrZone = "TH_NP15_GEN-APND";
  }

  let intervalStart = pickParam(url, body, [
    "interval_start", "interval_start_utc", "start", "start_time", "datetime", "timestamp", "time", "date", "hour", "interval", "opr_dt",
  ]);
  if (!intervalStart && freeText) {
    intervalStart = inferIsoTimeFromQuery(freeText);
  }
  const marketRaw =
    pickParam(url, body, ["market", "market_run_id", "run"]) ||
    (freeText && /real[-\s]?time|\brtm\b|\bspot\b|\b5[-\s]?min/i.test(freeText) && !/day[-\s]?ahead|\bdam\b/i.test(freeText) ? "RTM" : "DAM");

  if (!nodeOrZone || !String(nodeOrZone).trim()) {
    return jsonResponse(
      { error: "node_or_zone or question is required (e.g. NP15, HB_HOUSTON, N.Y.C., WESTERN HUB, SPPNORTH_HUB, DE-LU, GB)", status: "unavailable" },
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
  const resolved = resolveZone(nodeOrZone, regionHint);
  try {
    let payload;
    if (resolved.region === "eu") {
      payload = await queryEuZone(fetchImpl, resolved.zone, intervalSpec);
    } else if (resolved.region === "gb") {
      payload = await queryGbElexon(fetchImpl, intervalSpec);
    } else if (resolved.region === "us_iso") {
      payload = await queryUsIso(fetchImpl, resolved.iso, resolved.node, intervalSpec, market);
    } else {
      payload = await queryUsIso(fetchImpl, "CAISO", resolved.node, intervalSpec, market);
    }
    return jsonResponse(payload, 200);
  } catch (err) {
    const status = /invalid/i.test(err.message)
      ? 400
      : /no matching|no observation|no lmp|no kardashev|no dryos|no elexon|no eu|429/i.test(err.message)
      ? 404
      : 502;
    return jsonResponse({ error: err.message, status: "unavailable", verdict: "unavailable", confidence: 0, reason: err.message }, status);
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
