/**
 * xyzyr-usgs-sensor — Publisher-Backed Sensor Telemetry Miner (SENSOR_TELEMETRY_VERIFY_GENERAL)
 * Keyless live environmental/hydrological/coastal/IoT telemetry verifier supporting:
 *   1. USGS Water Data OGC API & NWIS (streamflow 00060, gage height/water level 00065,
 *      water temp 00010, precipitation 00045, dissolved oxygen 00300, pH 00400, turbidity 63680)
 *   2. NOAA/NWS Station Observations & Global ICAO METAR fallback (api.weather.gov + tgftp.nws.noaa.gov)
 *   3. NOAA NDBC Buoy Real-Time Data (scans past MM rows for latest valid reading)
 *   4. NOAA CO-OPS Tides & Currents (water level, air/water temp, wind, pressure)
 *   5. Sensor.Community (PM2.5, PM10, temperature, humidity, pressure)
 *   6. German WSV PEGELONLINE (river water level)
 *   7. USGS Earthquake GeoJSON feed (latest seismic event / magnitude)
 *   8. Open-Meteo (lat,lon coordinates or station fallback)
 *   9. Deterministic inline telemetry verification (mean, median, stddev, min, max,
 *      out-of-bounds breach count, z-score outliers, stuck-sensor flatline detection)
 */

const USGS_PARAM_ENTRIES = [
  { re: /\b(?:water\s*temp(?:erature)?|00010)\b/i, code: "00010", name: "Temperature, water, degrees Celsius" },
  { re: /\b(?:gage\s*height|gauge\s*height|water\s*level|stage|river\s*height|00065)\b/i, code: "00065", name: "Gage height, feet" },
  { re: /\b(?:stream\s*flow|discharge|flow(?:\s*rate)?|cfs|00060)\b/i, code: "00060", name: "Discharge, cubic feet per second" },
  { re: /\b(?:precip(?:itation)?|rain(?:fall)?|00045)\b/i, code: "00045", name: "Precipitation, total, inches" },
  { re: /\b(?:dissolved\s*oxygen|oxygen|do\b|00300)\b/i, code: "00300", name: "Dissolved oxygen, mg/L" },
  { re: /\b(?:ph|00400)\b/i, code: "00400", name: "pH, standard units" },
  { re: /\b(?:turbidity|63680)\b/i, code: "63680", name: "Turbidity, FNU" },
  { re: /\b(?:conductance|conductivity|00095)\b/i, code: "00095", name: "Specific conductance, uS/cm" },
  { re: /\b(?:temp(?:erature)?)\b/i, code: "00010", name: "Temperature, water, degrees Celsius" },
];

const USGS_OGC_METRIC = {
  "00060": "Discharge, cubic feet per second",
  "00065": "Gage height, feet",
  "00010": "Temperature, water, degrees Celsius",
  "00045": "Precipitation, total, inches",
  "00300": "Dissolved oxygen, mg/L",
  "00400": "pH, standard units",
  "63680": "Turbidity, FNU",
  "00095": "Specific conductance, uS/cm",
};

const NOISE_WORDS = /\b(?:NOAA|NWS|METAR|ICAO|ASOS|NDBC|BUOY|CO-?OPS|USGS|SENSOR\.?COMMUNITY|AIRROHR|PEGELONLINE|PEGEL|STATION|SITE|GAUGE|GAGE|SENSOR|DEVICE|ID|NO|NUMBER|AIRPORT|MARINE)\b/gi;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=60",
    },
  });
}

function finalizeResult(obj) {
  const valueStr = obj.value !== null && obj.value !== undefined ? `${obj.value}${obj.unit ? " " + obj.unit : ""}` : "unavailable";
  const observedStr = obj.observed_at ? ` at ${obj.observed_at}` : "";
  const summary = obj.summary || `${obj.sensor}: ${obj.metric} = ${valueStr}${observedStr} (${obj.source}).`;
  return {
    ...obj,
    verdict: obj.verdict || (obj.ok ? "live_ok" : "insufficient_data"),
    confidence: obj.confidence ?? (obj.ok ? 0.96 : 0.3),
    summary,
    reason: obj.reason || summary,
    answer: obj.answer || summary,
    as_of: new Date().toISOString(),
  };
}

export function classifySensor(rawSensor) {
  const s = String(rawSensor || "").trim();
  const upper = s.toUpperCase();

  // 1. Coordinate pair -> Open-Meteo
  const coord = s.match(/(-?\d{1,2}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)/);
  if (coord && Math.abs(Number(coord[1])) <= 90 && Math.abs(Number(coord[2])) <= 180) {
    return { provider: "open-meteo", id: `${coord[1]},${coord[2]}`, lat: Number(coord[1]), lon: Number(coord[2]) };
  }

  // 2. USGS earthquake feed
  if (/\b(?:EARTHQUAKE|QUAKE|SEISMIC|USGS\s+EVENT)\b/i.test(s)) {
    return { provider: "usgs-quake", id: "latest" };
  }

  // 3. Sensor.Community (airrohr / luftdaten)
  if (/\b(?:SENSOR\.?COMMUNITY|AIRROHR|LUFTDATEN)\b/i.test(s)) {
    const cleaned = s.replace(NOISE_WORDS, " ").trim();
    const idm = cleaned.match(/(\d{1,7})/);
    if (idm) return { provider: "sensorcommunity", id: idm[1] };
  }

  // 4. NOAA CO-OPS tide/coastal stations (explicitly named or 7-digit ID)
  if (/\b(?:CO-?OPS|TIDES?\s*(?:AND\s*CURRENTS)?|NOS)\b/i.test(s)) {
    const cleaned = s.replace(NOISE_WORDS, " ").trim();
    const idm = cleaned.match(/(\d{7})/);
    if (idm) return { provider: "coops", id: idm[1] };
  }

  // 5. German WSV PEGELONLINE
  if (/\b(?:PEGELONLINE|PEGEL|WSV)\b/i.test(s)) {
    const cleaned = s.replace(NOISE_WORDS, " ").replace(/[:#]/g, " ").trim();
    const idm = cleaned.match(/([A-Z0-9-]{3,36})/i);
    if (idm) return { provider: "pegelonline", id: idm[1].toUpperCase() };
  }

  // 6. USGS hydrological sites (8-15 digits)
  if (upper.includes("USGS") || /^\d{8,15}$/.test(s)) {
    const cleaned = s.replace(NOISE_WORDS, " ").replace(/[:#]/g, " ").trim();
    const usgsMatch = cleaned.match(/(\d{8,15})/);
    if (usgsMatch) return { provider: "usgs", id: usgsMatch[1] };
    throw new Error(`invalid USGS site identifier "${s}"`);
  }

  // 7. NOAA NDBC buoys (5-char numeric or alphanumeric buoy ID)
  if (upper.includes("NDBC") || upper.includes("BUOY") || /^\d{5}$/.test(s)) {
    const cleaned = s.replace(NOISE_WORDS, " ").replace(/[:#]/g, " ").trim();
    const ndbcMatch = cleaned.match(/\b([A-Z0-9]{5})\b/i) || cleaned.match(/\b([A-Z0-9]{4,7})\b/i);
    const id = ndbcMatch ? ndbcMatch[1].toUpperCase() : s.toUpperCase();
    return { provider: "ndbc", id };
  }

  // 8. 7-digit bare ID -> CO-OPS tide station
  if (/^\d{7}$/.test(s)) {
    return { provider: "coops", id: s };
  }

  // 9. NWS / METAR / ICAO airport stations (supports "NWS station KSEA", "EGLL", "LFPG", etc.)
  if (/\b(?:NWS|NOAA|METAR|ICAO|ASOS)\b/i.test(s)) {
    const cleaned = s.replace(NOISE_WORDS, " ").replace(/[:#\-]/g, " ").trim();
    const icao = cleaned.match(/\b([A-Z][A-Z0-9]{3})\b/i) || cleaned.match(/\b([A-Z0-9]{3,5})\b/i);
    if (icao) return { provider: "nws", id: icao[1].toUpperCase() };
  }
  if (/^[A-Z]{4}$/.test(upper)) {
    return { provider: "nws", id: upper };
  }

  throw new Error(`unsupported sensor "${s}"; specify USGS site (e.g. 01646500), NWS/ICAO station (e.g. KJFK, EGLL), NDBC buoy (e.g. 41029), CO-OPS station (e.g. 8518750), Sensor.Community ID, or lat,lon`);
}

function extractSensorFromText(text) {
  const s = String(text || "");
  if (!s) return null;
  const patterns = [
    /\b(USGS[\s:-]*(?:SITE|GAUGE|GAGE)?[\s:#-]*\d{8,15})\b/i,
    /\b(NOAA\s+NDBC[\s:-]*(?:STATION|BUOY)?[\s:#-]*[A-Z0-9]{5})\b/i,
    /\b((?:NDBC|BUOY)[\s:-]*(?:STATION)?[\s:#-]*[A-Z0-9]{5})\b/i,
    /\b((?:CO-?OPS|TIDE)[\s:-]*(?:STATION)?[\s:#-]*\d{7})\b/i,
    /\b((?:SENSOR\.?COMMUNITY|AIRROHR|LUFTDATEN)[\s:-]*(?:SENSOR)?[\s:#-]*\d{1,7})\b/i,
    /\b((?:PEGELONLINE|PEGEL)[\s:-]*(?:STATION)?[\s:#-]*[A-Z0-9-]{3,24})\b/i,
    /\b((?:NWS|METAR|ICAO|ASOS)[\s:-]*(?:STATION|AIRPORT)?[\s:#-]*[A-Z][A-Z0-9]{3})\b/i,
    /\b(-?\d{1,2}\.\d{2,}\s*,\s*-?\d{1,3}\.\d{2,})\b/,
    /\b(\d{8,15})\b/,
    /\b(K[A-Z]{3}|P[A-Z]{3}|EG[A-Z]{2}|LF[A-Z]{2}|ED[A-Z]{2}|RJ[A-Z]{2}|CY[A-Z]{2})\b/,
    /\b(EARTHQUAKE|SEISMIC|QUAKE)\b/i,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) return m[1];
  }
  return null;
}

function resolveUsgsParam(metricRaw) {
  const m = String(metricRaw || "streamflow").trim();
  const explicit = m.match(/\b(00\d{3}|63\d{3}|72\d{3})\b/);
  if (explicit && USGS_OGC_METRIC[explicit[1]]) return explicit[1];
  for (const entry of USGS_PARAM_ENTRIES) {
    if (entry.re.test(m)) return entry.code;
  }
  return "00060";
}

function decodeHtmlEntities(s) {
  return String(s || "")
    .replace(/&#179;/g, "³")
    .replace(/&#176;|&deg;/g, "°")
    .replace(/&amp;/g, "&");
}

async function fetchWithRetry(fetchImpl, url, opts = {}, retries = 1, timeoutMs = 5000) {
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
  if (feat && feat.value !== undefined && feat.value !== null && String(feat.value) !== "-999999") {
    const val = Number(feat.value);
    if (!Number.isFinite(val)) throw new Error("non-numeric USGS OGC reading");
    return finalizeResult({
      sensor: `USGS ${siteId}`,
      metric: USGS_OGC_METRIC[paramCd] || metricRaw,
      value: val,
      unit: feat.unit_of_measure || "unknown",
      observed_at: new Date(feat.time).toISOString(),
      approval_status: feat.approval_status || null,
      source: "USGS Water Data OGC API",
      ok: true,
    });
  }
  const seriesList = data?.value?.timeSeries || [];
  for (const series of seriesList) {
    const latest = series?.values?.[0]?.value?.[0];
    if (!latest || latest.value === undefined || String(latest.value) === "-999999") continue;
    const val = Number(latest.value);
    if (!Number.isFinite(val)) continue;
    return finalizeResult({
      sensor: `USGS ${siteId} (${series.sourceInfo?.siteName || siteId})`,
      metric: decodeHtmlEntities(series.variable?.variableName || metricRaw),
      value: val,
      unit: series.variable?.unit?.unitCode || "unknown",
      observed_at: new Date(latest.dateTime).toISOString(),
      qualifiers: latest.qualifiers || [],
      source: "USGS NWIS Instantaneous Values",
      ok: true,
    });
  }
  throw new Error(`no live USGS observation for site ${siteId} param ${paramCd}`);
}

async function queryUsgs(fetchImpl, siteId, metricRaw) {
  const paramCd = resolveUsgsParam(metricRaw);
  const headers = { accept: "application/json", "user-agent": "xyzyr-usgs-sensor/2.0" };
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
  // Fallback: fetch any of the main hydrological parameters if the requested one isn't installed at this site
  try {
    const anyUrl = `https://waterservices.usgs.gov/nwis/iv/?format=json&sites=${encodeURIComponent(siteId)}&parameterCd=00060,00065,00010`;
    const res = await fetchWithRetry(fetchImpl, anyUrl, { headers }, 0, 5000);
    if (res.ok) return parseUsgsPayload(await res.json(), siteId, paramCd, metricRaw);
  } catch {
    // ignore fallback error
  }
  throw lastErr || new Error(`no live USGS observation for site ${siteId}`);
}

function parseMetar(stationId, rawText, metricRaw, sourceLabel = "NOAA NWS METAR") {
  const lines = String(rawText || "").trim().split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) throw new Error(`invalid METAR for ${stationId}`);
  const stampMatch = lines[0].match(/(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})/);
  const body = lines.length >= 2 && stampMatch ? lines.slice(1).join(" ") : lines.join(" ");
  let observedAt = null;
  if (stampMatch) {
    observedAt = `${stampMatch[1]}-${stampMatch[2]}-${stampMatch[3]}T${stampMatch[4]}:${stampMatch[5]}:00Z`;
  } else {
    const dm = body.match(/\b(\d{2})(\d{2})(\d{2})Z\b/);
    if (dm) {
      const now = new Date();
      observedAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), Number(dm[1]), Number(dm[2]), Number(dm[3]))).toISOString();
    } else {
      observedAt = new Date().toISOString();
    }
  }
  const m = String(metricRaw || "temperature").toLowerCase();

  if (m.includes("wind")) {
    const wm = body.match(/\b(?:\d{3}|VRB)(\d{2,3})(?:G\d{2,3})?KT\b/);
    if (wm) {
      return finalizeResult({ sensor: `METAR ${stationId}`, metric: "windSpeed", value: Number(wm[1]), unit: "kt", observed_at: observedAt, source: sourceLabel, ok: true });
    }
  }
  if (m.includes("pressure") || m.includes("baro") || m.includes("qnh")) {
    const qnh = body.match(/\bQ(\d{4})\b/);
    if (qnh) {
      return finalizeResult({ sensor: `METAR ${stationId}`, metric: "barometricPressure", value: Number(qnh[1]), unit: "hPa", observed_at: observedAt, source: sourceLabel, ok: true });
    }
    const slp = body.match(/\bSLP(\d{3})\b/);
    if (slp) {
      const n = Number(slp[1]);
      const hpa = Number((n < 500 ? 1000 + n / 10 : 900 + n / 10).toFixed(1));
      return finalizeResult({ sensor: `METAR ${stationId}`, metric: "barometricPressure", value: hpa, unit: "hPa", observed_at: observedAt, source: sourceLabel, ok: true });
    }
    const alt = body.match(/\bA(\d{4})\b/);
    if (alt) {
      return finalizeResult({ sensor: `METAR ${stationId}`, metric: "barometricPressure", value: Number((Number(alt[1]) / 100).toFixed(2)), unit: "inHg", observed_at: observedAt, source: sourceLabel, ok: true });
    }
  }
  const tGroup = body.match(/\bRMK\b.*?\bT([01])(\d{3})/);
  if (tGroup) {
    const val = (tGroup[1] === "1" ? -1 : 1) * (Number(tGroup[2]) / 10);
    return finalizeResult({ sensor: `METAR ${stationId}`, metric: "temperature", value: Number(val.toFixed(1)), unit: "degC", observed_at: observedAt, source: sourceLabel, ok: true });
  }
  const pair = body.match(/\b(M?\d{2})\/(M?\d{2})\b/);
  if (pair) {
    const rawT = pair[1];
    const val = rawT.startsWith("M") ? -Number(rawT.slice(1)) : Number(rawT);
    return finalizeResult({ sensor: `METAR ${stationId}`, metric: "temperature", value: val, unit: "degC", observed_at: observedAt, source: sourceLabel, ok: true });
  }
  throw new Error(`METAR observation unavailable for ${stationId}`);
}

function parseAviationWeatherJson(stationId, arr, metricRaw) {
  const rec = Array.isArray(arr) ? arr[0] : null;
  if (!rec) throw new Error(`no AviationWeather METAR for ${stationId}`);
  const observedAt = rec.reportTime || (rec.obsTime ? new Date(rec.obsTime * 1000).toISOString() : new Date().toISOString());
  const m = String(metricRaw || "temperature").toLowerCase();
  if (m.includes("wind") && Number.isFinite(Number(rec.wspd))) {
    return finalizeResult({ sensor: `METAR ${stationId}`, metric: "windSpeed", value: Number(rec.wspd), unit: "kt", observed_at: observedAt, source: "NOAA AviationWeather.gov METAR API", ok: true });
  }
  if ((m.includes("pressure") || m.includes("baro") || m.includes("qnh")) && Number.isFinite(Number(rec.altim))) {
    return finalizeResult({ sensor: `METAR ${stationId}`, metric: "barometricPressure", value: Number(rec.altim), unit: "hPa", observed_at: observedAt, source: "NOAA AviationWeather.gov METAR API", ok: true });
  }
  if (m.includes("dew") && Number.isFinite(Number(rec.dewp))) {
    return finalizeResult({ sensor: `METAR ${stationId}`, metric: "dewpoint", value: Number(rec.dewp), unit: "degC", observed_at: observedAt, source: "NOAA AviationWeather.gov METAR API", ok: true });
  }
  if (rec.temp !== undefined && rec.temp !== null && Number.isFinite(Number(rec.temp))) {
    return finalizeResult({ sensor: `METAR ${stationId}`, metric: "temperature", value: Number(rec.temp), unit: "degC", observed_at: observedAt, source: "NOAA AviationWeather.gov METAR API", ok: true });
  }
  if (rec.rawOb) return parseMetar(stationId, rec.rawOb, metricRaw, "NOAA AviationWeather.gov METAR API");
  throw new Error(`AviationWeather METAR missing ${metricRaw} for ${stationId}`);
}

async function queryNws(fetchImpl, stationId, metricRaw) {
  const isUs = /^[KP][A-Z0-9]{3}$/.test(stationId);
  if (isUs) {
    const apiUrl = `https://api.weather.gov/stations/${encodeURIComponent(stationId)}/observations/latest`;
    try {
      const res = await fetchWithRetry(fetchImpl, apiUrl, {
        headers: { accept: "application/geo+json", "user-agent": "(xyzyr-usgs-sensor, contact@xyzyr.invalid)" },
      }, 0, 5000);
      if (res.ok) {
        const data = await res.json();
        const p = data?.properties || {};
        const m = String(metricRaw || "temperature").toLowerCase();

        let picked = null;
        if (m.includes("wind")) picked = { name: "windSpeed", obs: p.windSpeed, fallbackUnit: "km/h" };
        else if (m.includes("pressure") || m.includes("baro")) picked = { name: "barometricPressure", obs: p.barometricPressure, fallbackUnit: "Pa" };
        else if (m.includes("humid")) picked = { name: "relativeHumidity", obs: p.relativeHumidity, fallbackUnit: "%" };
        else if (m.includes("dew")) picked = { name: "dewpoint", obs: p.dewpoint, fallbackUnit: "degC" };
        else picked = { name: "temperature", obs: p.temperature, fallbackUnit: "degC" };

        const val = picked.obs?.value;
        if (val !== null && val !== undefined && Number.isFinite(Number(val))) {
          return finalizeResult({
            sensor: `NWS ${stationId}`,
            metric: picked.name,
            value: Number(val),
            unit: (picked.obs?.unitCode || picked.fallbackUnit).replace(/^wmoUnit:/, ""),
            observed_at: p.timestamp,
            source: "NOAA National Weather Service API",
            ok: true,
          });
        }
      }
    } catch {
      // Fall through to METAR sources
    }
  }

  let lastErr;
  // 1. AviationWeather.gov JSON API (fast, CF-friendly, global ICAO)
  try {
    const awUrl = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(stationId)}&format=json`;
    const awRes = await fetchWithRetry(fetchImpl, awUrl, { headers: { accept: "application/json", "user-agent": "xyzyr-usgs-sensor/2.0" } }, 0, 5000);
    if (awRes.ok) {
      const txt = await awRes.text();
      if (txt && txt.trim().startsWith("[")) {
        return parseAviationWeatherJson(stationId, JSON.parse(txt), metricRaw);
      }
    }
    lastErr = new Error(`AviationWeather HTTP ${awRes.status}`);
  } catch (e) {
    lastErr = e;
  }

  // 2. VATSIM METAR mirror (fast, CF-friendly, global ICAO)
  try {
    const vUrl = `https://metar.vatsim.net/${encodeURIComponent(stationId)}`;
    const vRes = await fetchWithRetry(fetchImpl, vUrl, { headers: { "user-agent": "xyzyr-usgs-sensor/2.0" } }, 0, 4500);
    if (vRes.ok) {
      const raw = (await vRes.text()).trim();
      if (raw && !/not found|no metar/i.test(raw)) {
        return parseMetar(stationId, raw, metricRaw, "VATSIM METAR Feed");
      }
    }
    lastErr = new Error(`VATSIM METAR HTTP ${vRes.status}`);
  } catch (e) {
    lastErr = e;
  }

  // 3. NOAA TGFTP raw METAR text (tertiary fallback)
  const metarUrl = `https://tgftp.nws.noaa.gov/data/observations/metar/stations/${encodeURIComponent(stationId)}.TXT`;
  const mRes = await fetchWithRetry(fetchImpl, metarUrl, { headers: { "user-agent": "xyzyr-usgs-sensor/2.0" } }, 0, 5000);
  if (mRes.status === 404) throw new Error(`NWS/METAR station ${stationId} not found`);
  if (!mRes.ok) throw lastErr || new Error(`NOAA METAR HTTP ${mRes.status}`);
  return parseMetar(stationId, await mRes.text(), metricRaw, "NOAA NWS METAR");
}

async function queryNdbc(fetchImpl, buoyId, metricRaw) {
  const url = `https://www.ndbc.noaa.gov/data/realtime2/${encodeURIComponent(buoyId)}.txt`;
  const res = await fetchWithRetry(fetchImpl, url, { headers: { "user-agent": "xyzyr-usgs-sensor/2.0" } }, 0, 5000);
  if (res.status === 404) throw new Error(`NOAA NDBC buoy ${buoyId} not found`);
  if (!res.ok) throw new Error(`NOAA NDBC HTTP ${res.status}`);
  const lines = (await res.text()).trim().split(/\r?\n/);
  if (lines.length < 3) throw new Error(`NOAA NDBC buoy ${buoyId} has no observations`);
  const cols = lines[0].replace(/^#/, "").trim().split(/\s+/);
  const units = lines[1].replace(/^#/, "").trim().split(/\s+/);
  const m = String(metricRaw || "water temperature").toLowerCase();

  let colName = "WTMP";
  if (m.includes("air") || m.includes("atmp")) colName = "ATMP";
  else if (m.includes("wave") || m.includes("wvht")) colName = "WVHT";
  else if (m.includes("gust") || m.includes("gst")) colName = "GST";
  else if (m.includes("wind") || m.includes("wspd")) colName = "WSPD";
  else if (m.includes("pres") || m.includes("baro")) colName = "PRES";

  const idx = cols.indexOf(colName);
  // Scan latest 48 rows so hourly wave/temp measurements don't fail on 10-min MM rows
  const tryCols = idx >= 0 ? [colName, "WTMP", "ATMP", "WSPD", "PRES", "WVHT"] : ["WTMP", "WSPD", "ATMP", "PRES", "WVHT"];
  for (const c of tryCols) {
    const ci = cols.indexOf(c);
    if (ci < 0) continue;
    for (let i = 2; i < Math.min(lines.length, 50); i++) {
      const vals = lines[i].trim().split(/\s+/);
      if (vals.length <= ci || vals[ci] === "MM" || !Number.isFinite(Number(vals[ci]))) continue;
      const iso = `${vals[0]}-${vals[1]}-${vals[2]}T${vals[3]}:${vals[4]}:00Z`;
      const fallbackNote = c !== colName ? ` (requested ${colName} unavailable; returning latest valid ${c})` : "";
      return finalizeResult({
        sensor: `NOAA NDBC ${buoyId}`,
        metric: c,
        value: Number(vals[ci]),
        unit: units[ci] || "unknown",
        observed_at: iso,
        source: "NOAA NDBC Realtime2",
        summary: `NOAA NDBC buoy ${buoyId}: ${c} = ${Number(vals[ci])} ${units[ci] || ""} at ${iso}${fallbackNote}.`,
        ok: true,
      });
    }
  }
  throw new Error(`NOAA NDBC buoy ${buoyId} missing reading for ${colName}`);
}

async function queryCoops(fetchImpl, stationId, metricRaw, datum = "MLLW") {
  const m = String(metricRaw || "water level").toLowerCase();
  let product = "water_level";
  if (m.includes("air")) product = "air_temperature";
  else if (m.includes("water temp") || m.includes("sst")) product = "water_temperature";
  else if (m.includes("wind")) product = "wind";
  else if (m.includes("pres") || m.includes("baro")) product = "air_pressure";

  const dParam = product === "water_level" ? `&datum=${encodeURIComponent(datum || "MLLW")}` : "";
  const url = `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?date=latest&station=${encodeURIComponent(stationId)}&product=${product}${dParam}&units=metric&time_zone=gmt&format=json`;
  const res = await fetchWithRetry(fetchImpl, url, { headers: { "user-agent": "xyzyr-usgs-sensor/2.0" } }, 0, 5000);
  if (!res.ok) throw new Error(`NOAA CO-OPS HTTP ${res.status}`);
  const data = await res.json();
  if (data?.error) throw new Error(data.error.message || `NOAA CO-OPS error for ${stationId}`);
  const row = data?.data?.[0];
  if (!row) throw new Error(`NOAA CO-OPS station ${stationId} has no ${product} reading`);
  const rawVal = row.v ?? row.s;
  const val = Number(rawVal);
  if (!Number.isFinite(val)) throw new Error(`NOAA CO-OPS station ${stationId} returned non-numeric value`);
  const unitMap = { water_level: `m (${datum || "MLLW"})`, air_temperature: "degC", water_temperature: "degC", wind: "m/s", air_pressure: "hPa" };
  return finalizeResult({
    sensor: `NOAA CO-OPS ${stationId} (${data?.metadata?.name || stationId})`,
    metric: product,
    value: val,
    unit: unitMap[product] || "unknown",
    observed_at: `${row.t.replace(" ", "T")}:00Z`,
    source: "NOAA Tides & Currents CO-OPS API",
    ok: true,
  });
}

async function querySensorCommunity(fetchImpl, sensorId, metricRaw) {
  const url = `https://data.sensor.community/airrohr/v1/sensor/${encodeURIComponent(sensorId)}/`;
  const res = await fetchWithRetry(fetchImpl, url, { headers: { "user-agent": "xyzyr-usgs-sensor/2.0" } }, 0, 5000);
  if (res.status === 404) throw new Error(`Sensor.Community ${sensorId} not found`);
  if (!res.ok) throw new Error(`Sensor.Community HTTP ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`Sensor.Community ${sensorId} has no recent observations`);
  const latest = rows[0];
  const values = latest?.sensordatavalues || [];
  const m = String(metricRaw || "").toLowerCase();
  let match = null;
  if (m.includes("pm2") || m.includes("p2")) match = values.find((x) => x.value_type === "P2");
  else if (m.includes("pm10") || m.includes("p1")) match = values.find((x) => x.value_type === "P1");
  else if (m.includes("temp")) match = values.find((x) => x.value_type === "temperature");
  else if (m.includes("humid")) match = values.find((x) => x.value_type === "humidity");
  else if (m.includes("pres")) match = values.find((x) => x.value_type === "pressure");
  if (!match) match = values[0];
  if (!match || !Number.isFinite(Number(match.value))) throw new Error(`Sensor.Community ${sensorId} missing numeric value`);
  const unitMap = { P1: "ug/m3", P2: "ug/m3", temperature: "degC", humidity: "%", pressure: "Pa" };
  return finalizeResult({
    sensor: `Sensor.Community ${sensorId}`,
    metric: match.value_type,
    value: Number(match.value),
    unit: unitMap[match.value_type] || "unknown",
    observed_at: `${String(latest.timestamp).replace(" ", "T")}Z`,
    source: "Sensor.Community Airrohr API",
    ok: true,
  });
}

async function queryPegelonline(fetchImpl, stationId) {
  const url = `https://www.pegelonline.wsv.de/webservices/rest-api/v2/stations/${encodeURIComponent(stationId)}/W/currentmeasurement.json`;
  const res = await fetchWithRetry(fetchImpl, url, { headers: { "user-agent": "xyzyr-usgs-sensor/2.0" } }, 0, 5000);
  if (res.status === 404) throw new Error(`PEGELONLINE station ${stationId} not found`);
  if (!res.ok) throw new Error(`PEGELONLINE HTTP ${res.status}`);
  const d = await res.json();
  if (d?.value === undefined || !Number.isFinite(Number(d.value))) throw new Error(`PEGELONLINE ${stationId} missing value`);
  return finalizeResult({
    sensor: `PEGELONLINE ${stationId}`,
    metric: "water_level",
    value: Number(d.value),
    unit: "cm",
    observed_at: new Date(d.timestamp).toISOString(),
    source: "WSV PEGELONLINE REST API",
    ok: true,
  });
}

async function queryUsgsQuake(fetchImpl) {
  const url = "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&limit=1&orderby=time";
  const res = await fetchWithRetry(fetchImpl, url, { headers: { "user-agent": "xyzyr-usgs-sensor/2.0" } }, 0, 5000);
  if (!res.ok) throw new Error(`USGS Earthquake API HTTP ${res.status}`);
  const data = await res.json();
  const f = data?.features?.[0];
  if (!f?.properties) throw new Error("no recent USGS earthquake event");
  return finalizeResult({
    sensor: `USGS Earthquake (${f.properties.place || f.id})`,
    metric: "magnitude",
    value: Number(f.properties.mag),
    unit: f.properties.magType || "M",
    observed_at: new Date(f.properties.time).toISOString(),
    source: "USGS Earthquake Hazards Program API",
    ok: true,
  });
}

async function queryOpenMeteo(fetchImpl, lat, lon, metricRaw) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,surface_pressure,wind_speed_10m`;
  const res = await fetchWithRetry(fetchImpl, url, { headers: { "user-agent": "xyzyr-usgs-sensor/2.0" } }, 0, 5000);
  if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
  const d = await res.json();
  const cur = d?.current || {};
  const units = d?.current_units || {};
  const m = String(metricRaw || "temperature").toLowerCase();
  let key = "temperature_2m";
  if (m.includes("wind")) key = "wind_speed_10m";
  else if (m.includes("pres") || m.includes("baro")) key = "surface_pressure";
  else if (m.includes("humid")) key = "relative_humidity_2m";
  const val = cur[key];
  if (val === undefined || val === null || !Number.isFinite(Number(val))) throw new Error(`Open-Meteo missing ${key}`);
  return finalizeResult({
    sensor: `Open-Meteo (${lat},${lon})`,
    metric: key,
    value: Number(val),
    unit: units[key] || "unknown",
    observed_at: `${cur.time}Z`,
    source: "Open-Meteo Forecast API",
    ok: true,
  });
}

/** Deterministic statistical verification for inline telemetry reading arrays */
function analyzeInlineTelemetry(rawReadings, rawText, thresholdRaw, explicitMin = null, explicitMax = null) {
  const hasExplicitReadings = rawReadings !== null && rawReadings !== undefined && (Array.isArray(rawReadings) ? rawReadings.length > 0 : String(rawReadings).trim() !== "");
  const text = `${rawText || ""} ${thresholdRaw || ""}`;

  let nums = [];
  if (Array.isArray(rawReadings)) {
    nums = rawReadings.map(Number).filter((x) => Number.isFinite(x));
  } else if (hasExplicitReadings) {
    const s = String(rawReadings).trim();
    if (s.startsWith("[")) {
      try {
        const parsed = JSON.parse(s);
        if (Array.isArray(parsed)) nums = parsed.map(Number).filter((x) => Number.isFinite(x));
      } catch {
        // fall through to regex extraction
      }
    }
    if (nums.length === 0) {
      nums = (s.match(/-?\d+(?:\.\d+)?/g) || []).map(Number).filter((x) => Number.isFinite(x));
    }
  } else {
    // Extract bracketed numeric array if present, else numeric values from fullText
    const bracket = String(rawText || "").match(/\[([\d.,\s+-]+)\]/);
    const numsSrc = bracket ? bracket[1] : String(rawText || "").replace(/\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?Z?\b/g, " ");
    nums = (numsSrc.match(/-?\d+(?:\.\d+)?/g) || []).map(Number).filter((x) => Number.isFinite(x));
    if (!bracket && nums.length < 3) return null;
  }

  if (nums.length < 2) return null;

  // Determine operating bounds (explicit min/max params take priority over regex parsing)
  let minBound = explicitMin !== null && explicitMin !== undefined && Number.isFinite(Number(explicitMin)) ? Number(explicitMin) : null;
  let maxBound = explicitMax !== null && explicitMax !== undefined && Number.isFinite(Number(explicitMax)) ? Number(explicitMax) : null;

  if (minBound === null && maxBound === null) {
    const rangeM = text.match(/(?:range|bounds?|spec|limit|calibration|expected|safe)\s*(?:of|is|:)?\s*(-?\d+(?:\.\d+)?)\s*(?:to|[-–—])\s*(-?\d+(?:\.\d+)?)/i)
      || text.match(/between\s+(-?\d+(?:\.\d+)?)\s+and\s+(-?\d+(?:\.\d+)?)/i);
    if (rangeM) {
      minBound = Math.min(Number(rangeM[1]), Number(rangeM[2]));
      maxBound = Math.max(Number(rangeM[1]), Number(rangeM[2]));
    } else {
      const maxM = text.match(/(?:max(?:imum)?|threshold|<=?|below|under|limit)\s*:?\s*(-?\d+(?:\.\d+)?)/i);
      const minM = text.match(/(?:min(?:imum)?|>=?|above|over)\s*:?\s*(-?\d+(?:\.\d+)?)/i);
      if (maxM) maxBound = Number(maxM[1]);
      if (minM) minBound = Number(minM[1]);
    }
  }

  // Only treat free-text without explicit readings param as inline telemetry if bracketed array or bounds keyword exists
  if (!hasExplicitReadings && !/\[[\d.,\s+-]+\]/.test(String(rawText || "")) && minBound === null && maxBound === null) {
    return null;
  }

  const n = nums.length;
  const sorted = [...nums].sort((a, b) => a - b);
  const mean = nums.reduce((a, b) => a + b, 0) / n;
  const variance = nums.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const std = Math.sqrt(variance);
  const median = n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const minVal = sorted[0];
  const maxVal = sorted[n - 1];
  const outOfBounds = nums.filter((v) => (minBound !== null && v < minBound) || (maxBound !== null && v > maxBound)).length;
  const flatline = n >= 3 && std === 0;
  const outliers = std > 0 ? nums.filter((v) => Math.abs((v - mean) / std) > 2.5).length : 0;
  const anomaly = outOfBounds > 0 || flatline || outliers > 0;
  const verdict = anomaly ? (outOfBounds > 0 ? "out_of_range" : "anomalous") : "within_range";
  const hmacNote = /\bhmac|signature|signed\b/i.test(text) ? " Note: cryptographic HMAC integrity cannot be verified without the shared secret key." : "";

  const boundsNote = (minBound !== null || maxBound !== null)
    ? `, bounds=[${minBound ?? "-inf"}, ${maxBound ?? "+inf"}]`
    : "";
  const summary = `Verdict: ${verdict}. Analyzed ${n} readings (mean=${mean.toFixed(4)}, median=${median.toFixed(4)}, std=${std.toFixed(4)}, min=${minVal}, max=${maxVal}${boundsNote}, out_of_bounds=${outOfBounds}, z_outliers=${outliers}, flatline=${flatline}).${hmacNote}`;
  return finalizeResult({
    sensor: "inline_telemetry",
    metric: "statistical_verification",
    value: Number(mean.toFixed(6)),
    unit: "native",
    observed_at: new Date().toISOString(),
    sample_count: n,
    mean_value: Number(mean.toFixed(6)),
    median_value: Number(median.toFixed(6)),
    std_dev: Number(std.toFixed(6)),
    min_value: minVal,
    max_value: maxVal,
    out_of_bounds_count: outOfBounds,
    z_score_outliers: outliers,
    flatline_detected: flatline,
    anomaly_detected: anomaly,
    verdict,
    confidence: 0.95,
    source: "Deterministic Statistical Telemetry Verifier",
    summary,
    ok: true,
  });
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "xyzyr-usgs-sensor",
      intents: ["SENSOR_TELEMETRY_VERIFY_GENERAL"],
      version: "2.0.0",
    });
  }

  const sp = url.searchParams;
  const hasQuery = [
    "sensor", "station", "device", "site", "buoy", "id", "sensor_id", "station_id", "site_id",
    "question", "query", "prompt", "q", "text", "readings", "data", "payload", "lat", "lon",
  ].some((k) => sp.has(k));

  if (url.pathname === "/" && request.method === "GET" && !hasQuery) {
    return jsonResponse({
      name: "XYZyrAI Environmental Sensor Telemetry Oracle",
      slug: "xyzyr-usgs-sensor",
      version: "2.0.0",
      intents: ["SENSOR_TELEMETRY_VERIFY_GENERAL"],
      endpoints: [
        "/sensor?sensor=USGS+01646500&metric=streamflow",
        "/sensor?sensor=NWS+station+KSEA&metric=wind+speed",
        "/sensor?sensor=NOAA+NDBC+41029&metric=wave+height",
        "/telemetry",
        "/health",
      ],
      sources: ["USGS Water Data OGC & NWIS", "NOAA NWS & Global METAR", "NOAA NDBC", "NOAA CO-OPS", "Sensor.Community", "PEGELONLINE", "USGS Earthquake", "Open-Meteo"],
    });
  }
  if (!["/sensor", "/sensor-telemetry-verify", "/telemetry", "/"].includes(url.pathname)) {
    return jsonResponse({ error: "not found" }, 404);
  }

  let body = {};
  if (request.method === "POST") {
    body = await request.json().catch(() => ({}));
  }
  const pick = (...keys) => {
    for (const k of keys) {
      if (body?.[k] !== undefined && body?.[k] !== null && String(body[k]).trim() !== "") return String(body[k]).trim();
      const v = sp.get(k);
      if (v !== null && v.trim() !== "") return v.trim();
    }
    return null;
  };

  let sensor = pick("sensor", "station", "device", "site", "buoy", "id", "sensor_id", "station_id", "site_id", "location");
  let metric = pick("metric", "parameter", "param", "variable", "measurement", "quantity", "field", "type") || "streamflow";
  const rawReadings = body?.readings ?? body?.values ?? body?.series ?? sp.get("readings") ?? sp.get("values") ?? sp.get("series") ?? null;
  const fullText = pick("question", "query", "prompt", "q", "text", "data", "payload");
  const threshold = pick("threshold", "range", "bounds");
  const explicitMin = pick("min", "min_bound", "lower", "low");
  const explicitMax = pick("max", "max_bound", "upper", "high");
  const datum = pick("datum") || "MLLW";
  const lat = pick("lat", "latitude");
  const lon = pick("lon", "longitude");

  // Direct inline telemetry verification when explicit readings param is supplied (GET CSV, GET JSON, POST array)
  if (!sensor && rawReadings !== null) {
    const inline = analyzeInlineTelemetry(rawReadings, fullText || "", threshold, explicitMin, explicitMax);
    if (inline) return jsonResponse(inline, 200);
  }

  if (!sensor && lat && lon) {
    sensor = `${lat},${lon}`;
  }
  if (!sensor && fullText) {
    sensor = extractSensorFromText(fullText);
  }

  // Try inline deterministic telemetry verification when no public sensor ID is present
  if (!sensor && (fullText || rawReadings !== null)) {
    const inline = analyzeInlineTelemetry(rawReadings, fullText || "", threshold, explicitMin, explicitMax);
    if (inline) return jsonResponse(inline, 200);
    return jsonResponse(finalizeResult({
      sensor: "unspecified",
      metric,
      value: null,
      unit: null,
      observed_at: null,
      verdict: "insufficient_data",
      confidence: 0.25,
      source: "XYZyrAI Sensor Telemetry Verifier",
      summary: "No recognized public sensor identifier (USGS, NWS/METAR, NDBC, CO-OPS, Sensor.Community, PEGELONLINE, coordinates) or numeric telemetry series with bounds was provided. Cannot verify live status or HMAC integrity without an explicit feed or shared secret.",
      ok: true,
      found: false,
    }), 200);
  }

  if (!sensor) {
    return jsonResponse({ error: "sensor is required (e.g. USGS 01646500, NWS KJFK, NDBC 41029, CO-OPS 8518750, Sensor.Community 141)" }, 400);
  }

  let target;
  try {
    target = classifySensor(sensor);
  } catch (err) {
    if (fullText || rawReadings !== null) {
      const inline = analyzeInlineTelemetry(rawReadings, fullText || "", threshold, explicitMin, explicitMax);
      if (inline) return jsonResponse(inline, 200);
      return jsonResponse(finalizeResult({
        sensor,
        metric,
        value: null,
        unit: null,
        observed_at: null,
        verdict: "insufficient_data",
        confidence: 0.25,
        source: "XYZyrAI Sensor Telemetry Verifier",
        summary: err.message,
        ok: true,
        found: false,
      }), 200);
    }
    return jsonResponse({ error: err.message }, 400);
  }

  // If metric was default "streamflow" and fullText mentions a different metric, prefer fullText hint
  if (!pick("metric", "parameter", "param", "variable", "measurement", "quantity", "field", "type") && fullText) {
    if (/water\s*temp|sea\s*temp|sst/i.test(fullText)) metric = "water temperature";
    else if (/gage\s*height|gauge\s*height|water\s*level|stage/i.test(fullText)) metric = "gage height";
    else if (/wind/i.test(fullText)) metric = "wind speed";
    else if (/wave/i.test(fullText)) metric = "wave height";
    else if (/pressure|baro|qnh/i.test(fullText)) metric = "barometric pressure";
    else if (/humid/i.test(fullText)) metric = "humidity";
    else if (/pm\s*2\.?5/i.test(fullText)) metric = "pm2.5";
    else if (/pm\s*10/i.test(fullText)) metric = "pm10";
    else if (/temp/i.test(fullText)) metric = "temperature";
  }

  try {
    let result;
    if (target.provider === "usgs") result = await queryUsgs(fetchImpl, target.id, metric);
    else if (target.provider === "nws") result = await queryNws(fetchImpl, target.id, metric);
    else if (target.provider === "ndbc") result = await queryNdbc(fetchImpl, target.id, metric);
    else if (target.provider === "coops") result = await queryCoops(fetchImpl, target.id, metric, datum);
    else if (target.provider === "sensorcommunity") result = await querySensorCommunity(fetchImpl, target.id, metric);
    else if (target.provider === "pegelonline") result = await queryPegelonline(fetchImpl, target.id);
    else if (target.provider === "usgs-quake") result = await queryUsgsQuake(fetchImpl);
    else if (target.provider === "open-meteo") result = await queryOpenMeteo(fetchImpl, target.lat, target.lon, metric);
    return jsonResponse(result, 200);
  } catch (err) {
    if (fullText) {
      return jsonResponse(finalizeResult({
        sensor,
        metric,
        value: null,
        unit: null,
        observed_at: null,
        verdict: "unavailable",
        confidence: 0.3,
        source: "XYZyrAI Sensor Telemetry Verifier",
        summary: `Upstream feed unavailable for ${sensor} (${metric}): ${err.message}`,
        ok: true,
        found: false,
      }), 200);
    }
    const status = /not found|missing|no live|no recent/i.test(err.message) ? 404 : 502;
    return jsonResponse({ error: err.message, ok: false }, status);
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
