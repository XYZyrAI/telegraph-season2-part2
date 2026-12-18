/**
 * xyzyr-usgs-sensor — Publisher-Backed Sensor Telemetry Miner (SENSOR_TELEMETRY_VERIFY_GENERAL)
 * Supports:
 *   1. USGS Instantaneous Water Telemetry (streamflow 00060, gage height 00065, water temp 00010)
 *   2. NOAA/NWS Station Observations (api.weather.gov/stations/{id}/observations/latest)
 *   3. NOAA NDBC Buoy Real-Time Data (www.ndbc.noaa.gov/data/realtime2/{id}.txt)
 */

const USGS_PARAM_MAP = {
  streamflow: "00060",
  discharge: "00060",
  flow: "00060",
  "00060": "00060",
  "gage height": "00065",
  "gauge height": "00065",
  stage: "00065",
  "00065": "00065",
  "water temp": "00010",
  "water temperature": "00010",
  temperature: "00010",
  "00010": "00010",
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=60",
    },
  });
}

export function classifySensor(rawSensor) {
  const s = String(rawSensor || "").trim();
  const upper = s.toUpperCase();
  const usgsMatch = s.match(/(?:USGS\s*(?:SITE)?\s*)?(\d{8,15})/i);
  if (upper.includes("USGS") || /^\d{8,15}$/.test(s)) {
    if (!usgsMatch) throw new Error(`invalid USGS site identifier "${s}"`);
    return { provider: "usgs", id: usgsMatch[1] };
  }
  const ndbcMatch = s.match(/(?:NDBC|BUOY)\s*(?:STATION)?\s*([A-Z0-9]{4,7})/i);
  if (upper.includes("NDBC") || upper.includes("BUOY") || /^\d{5}$/.test(s)) {
    const id = ndbcMatch ? ndbcMatch[1].toUpperCase() : s.toUpperCase();
    return { provider: "ndbc", id };
  }
  const nwsMatch = s.match(/(?:NWS|METAR|STATION)\s*([A-Z0-9]{3,5})/i);
  if (upper.includes("NWS") || upper.includes("METAR") || /^K[A-Z]{3}$/.test(upper) || /^P[A-Z]{3}$/.test(upper)) {
    const id = nwsMatch ? nwsMatch[1].toUpperCase() : upper;
    return { provider: "nws", id };
  }
  throw new Error(`unsupported sensor "${s}"; specify USGS site (e.g. 01646500), NWS station (e.g. KJFK), or NDBC buoy (e.g. 41029)`);
}

function resolveUsgsParam(metricRaw) {
  const m = String(metricRaw || "streamflow").trim().toLowerCase();
  for (const [key, code] of Object.entries(USGS_PARAM_MAP)) {
    if (m === key || m.includes(key)) return code;
  }
  return "00060";
}

const USGS_OGC_METRIC = {
  "00060": "Discharge, cubic feet per second",
  "00065": "Gage height, feet",
  "00010": "Temperature, water, degrees Celsius",
};

function decodeHtmlEntities(s) {
  return String(s || "")
    .replace(/&#179;/g, "³")
    .replace(/&#176;|&deg;/g, "°")
    .replace(/&amp;/g, "&");
}

async function fetchWithRetry(fetchImpl, url, opts, retries = 1, timeoutMs = 5000) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const merged = { ...opts, signal: opts?.signal ?? AbortSignal.timeout(timeoutMs) };
      const res = await fetchImpl(url, merged);
      if (res.status < 500 || i === retries) return res;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (e) {
      lastErr = e;
      if (i === retries) throw lastErr;
    }
  }
  throw lastErr;
}

function parseUsgsPayload(data, siteId, paramCd, metricRaw) {
  const feat = data?.features?.[0]?.properties;
  if (feat && feat.value !== undefined && feat.value !== null && feat.value !== "-999999") {
    const val = Number(feat.value);
    if (!Number.isFinite(val)) throw new Error("non-numeric USGS OGC reading");
    return {
      sensor: `USGS ${siteId}`,
      metric: USGS_OGC_METRIC[paramCd] || metricRaw,
      value: val,
      unit: feat.unit_of_measure || "unknown",
      observed_at: new Date(feat.time).toISOString(),
      approval_status: feat.approval_status || null,
      source: "USGS Water Data OGC API",
      ok: true,
    };
  }
  const series = data?.value?.timeSeries?.[0];
  const latest = series?.values?.[0]?.value?.[0];
  if (!series || !latest || latest.value === undefined || latest.value === "-999999") {
    throw new Error(`no live USGS observation for site ${siteId} param ${paramCd}`);
  }
  const val = Number(latest.value);
  if (!Number.isFinite(val)) throw new Error("non-numeric USGS reading");
  return {
    sensor: `USGS ${siteId} (${series.sourceInfo?.siteName || siteId})`,
    metric: decodeHtmlEntities(series.variable?.variableName || metricRaw),
    value: val,
    unit: series.variable?.unit?.unitCode || "unknown",
    observed_at: new Date(latest.dateTime).toISOString(),
    qualifiers: latest.qualifiers || [],
    source: "USGS NWIS Instantaneous Values",
    ok: true,
  };
}

async function queryUsgs(fetchImpl, siteId, metricRaw) {
  const paramCd = resolveUsgsParam(metricRaw);
  const headers = { accept: "application/json", "user-agent": "xyzyr-usgs-sensor/1.0" };
  const ogcUrl = `https://api.waterdata.usgs.gov/ogcapi/v1/collections/latest-continuous/items?monitoring_location_id=USGS-${encodeURIComponent(siteId)}&parameter_code=${paramCd}&f=json`;
  const nwisUrl = `https://waterservices.usgs.gov/nwis/iv/?format=json&sites=${encodeURIComponent(siteId)}&parameterCd=${paramCd}`;

  let lastErr;
  for (const url of [ogcUrl, nwisUrl]) {
    try {
      const res = await fetchWithRetry(fetchImpl, url, { headers }, 0, 5000);
      if (!res.ok) throw new Error(`USGS HTTP ${res.status}`);
      return parseUsgsPayload(await res.json(), siteId, paramCd, metricRaw);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error(`no live USGS observation for site ${siteId}`);
}

function parseMetar(stationId, rawText, metricRaw) {
  const lines = String(rawText || "").trim().split(/\r?\n/);
  if (lines.length < 2) throw new Error(`invalid NOAA METAR for ${stationId}`);
  const stampMatch = lines[0].match(/(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})/);
  const observedAt = stampMatch
    ? `${stampMatch[1]}-${stampMatch[2]}-${stampMatch[3]}T${stampMatch[4]}:${stampMatch[5]}:00Z`
    : new Date().toISOString();
  const body = lines.slice(1).join(" ");
  const m = String(metricRaw || "temperature").toLowerCase();

  if (m.includes("wind")) {
    const wm = body.match(/\b(?:\d{3}|VRB)(\d{2,3})(?:G\d{2,3})?KT\b/);
    if (!wm) throw new Error(`METAR wind unavailable for ${stationId}`);
    return { sensor: `NWS ${stationId}`, metric: "windSpeed", value: Number(wm[1]), unit: "kt", observed_at: observedAt, source: "NOAA NWS METAR", ok: true };
  }
  if (m.includes("pressure") || m.includes("baro")) {
    const slp = body.match(/\bSLP(\d{3})\b/);
    if (slp) {
      const n = Number(slp[1]);
      const hpa = Number((n < 500 ? 1000 + n / 10 : 900 + n / 10).toFixed(1));
      return { sensor: `NWS ${stationId}`, metric: "barometricPressure", value: hpa, unit: "hPa", observed_at: observedAt, source: "NOAA NWS METAR", ok: true };
    }
    const alt = body.match(/\bA(\d{4})\b/);
    if (alt) {
      return { sensor: `NWS ${stationId}`, metric: "barometricPressure", value: Number((Number(alt[1]) / 100).toFixed(2)), unit: "inHg", observed_at: observedAt, source: "NOAA NWS METAR", ok: true };
    }
    throw new Error(`METAR pressure unavailable for ${stationId}`);
  }
  const tGroup = body.match(/\bRMK\b.*?\bT([01])(\d{3})/);
  if (tGroup) {
    const val = (tGroup[1] === "1" ? -1 : 1) * (Number(tGroup[2]) / 10);
    return { sensor: `NWS ${stationId}`, metric: "temperature", value: Number(val.toFixed(1)), unit: "degC", observed_at: observedAt, source: "NOAA NWS METAR", ok: true };
  }
  const pair = body.match(/\b(M?\d{2})\/(M?\d{2})\b/);
  if (pair) {
    const rawT = pair[1];
    const val = rawT.startsWith("M") ? -Number(rawT.slice(1)) : Number(rawT);
    return { sensor: `NWS ${stationId}`, metric: "temperature", value: val, unit: "degC", observed_at: observedAt, source: "NOAA NWS METAR", ok: true };
  }
  throw new Error(`METAR temperature unavailable for ${stationId}`);
}

async function queryNws(fetchImpl, stationId, metricRaw) {
  const apiUrl = `https://api.weather.gov/stations/${encodeURIComponent(stationId)}/observations/latest`;
  try {
    const res = await fetchWithRetry(fetchImpl, apiUrl, {
      headers: { accept: "application/geo+json", "user-agent": "(xyzyr-usgs-sensor, contact@xyzyr.invalid)" },
    }, 0, 5000);
    if (res.status === 404) throw new Error(`NWS station ${stationId} not found`);
    if (!res.ok) throw new Error(`NWS API HTTP ${res.status}`);
    const data = await res.json();
    const p = data?.properties || {};
    const m = String(metricRaw || "temperature").toLowerCase();

    let picked = null;
    if (m.includes("wind")) picked = { name: "windSpeed", obs: p.windSpeed, fallbackUnit: "km/h" };
    else if (m.includes("pressure") || m.includes("baro")) picked = { name: "barometricPressure", obs: p.barometricPressure, fallbackUnit: "Pa" };
    else if (m.includes("humid")) picked = { name: "relativeHumidity", obs: p.relativeHumidity, fallbackUnit: "%" };
    else picked = { name: "temperature", obs: p.temperature, fallbackUnit: "degC" };

    const val = picked.obs?.value;
    if (val === null || val === undefined || !Number.isFinite(Number(val))) {
      throw new Error(`NWS station ${stationId} has null value for ${picked.name}`);
    }
    return {
      sensor: `NWS ${stationId}`,
      metric: picked.name,
      value: Number(val),
      unit: (picked.obs?.unitCode || picked.fallbackUnit).replace(/^wmoUnit:/, ""),
      observed_at: p.timestamp,
      source: "NOAA National Weather Service API",
      ok: true,
    };
  } catch (apiErr) {
    if (/not found/i.test(apiErr.message)) throw apiErr;
    const metarUrl = `https://tgftp.nws.noaa.gov/data/observations/metar/stations/${encodeURIComponent(stationId)}.TXT`;
    const mRes = await fetchWithRetry(fetchImpl, metarUrl, { headers: { "user-agent": "xyzyr-usgs-sensor/1.0" } }, 0, 5000);
    if (mRes.status === 404) throw new Error(`NWS station ${stationId} not found`);
    if (!mRes.ok) throw apiErr;
    return parseMetar(stationId, await mRes.text(), metricRaw);
  }
}

async function queryNdbc(fetchImpl, buoyId, metricRaw) {
  const url = `https://www.ndbc.noaa.gov/data/realtime2/${encodeURIComponent(buoyId)}.txt`;
  const res = await fetchImpl(url, { headers: { "user-agent": "xyzyr-usgs-sensor/1.0" } });
  if (res.status === 404) throw new Error(`NOAA NDBC buoy ${buoyId} not found`);
  if (!res.ok) throw new Error(`NOAA NDBC HTTP ${res.status}`);
  const lines = (await res.text()).trim().split(/\r?\n/);
  if (lines.length < 3) throw new Error(`NOAA NDBC buoy ${buoyId} has no observations`);
  const cols = lines[0].replace(/^#/, "").trim().split(/\s+/);
  const units = lines[1].replace(/^#/, "").trim().split(/\s+/);
  const vals = lines[2].trim().split(/\s+/);
  const m = String(metricRaw || "water temperature").toLowerCase();

  let colName = "WTMP";
  if (m.includes("air") || m.includes("atmp")) colName = "ATMP";
  else if (m.includes("wave")) colName = "WVHT";
  else if (m.includes("wind")) colName = "WSPD";
  else if (m.includes("pres")) colName = "PRES";

  const idx = cols.indexOf(colName);
  if (idx < 0 || vals[idx] === "MM" || !Number.isFinite(Number(vals[idx]))) {
    throw new Error(`NOAA NDBC buoy ${buoyId} missing reading for ${colName}`);
  }
  const iso = `${vals[0]}-${vals[1]}-${vals[2]}T${vals[3]}:${vals[4]}:00Z`;
  return {
    sensor: `NOAA NDBC ${buoyId}`,
    metric: colName,
    value: Number(vals[idx]),
    unit: units[idx] || "unknown",
    observed_at: iso,
    source: "NOAA NDBC Realtime2",
    ok: true,
  };
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "xyzyr-usgs-sensor",
      intents: ["SENSOR_TELEMETRY_VERIFY_GENERAL"],
      version: "1.0.0",
    });
  }
  if (url.pathname === "/" && request.method === "GET" && !url.searchParams.has("sensor")) {
    return jsonResponse({
      name: "XYZyrAI Environmental Sensor Telemetry Oracle",
      slug: "xyzyr-usgs-sensor",
      intents: ["SENSOR_TELEMETRY_VERIFY_GENERAL"],
      endpoints: ["/sensor?sensor=USGS+01646500&metric=streamflow", "/health"],
      sources: ["USGS NWIS", "NOAA NWS", "NOAA NDBC"],
    });
  }
  if (url.pathname !== "/sensor" && url.pathname !== "/") {
    return jsonResponse({ error: "not found" }, 404);
  }

  let sensor = url.searchParams.get("sensor");
  let metric = url.searchParams.get("metric") || "streamflow";
  if (request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    sensor = body?.sensor ?? sensor;
    metric = body?.metric ?? metric;
  }

  if (!sensor || !String(sensor).trim()) {
    return jsonResponse({ error: "sensor is required (e.g. USGS 01646500, NWS KJFK, NDBC 41029)" }, 400);
  }

  let target;
  try {
    target = classifySensor(sensor);
  } catch (err) {
    return jsonResponse({ error: err.message }, 400);
  }

  try {
    let result;
    if (target.provider === "usgs") result = await queryUsgs(fetchImpl, target.id, metric);
    else if (target.provider === "nws") result = await queryNws(fetchImpl, target.id, metric);
    else result = await queryNdbc(fetchImpl, target.id, metric);
    return jsonResponse(result, 200);
  } catch (err) {
    const status = /not found|missing|no live/i.test(err.message) ? 404 : 502;
    return jsonResponse({ error: err.message, ok: false }, status);
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
