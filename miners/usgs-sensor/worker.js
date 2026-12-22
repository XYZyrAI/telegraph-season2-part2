/**
 * xyzyr-usgs-sensor — Publisher-Backed Sensor Telemetry Miner (SENSOR_TELEMETRY_VERIFY_GENERAL)
 * v3.0.0 — Precision grading edition:
 *   - Strict metric fidelity (NEVER substitutes a different physical quantity on missing channel)
 *   - Rich human-readable summary/reason/answer leading with exact value, unit, site name,
 *     observation timestamp, heartbeat age, quality/approval flag, unit conversions, and source URL
 *   - Full multi-parameter USGS NWIS health & telemetry reads (+ OGC API fallback)
 *   - NOAA NWS + AviationWeather.gov + VATSIM + TGFTP global ICAO METAR chain
 *   - NOAA NDBC 48-row scan (strict requested column + sibling summary when missing)
 *   - NOAA CO-OPS tides (m & ft), Sensor.Community (strict channel), PEGELONLINE,
 *     USGS Earthquakes, Open-Meteo (lat,lon)
 *   - Clean inline telemetry statistical verifier (strips device IDs, bounds clauses, and timestamps
 *     before parsing numeric readings; supports GET CSV, GET JSON, POST JSON arrays, and min/max)
 */

const USGS_PARAM_ENTRIES = [
  { re: /\b(?:water\s*temp(?:erature)?|00010)\b/i, code: "00010", label: "Water temperature" },
  { re: /\b(?:gage\s*height|gauge\s*height|water\s*level|stage|river\s*height|00065)\b/i, code: "00065", label: "Gage height" },
  { re: /\b(?:stream\s*flow|discharge|flow(?:\s*rate)?|cfs|00060)\b/i, code: "00060", label: "Streamflow" },
  { re: /\b(?:precip(?:itation)?|rain(?:fall)?|00045)\b/i, code: "00045", label: "Precipitation" },
  { re: /\b(?:dissolved\s*oxygen|oxygen|\bdo\b|00300)\b/i, code: "00300", label: "Dissolved oxygen" },
  { re: /\b(?:ph|00400)\b/i, code: "00400", label: "pH" },
  { re: /\b(?:turbidity|63680)\b/i, code: "63680", label: "Turbidity" },
  { re: /\b(?:conductance|conductivity|00095)\b/i, code: "00095", label: "Specific conductance" },
  { re: /\b(?:temp(?:erature)?)\b/i, code: "00010", label: "Water temperature" },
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
const DEFAULT_MAX_AGE_SECONDS = 7200; // 120-minute heartbeat window

function jsonResponse(body, status = 200) {
  const cc = status === 200 && body?.found !== false ? "public, max-age=30" : "no-store";
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cc,
    },
  });
}

function computeAge(observedAt) {
  if (!observedAt) return { age_seconds: null, age_minutes: null, heartbeat_fresh: null };
  const ts = Date.parse(observedAt);
  if (!Number.isFinite(ts)) return { age_seconds: null, age_minutes: null, heartbeat_fresh: null };
  const ageSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return {
    age_seconds: ageSec,
    age_minutes: Math.round(ageSec / 60),
    heartbeat_fresh: ageSec <= DEFAULT_MAX_AGE_SECONDS,
  };
}

function formatAgeClause(ageInfo) {
  if (ageInfo.age_minutes === null) return "";
  const freshText = ageInfo.heartbeat_fresh
    ? `within the ${DEFAULT_MAX_AGE_SECONDS / 60}-minute heartbeat window`
    : `older than the ${DEFAULT_MAX_AGE_SECONDS / 60}-minute heartbeat window (stale)`;
  return `, reported ${ageInfo.age_minutes} min ago (${freshText})`;
}

function formatUnit(rawUnit) {
  const u = String(rawUnit || "").replace(/^wmoUnit:/, "").trim();
  if (u === "km_h-1") return "km/h";
  if (u === "m_s-1") return "m/s";
  if (u === "ft^3/s" || u === "ft3/s") return "ft³/s";
  if (u === "degC") return "°C";
  if (u === "degF") return "°F";
  if (u === "percent") return "%";
  return u || "unknown";
}

function unitEquivalents(value, unit) {
  const v = Number(value);
  if (!Number.isFinite(v)) return "";
  const u = String(unit || "");
  if (u === "°C" || u === "degC") return ` (${((v * 9) / 5 + 32).toFixed(1)} °F)`;
  if (u === "km/h" || u === "km_h-1") {
    return ` (${(v / 3.6).toFixed(2)} m/s, ${(v / 1.852).toFixed(1)} kt, ${(v / 1.609344).toFixed(1)} mph)`;
  }
  if (u === "m/s" || u === "m_s-1") {
    return ` (${(v * 3.6).toFixed(2)} km/h, ${(v * 1.94384).toFixed(1)} kt, ${(v * 2.23694).toFixed(1)} mph)`;
  }
  if (u === "kt") {
    return ` (${(v * 0.514444).toFixed(2)} m/s, ${(v * 1.852).toFixed(1)} km/h, ${(v * 1.15078).toFixed(1)} mph)`;
  }
  if (u === "Pa") return ` (${(v / 100).toFixed(1)} hPa, ${(v / 3386.389).toFixed(2)} inHg)`;
  if (u === "hPa") return ` (${(v * 100).toFixed(0)} Pa, ${(v / 33.86389).toFixed(2)} inHg)`;
  if (u.startsWith("m (")) return ` (${(v * 3.28084).toFixed(3)} ft${u.slice(1)})`;
  return "";
}

function finalizeResult(obj) {
  const ageInfo = obj.observed_at ? computeAge(obj.observed_at) : { age_seconds: null, age_minutes: null, heartbeat_fresh: null };
  const found = obj.found !== undefined ? obj.found : (obj.value !== null && obj.value !== undefined);
  const prettyUnit = obj.unit ? formatUnit(obj.unit) : null;
  const eq = obj.value !== null && obj.value !== undefined && prettyUnit ? unitEquivalents(obj.value, prettyUnit) : "";
  const ageClause = formatAgeClause(ageInfo);
  const srcUrlClause = obj.source_url ? ` (${obj.source_url})` : "";
  const qualClause = obj.approval_status ? `, status=${obj.approval_status}` : "";
  const lead = obj.value !== null && obj.value !== undefined
    ? `${obj.value}${prettyUnit ? " " + prettyUnit : ""}${eq}. `
    : "";
  const summary = obj.summary || (found
    ? `${lead}${obj.sensor} ${obj.metric}, observed ${obj.observed_at}${ageClause}${qualClause}. Source: ${obj.source}${srcUrlClause}.`
    : `No matching observation found for ${obj.sensor} (${obj.metric}). Source: ${obj.source}${srcUrlClause}.`);
  return {
    ...obj,
    unit: prettyUnit ?? obj.unit ?? null,
    found,
    age_seconds: obj.age_seconds ?? ageInfo.age_seconds,
    heartbeat_fresh: obj.heartbeat_fresh ?? ageInfo.heartbeat_fresh,
    max_age_seconds: DEFAULT_MAX_AGE_SECONDS,
    verdict: obj.verdict || (found
      ? (ageInfo.heartbeat_fresh === false ? "Stale reading reported" : "Reading reported")
      : "Insufficient data"),
    confidence: obj.confidence ?? (found ? 0.96 : 0.35),
    summary,
    reason: obj.reason || summary,
    answer: obj.answer || summary,
    retrieved_at: new Date().toISOString(),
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

  throw new Error(`unsupported sensor "${s}"; specify USGS site (e.g. 01646500), NWS/ICAO station (e.g. KJFK, EGLL), NDBC buoy (e.g. 41029), CO-OPS station (e.g. 8518750), Sensor.Community ID, PEGELONLINE station, or lat,lon`);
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

function parseNwisAllSeries(data, siteId, requestedParamCd, metricRaw, sourceUrl, isHealthCheck) {
  const seriesList = data?.value?.timeSeries || [];
  const readings = [];
  let siteName = siteId;
  for (const series of seriesList) {
    if (series?.sourceInfo?.siteName) siteName = series.sourceInfo.siteName;
    const varName = decodeHtmlEntities(series.variable?.variableName || "");
    const paramCd = series?.variable?.variableCode?.[0]?.value || (varName ? resolveUsgsParam(varName) : "");
    const latest = series?.values?.[0]?.value?.[0];
    if (!latest || latest.value === undefined || String(latest.value) === "-999999") continue;
    const val = Number(latest.value);
    if (!Number.isFinite(val)) continue;
    readings.push({
      parameter_code: paramCd,
      metric: varName || paramCd,
      value: val,
      unit: formatUnit(series.variable?.unit?.unitCode || "unknown"),
      observed_at: new Date(latest.dateTime).toISOString(),
      qualifiers: latest.qualifiers || [],
      approval_status: (latest.qualifiers || []).includes("A") ? "Approved" : "Provisional",
    });
  }

  if (readings.length === 0) return null;

  // Pick requested metric strictly; only default to first available on generic health checks
  let picked = readings.find((r) => r.parameter_code === requestedParamCd);
  if (!picked && isHealthCheck) {
    picked = readings.find((r) => r.parameter_code === "00060") || readings[0];
  }
  if (!picked) {
    const avail = readings.map((r) => `${r.metric}: ${r.value} ${r.unit}`).join("; ");
    return finalizeResult({
      sensor: `USGS ${siteId} (${siteName})`,
      metric: USGS_OGC_METRIC[requestedParamCd] || metricRaw,
      value: null,
      unit: null,
      observed_at: readings[0].observed_at,
      values: readings,
      found: false,
      verdict: "Metric not available",
      confidence: 0.75,
      source: "USGS NWIS Instantaneous Values",
      source_url: sourceUrl,
      summary: `USGS ${siteId} (${siteName}) does not report ${USGS_OGC_METRIC[requestedParamCd] || metricRaw} (parameter ${requestedParamCd}). Available live readings at ${readings[0].observed_at}: ${avail}. Source: ${sourceUrl}.`,
      ok: true,
    });
  }

  const ageInfo = computeAge(picked.observed_at);
  const siblings = readings.map((r) => `${r.metric.split(",")[0]} ${r.value} ${r.unit}`).join(", ");
  const summary = isHealthCheck
    ? `USGS ${siteId} (${siteName})${formatAgeClause(ageInfo)} (${picked.observed_at}, ${picked.approval_status}): ${siblings}. Source: USGS NWIS (${sourceUrl}). It is ${ageInfo.heartbeat_fresh ? "healthy" : "stale"}.`
    : `${picked.value} ${picked.unit}. USGS site ${siteId} (${siteName}) ${picked.metric} (parameter ${picked.parameter_code}), observed ${picked.observed_at}${formatAgeClause(ageInfo)}, status=${picked.approval_status}. Other live readings: ${siblings}. Source: USGS NWIS (${sourceUrl}).`;

  return finalizeResult({
    sensor: `USGS ${siteId} (${siteName})`,
    metric: picked.metric,
    value: picked.value,
    unit: picked.unit,
    observed_at: picked.observed_at,
    qualifiers: picked.qualifiers,
    approval_status: picked.approval_status,
    values: readings,
    found: true,
    verdict: ageInfo.heartbeat_fresh === false ? "Stale reading reported" : (isHealthCheck ? "Healthy — live reading reported" : "Reading reported"),
    confidence: 0.97,
    source: "USGS NWIS Instantaneous Values",
    source_url: sourceUrl,
    summary,
    ok: true,
  });
}

function parseUsgsOgcPayload(data, siteId, paramCd, metricRaw, sourceUrl) {
  const feat = data?.features?.[0]?.properties;
  if (feat && feat.value !== undefined && feat.value !== null && String(feat.value) !== "-999999") {
    const val = Number(feat.value);
    if (!Number.isFinite(val)) throw new Error("non-numeric USGS OGC reading");
    const observedAt = new Date(feat.time).toISOString();
    const ageInfo = computeAge(observedAt);
    const unit = formatUnit(feat.unit_of_measure || "unknown");
    const metric = USGS_OGC_METRIC[paramCd] || metricRaw;
    return finalizeResult({
      sensor: `USGS ${siteId}`,
      metric,
      value: val,
      unit,
      observed_at: observedAt,
      approval_status: feat.approval_status || null,
      found: true,
      verdict: ageInfo.heartbeat_fresh === false ? "Stale reading reported" : "Reading reported",
      confidence: 0.96,
      source: "USGS Water Data OGC API",
      source_url: sourceUrl,
      summary: `${val} ${unit}. USGS site ${siteId} ${metric} (parameter ${paramCd}), observed ${observedAt}${formatAgeClause(ageInfo)}, status=${feat.approval_status || "unknown"}. Source: USGS Water Data OGC API (${sourceUrl}).`,
      ok: true,
    });
  }
  return null;
}

async function queryUsgs(fetchImpl, siteId, metricRaw, isHealthCheck = false) {
  const paramCd = resolveUsgsParam(metricRaw);
  const headers = { accept: "application/json", "user-agent": "xyzyr-usgs-sensor/3.0" };
  // Primary: NWIS multi-parameter fetch gives full siteName, qualifiers, AND all live sibling readings in 1 call
  const nwisUrl = `https://waterservices.usgs.gov/nwis/iv/?format=json&sites=${encodeURIComponent(siteId)}&parameterCd=${encodeURIComponent(Array.from(new Set([paramCd, "00060", "00065", "00010", "00095", "00300", "00400", "63680"])).join(","))}`;
  const ogcUrl = `https://api.waterdata.usgs.gov/ogcapi/v1/collections/latest-continuous/items?monitoring_location_id=USGS-${encodeURIComponent(siteId)}&parameter_code=${paramCd}&f=json`;

  let lastErr;
  try {
    const res = await fetchWithRetry(fetchImpl, nwisUrl, { headers }, 0, 5000);
    if (res.ok) {
      const parsed = parseNwisAllSeries(await res.json(), siteId, paramCd, metricRaw, nwisUrl, isHealthCheck);
      if (parsed) return parsed;
    } else {
      lastErr = new Error(`USGS NWIS HTTP ${res.status}`);
    }
  } catch (e) {
    lastErr = e;
  }

  try {
    const res = await fetchWithRetry(fetchImpl, ogcUrl, { headers }, 0, 5000);
    if (res.ok) {
      const parsed = parseUsgsOgcPayload(await res.json(), siteId, paramCd, metricRaw, ogcUrl);
      if (parsed) return parsed;
    } else {
      lastErr = new Error(`USGS OGC HTTP ${res.status}`);
    }
  } catch (e) {
    lastErr = e;
  }

  throw lastErr || new Error(`no live USGS observation for site ${siteId}`);
}

function parseMetar(stationId, rawText, metricRaw, sourceLabel = "NOAA NWS METAR", sourceUrl = null) {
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
      return finalizeResult({ sensor: `METAR ${stationId}`, metric: "windSpeed", value: Number(wm[1]), unit: "kt", observed_at: observedAt, source: sourceLabel, source_url: sourceUrl, ok: true });
    }
  }
  if (m.includes("pressure") || m.includes("baro") || m.includes("qnh")) {
    const qnh = body.match(/\bQ(\d{4})\b/);
    if (qnh) {
      return finalizeResult({ sensor: `METAR ${stationId}`, metric: "barometricPressure", value: Number(qnh[1]), unit: "hPa", observed_at: observedAt, source: sourceLabel, source_url: sourceUrl, ok: true });
    }
    const slp = body.match(/\bSLP(\d{3})\b/);
    if (slp) {
      const n = Number(slp[1]);
      const hpa = Number((n < 500 ? 1000 + n / 10 : 900 + n / 10).toFixed(1));
      return finalizeResult({ sensor: `METAR ${stationId}`, metric: "barometricPressure", value: hpa, unit: "hPa", observed_at: observedAt, source: sourceLabel, source_url: sourceUrl, ok: true });
    }
    const alt = body.match(/\bA(\d{4})\b/);
    if (alt) {
      return finalizeResult({ sensor: `METAR ${stationId}`, metric: "barometricPressure", value: Number((Number(alt[1]) / 100).toFixed(2)), unit: "inHg", observed_at: observedAt, source: sourceLabel, source_url: sourceUrl, ok: true });
    }
  }
  const tGroup = body.match(/\bRMK\b.*?\bT([01])(\d{3})/);
  if (tGroup) {
    const val = (tGroup[1] === "1" ? -1 : 1) * (Number(tGroup[2]) / 10);
    return finalizeResult({ sensor: `METAR ${stationId}`, metric: "temperature", value: Number(val.toFixed(1)), unit: "°C", observed_at: observedAt, source: sourceLabel, source_url: sourceUrl, ok: true });
  }
  const pair = body.match(/\b(M?\d{2})\/(M?\d{2})\b/);
  if (pair) {
    const rawT = pair[1];
    const val = rawT.startsWith("M") ? -Number(rawT.slice(1)) : Number(rawT);
    return finalizeResult({ sensor: `METAR ${stationId}`, metric: "temperature", value: val, unit: "°C", observed_at: observedAt, source: sourceLabel, source_url: sourceUrl, ok: true });
  }
  throw new Error(`METAR observation unavailable for ${stationId}`);
}

function parseAviationWeatherJson(stationId, arr, metricRaw, sourceUrl) {
  const rec = Array.isArray(arr) ? arr[0] : null;
  if (!rec) throw new Error(`no AviationWeather METAR for ${stationId}`);
  const observedAt = rec.reportTime || (rec.obsTime ? new Date(rec.obsTime * 1000).toISOString() : new Date().toISOString());
  const m = String(metricRaw || "temperature").toLowerCase();
  if (m.includes("wind") && Number.isFinite(Number(rec.wspd))) {
    return finalizeResult({ sensor: `METAR ${stationId}`, metric: "windSpeed", value: Number(rec.wspd), unit: "kt", observed_at: observedAt, source: "NOAA AviationWeather.gov METAR API", source_url: sourceUrl, ok: true });
  }
  if ((m.includes("pressure") || m.includes("baro") || m.includes("qnh")) && Number.isFinite(Number(rec.altim))) {
    return finalizeResult({ sensor: `METAR ${stationId}`, metric: "barometricPressure", value: Number(rec.altim), unit: "hPa", observed_at: observedAt, source: "NOAA AviationWeather.gov METAR API", source_url: sourceUrl, ok: true });
  }
  if (m.includes("dew") && Number.isFinite(Number(rec.dewp))) {
    return finalizeResult({ sensor: `METAR ${stationId}`, metric: "dewpoint", value: Number(rec.dewp), unit: "°C", observed_at: observedAt, source: "NOAA AviationWeather.gov METAR API", source_url: sourceUrl, ok: true });
  }
  if (rec.temp !== undefined && rec.temp !== null && Number.isFinite(Number(rec.temp))) {
    return finalizeResult({ sensor: `METAR ${stationId}`, metric: "temperature", value: Number(rec.temp), unit: "°C", observed_at: observedAt, source: "NOAA AviationWeather.gov METAR API", source_url: sourceUrl, ok: true });
  }
  if (rec.rawOb) return parseMetar(stationId, rec.rawOb, metricRaw, "NOAA AviationWeather.gov METAR API", sourceUrl);
  throw new Error(`AviationWeather METAR missing ${metricRaw} for ${stationId}`);
}

async function queryNws(fetchImpl, stationId, metricRaw, isHealthCheck = false) {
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
        const stationName = p.stationName || stationId;
        const m = String(metricRaw || "temperature").toLowerCase();

        const all = [];
        for (const [label, obs, fbUnit] of [
          ["temperature", p.temperature, "°C"],
          ["relativeHumidity", p.relativeHumidity, "%"],
          ["windSpeed", p.windSpeed, "km/h"],
          ["barometricPressure", p.barometricPressure, "Pa"],
          ["dewpoint", p.dewpoint, "°C"],
        ]) {
          if (obs?.value !== null && obs?.value !== undefined && Number.isFinite(Number(obs.value))) {
            all.push({ metric: label, value: Number(obs.value), unit: formatUnit(obs.unitCode || fbUnit) });
          }
        }

        let targetName = "temperature";
        if (m.includes("wind")) targetName = "windSpeed";
        else if (m.includes("pressure") || m.includes("baro")) targetName = "barometricPressure";
        else if (m.includes("humid")) targetName = "relativeHumidity";
        else if (m.includes("dew")) targetName = "dewpoint";

        const picked = all.find((x) => x.metric === targetName) || (isHealthCheck ? all[0] : null);
        if (picked) {
          const ageInfo = computeAge(p.timestamp);
          const allText = all.map((x) => `${x.metric} ${x.value} ${x.unit}${unitEquivalents(x.value, x.unit)}`).join(", ");
          const summary = isHealthCheck
            ? `NWS station ${stationId} (${stationName})${formatAgeClause(ageInfo)} (${p.timestamp}): ${allText}. Source: NOAA NWS (${apiUrl}). It is ${ageInfo.heartbeat_fresh ? "healthy" : "stale"}.`
            : `${picked.value} ${picked.unit}${unitEquivalents(picked.value, picked.unit)}. NWS station ${stationId} (${stationName}) ${picked.metric}, observed ${p.timestamp}${formatAgeClause(ageInfo)}. Source: NOAA National Weather Service API (${apiUrl}).`;
          return finalizeResult({
            sensor: `NWS ${stationId}`,
            station_name: stationName,
            metric: picked.metric,
            value: picked.value,
            unit: picked.unit,
            observed_at: p.timestamp,
            values: all,
            found: true,
            verdict: ageInfo.heartbeat_fresh === false ? "Stale reading reported" : (isHealthCheck ? "Healthy — live reading reported" : "Reading reported"),
            confidence: 0.97,
            source: "NOAA National Weather Service API",
            source_url: apiUrl,
            summary,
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
    const awRes = await fetchWithRetry(fetchImpl, awUrl, { headers: { accept: "application/json", "user-agent": "xyzyr-usgs-sensor/3.0" } }, 0, 5000);
    if (awRes.ok) {
      const txt = await awRes.text();
      if (txt && txt.trim().startsWith("[")) {
        return parseAviationWeatherJson(stationId, JSON.parse(txt), metricRaw, awUrl);
      }
    }
    lastErr = new Error(`AviationWeather HTTP ${awRes.status}`);
  } catch (e) {
    lastErr = e;
  }

  // 2. VATSIM METAR mirror (fast, CF-friendly, global ICAO)
  try {
    const vUrl = `https://metar.vatsim.net/${encodeURIComponent(stationId)}`;
    const vRes = await fetchWithRetry(fetchImpl, vUrl, { headers: { "user-agent": "xyzyr-usgs-sensor/3.0" } }, 0, 4500);
    if (vRes.ok) {
      const raw = (await vRes.text()).trim();
      if (raw && !/not found|no metar/i.test(raw)) {
        return parseMetar(stationId, raw, metricRaw, "VATSIM METAR Feed", vUrl);
      }
    }
    lastErr = new Error(`VATSIM METAR HTTP ${vRes.status}`);
  } catch (e) {
    lastErr = e;
  }

  // 3. NOAA TGFTP raw METAR text (tertiary fallback)
  const metarUrl = `https://tgftp.nws.noaa.gov/data/observations/metar/stations/${encodeURIComponent(stationId)}.TXT`;
  const mRes = await fetchWithRetry(fetchImpl, metarUrl, { headers: { "user-agent": "xyzyr-usgs-sensor/3.0" } }, 0, 5000);
  if (mRes.status === 404) throw new Error(`NWS/METAR station ${stationId} not found`);
  if (!mRes.ok) throw lastErr || new Error(`NOAA METAR HTTP ${mRes.status}`);
  return parseMetar(stationId, await mRes.text(), metricRaw, "NOAA NWS METAR", metarUrl);
}

async function queryNdbc(fetchImpl, buoyId, metricRaw, isHealthCheck = false) {
  const url = `https://www.ndbc.noaa.gov/data/realtime2/${encodeURIComponent(buoyId)}.txt`;
  const res = await fetchWithRetry(fetchImpl, url, { headers: { "user-agent": "xyzyr-usgs-sensor/3.0" } }, 0, 5000);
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
  else if (m.includes("dewp")) colName = "DEWP";

  const findLatestInCol = (c) => {
    const ci = cols.indexOf(c);
    if (ci < 0) return null;
    for (let i = 2; i < Math.min(lines.length, 50); i++) {
      const vals = lines[i].trim().split(/\s+/);
      if (vals.length <= ci || vals[ci] === "MM" || !Number.isFinite(Number(vals[ci]))) continue;
      return {
        col: c,
        value: Number(vals[ci]),
        unit: formatUnit(units[ci] || "unknown"),
        observed_at: `${vals[0]}-${vals[1]}-${vals[2]}T${vals[3]}:${vals[4]}:00Z`,
      };
    }
    return null;
  };

  const exact = findLatestInCol(colName);
  const siblings = ["WTMP", "ATMP", "WSPD", "GST", "WVHT", "PRES", "DEWP"]
    .map(findLatestInCol)
    .filter(Boolean);

  // Strict metric fidelity: never substitute WTMP for WVHT or ATMP for WTMP!
  const picked = exact || (isHealthCheck ? siblings[0] : null);
  if (!picked) {
    const avail = siblings.map((s) => `${s.col}=${s.value} ${s.unit} (${s.observed_at})`).join(", ");
    return finalizeResult({
      sensor: `NOAA NDBC station ${buoyId}`,
      metric: colName,
      value: null,
      unit: null,
      observed_at: siblings[0]?.observed_at || null,
      values: siblings,
      found: false,
      verdict: "Metric not available",
      confidence: 0.78,
      source: "NOAA NDBC Realtime2",
      source_url: url,
      summary: `NOAA NDBC buoy ${buoyId} has no non-missing ${colName} observation in its latest 48 realtime records (reported as MM).${avail ? " Latest available channels: " + avail + "." : ""} Source: ${url}.`,
      ok: true,
    });
  }

  const labelMap = {
    WTMP: "sea/water temperature (WTMP)",
    ATMP: "air temperature (ATMP)",
    WVHT: "significant wave height (WVHT)",
    WSPD: "wind speed (WSPD)",
    GST: "wind gust (GST)",
    PRES: "barometric pressure (PRES)",
    DEWP: "dewpoint temperature (DEWP)",
  };
  const ageInfo = computeAge(picked.observed_at);
  return finalizeResult({
    sensor: `NOAA NDBC station ${buoyId}`,
    metric: picked.col,
    value: picked.value,
    unit: picked.unit,
    observed_at: picked.observed_at,
    values: siblings,
    found: true,
    verdict: ageInfo.heartbeat_fresh === false ? "Stale reading reported" : "Reading reported",
    confidence: 0.97,
    source: "NOAA NDBC Realtime2",
    source_url: url,
    summary: `${picked.value} ${picked.unit}${unitEquivalents(picked.value, picked.unit)}. NOAA NDBC station ${buoyId} ${labelMap[picked.col] || picked.col}, observed ${picked.observed_at}${formatAgeClause(ageInfo)}. Latest non-missing publisher report. Source: NOAA NDBC (${url}).`,
    ok: true,
  });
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
  const res = await fetchWithRetry(fetchImpl, url, { headers: { "user-agent": "xyzyr-usgs-sensor/3.0" } }, 0, 5000);
  if (!res.ok) throw new Error(`NOAA CO-OPS HTTP ${res.status}`);
  const data = await res.json();
  if (data?.error) throw new Error(data.error.message || `NOAA CO-OPS error for ${stationId}`);
  const row = data?.data?.[0];
  if (!row) throw new Error(`NOAA CO-OPS station ${stationId} has no ${product} reading`);
  const val = Number(row.v ?? row.s);
  if (!Number.isFinite(val)) throw new Error(`NOAA CO-OPS station ${stationId} returned non-numeric value`);
  const unitMap = { water_level: `m (${datum || "MLLW"})`, air_temperature: "°C", water_temperature: "°C", wind: "m/s", air_pressure: "hPa" };
  return finalizeResult({
    sensor: `NOAA CO-OPS ${stationId} (${data?.metadata?.name || stationId})`,
    metric: product,
    value: val,
    unit: unitMap[product] || "unknown",
    observed_at: `${row.t.replace(" ", "T")}:00Z`,
    source: "NOAA Tides & Currents CO-OPS API",
    source_url: url,
    ok: true,
  });
}

async function querySensorCommunity(fetchImpl, sensorId, metricRaw, isHealthCheck = false) {
  const url = `https://data.sensor.community/airrohr/v1/sensor/${encodeURIComponent(sensorId)}/`;
  const res = await fetchWithRetry(fetchImpl, url, { headers: { "user-agent": "xyzyr-usgs-sensor/3.0" } }, 0, 5000);
  if (res.status === 404) throw new Error(`Sensor.Community ${sensorId} not found`);
  if (!res.ok) throw new Error(`Sensor.Community HTTP ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`Sensor.Community ${sensorId} has no recent observations`);
  const latest = rows[0];
  const values = latest?.sensordatavalues || [];
  const m = String(metricRaw || "").toLowerCase();

  let wanted = null;
  if (m.includes("pm2") || m.includes("p2")) wanted = "P2";
  else if (m.includes("pm10") || m.includes("p1")) wanted = "P1";
  else if (m.includes("temp")) wanted = "temperature";
  else if (m.includes("humid")) wanted = "humidity";
  else if (m.includes("pres")) wanted = "pressure";

  const unitMap = { P1: "µg/m³", P2: "µg/m³", temperature: "°C", humidity: "%", pressure: "Pa" };
  const observedAt = `${String(latest.timestamp).replace(" ", "T")}Z`;
  let match = wanted ? values.find((x) => x.value_type === wanted) : (isHealthCheck ? values[0] : null);
  if (!match && !wanted) match = values[0];

  // Strict channel fidelity: never return temperature when PM2.5 was requested!
  if (!match || !Number.isFinite(Number(match.value))) {
    const avail = values.map((x) => `${x.value_type}=${x.value} ${unitMap[x.value_type] || ""}`).join(", ");
    return finalizeResult({
      sensor: `Sensor.Community ${sensorId}`,
      metric: wanted || metricRaw,
      value: null,
      unit: null,
      observed_at: observedAt,
      values,
      found: false,
      verdict: "Metric not available",
      confidence: 0.78,
      source: "Sensor.Community Airrohr API",
      source_url: url,
      summary: `Sensor.Community sensor ${sensorId} does not report ${wanted || metricRaw}. Available live channels at ${observedAt}: ${avail}. Source: ${url}.`,
      ok: true,
    });
  }

  return finalizeResult({
    sensor: `Sensor.Community ${sensorId}`,
    metric: match.value_type,
    value: Number(match.value),
    unit: unitMap[match.value_type] || "unknown",
    observed_at: observedAt,
    values,
    source: "Sensor.Community Airrohr API",
    source_url: url,
    ok: true,
  });
}

async function queryPegelonline(fetchImpl, stationId) {
  const url = `https://www.pegelonline.wsv.de/webservices/rest-api/v2/stations/${encodeURIComponent(stationId)}/W/currentmeasurement.json`;
  const res = await fetchWithRetry(fetchImpl, url, { headers: { "user-agent": "xyzyr-usgs-sensor/3.0" } }, 0, 5000);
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
    source_url: url,
    ok: true,
  });
}

async function queryUsgsQuake(fetchImpl) {
  const url = "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&limit=1&orderby=time";
  const res = await fetchWithRetry(fetchImpl, url, { headers: { "user-agent": "xyzyr-usgs-sensor/3.0" } }, 0, 5000);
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
    source_url: url,
    ok: true,
  });
}

async function queryOpenMeteo(fetchImpl, lat, lon, metricRaw) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,surface_pressure,wind_speed_10m`;
  const res = await fetchWithRetry(fetchImpl, url, { headers: { "user-agent": "xyzyr-usgs-sensor/3.0" } }, 0, 5000);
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
    source_url: url,
    ok: true,
  });
}

/** Deterministic statistical verification for inline telemetry reading arrays */
function analyzeInlineTelemetry(rawReadings, rawText, thresholdRaw, explicitMin = null, explicitMax = null) {
  const hasExplicitReadings = rawReadings !== null && rawReadings !== undefined && (Array.isArray(rawReadings) ? rawReadings.length > 0 : String(rawReadings).trim() !== "");
  const text = `${rawText || ""} ${thresholdRaw || ""}`;

  // Determine operating bounds first (explicit min/max params take priority over regex parsing)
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
    // Only trust bracketed arrays OR cleanly stripped reading values (never parse device IDs or range clauses!)
    const bracket = String(rawText || "").match(/\[([\d.,\s+-]+)\]/);
    if (bracket) {
      nums = (bracket[1].match(/-?\d+(?:\.\d+)?/g) || []).map(Number).filter((x) => Number.isFinite(x));
    } else {
      const cleaned = String(rawText || "")
        .replace(/\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?Z?\b/g, " ")
        .replace(/(?:range|bounds?|spec|limit|calibration|expected|safe)\s*(?:of|is|:)?\s*-?\d+(?:\.\d+)?\s*(?:to|[-–—])\s*-?\d+(?:\.\d+)?/gi, " ")
        .replace(/between\s+-?\d+(?:\.\d+)?\s+and\s+-?\d+(?:\.\d+)?/gi, " ")
        .replace(/(?:max(?:imum)?|min(?:imum)?|threshold|limit|<=?|>=?|below|under|above|over)\s*:?\s*-?\d+(?:\.\d+)?/gi, " ")
        .replace(/\b[A-Za-z]+[-_]\d+\b/g, " ")
        .replace(/\b(?:device|sensor|node|channel|id)\s+#?\d+\b/gi, " ")
        .replace(/\b(?:pm2\.5|pm10)\b/gi, " ");
      nums = (cleaned.match(/-?\d+(?:\.\d+)?/g) || []).map(Number).filter((x) => Number.isFinite(x));
    }
  }

  if (nums.length === 0) return null;
  if (!hasExplicitReadings && nums.length === 1 && minBound === null && maxBound === null) return null;
  if (!hasExplicitReadings && !/\[[\d.,\s+-]+\]/.test(String(rawText || "")) && minBound === null && maxBound === null) return null;

  const n = nums.length;
  const sorted = [...nums].sort((a, b) => a - b);
  const mean = nums.reduce((a, b) => a + b, 0) / n;
  const variance = nums.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const std = Math.sqrt(variance);
  const median = n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const minVal = sorted[0];
  const maxVal = sorted[n - 1];
  const outValues = nums.filter((v) => (minBound !== null && v < minBound) || (maxBound !== null && v > maxBound));
  const outOfBounds = outValues.length;
  const flatline = n >= 3 && std === 0;
  const outliers = std > 0 ? nums.filter((v) => Math.abs((v - mean) / std) > 2.5).length : 0;
  const anomaly = outOfBounds > 0 || flatline || outliers > 0;
  const verdict = anomaly ? (outOfBounds > 0 ? "out_of_range" : "anomalous") : "within_range";
  const hmacNote = /\bhmac|signature|signed\b/i.test(text)
    ? " Cryptographic HMAC integrity cannot be verified without the shared secret key."
    : "";
  const boundsNote = (minBound !== null || maxBound !== null)
    ? ` against expected range [${minBound ?? "-inf"}, ${maxBound ?? "+inf"}]`
    : "";
  const breachNote = outOfBounds > 0 ? ` Breaching value(s): ${outValues.join(", ")}.` : "";
  const flatNote = flatline ? " Stuck-sensor flatline detected (std=0)." : "";
  const summary = `Verdict: ${verdict.replace(/_/g, " ")}. Analyzed ${n} reading${n === 1 ? "" : "s"}${boundsNote}: mean=${mean.toFixed(4)}, median=${median.toFixed(4)}, std=${std.toFixed(4)}, min=${minVal}, max=${maxVal}, out_of_bounds=${outOfBounds}, z_outliers=${outliers}.${breachNote}${flatNote}${hmacNote}`;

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
    found: true,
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
      version: "3.0.0",
    });
  }

  const sp = url.searchParams;
  const hasQuery = [
    "sensor", "station", "device", "site", "buoy", "id", "sensor_id", "station_id", "site_id",
    "question", "query", "prompt", "q", "text", "readings", "values", "series", "data", "payload", "lat", "lon",
  ].some((k) => sp.has(k));

  if (url.pathname === "/" && request.method === "GET" && !hasQuery) {
    return jsonResponse({
      name: "XYZyrAI Environmental Sensor Telemetry Oracle",
      slug: "xyzyr-usgs-sensor",
      version: "3.0.0",
      intents: ["SENSOR_TELEMETRY_VERIFY_GENERAL"],
      endpoints: [
        "/sensor?sensor=USGS+01646500&metric=streamflow",
        "/sensor?sensor=NWS+station+KSEA&metric=wind+speed",
        "/sensor?sensor=NOAA+NDBC+41029&metric=water+temperature",
        "/telemetry",
        "/health",
      ],
      sources: ["USGS NWIS & OGC", "NOAA NWS & AviationWeather/VATSIM/TGFTP METAR", "NOAA NDBC", "NOAA CO-OPS", "Sensor.Community", "PEGELONLINE", "USGS Earthquake", "Open-Meteo"],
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
  const explicitMetric = pick("metric", "parameter", "param", "variable", "measurement", "quantity", "field", "type");
  let metric = explicitMetric || "streamflow";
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
      found: false,
      verdict: "Not verifiable",
      confidence: 0.72,
      source: "XYZyrAI Sensor Telemetry Verifier",
      summary: "Not verifiable from here: no readings were provided in the request and no supported public feed identifier (USGS, NWS/ICAO METAR, NOAA NDBC, NOAA CO-OPS, Sensor.Community, PEGELONLINE, or lat,lon) was recognized. To verify a private IoT/MQTT sensor, supply its numeric readings with timestamps, expected calibration bounds, and checksum/HMAC key.",
      ok: true,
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
        found: false,
        verdict: "Not verifiable",
        confidence: 0.7,
        source: "XYZyrAI Sensor Telemetry Verifier",
        summary: `Not verifiable: ${err.message}. Private IoT/MQTT sensors require inline readings, expected bounds, and checksum/HMAC verification details.`,
        ok: true,
      }), 200);
    }
    return jsonResponse({ error: err.message }, 400);
  }

  // Detect metric hint from fullText when no explicit metric param was sent
  let hasExplicitMetricHint = Boolean(explicitMetric);
  if (!explicitMetric && fullText) {
    if (/water\s*temp|sea\s*(?:surface\s*)?temp|\bsst\b/i.test(fullText)) { metric = "water temperature"; hasExplicitMetricHint = true; }
    else if (/gage\s*height|gauge\s*height|water\s*level|stage/i.test(fullText)) { metric = "gage height"; hasExplicitMetricHint = true; }
    else if (/stream\s*flow|discharge|flow\s*rate|\bcfs\b/i.test(fullText)) { metric = "streamflow"; hasExplicitMetricHint = true; }
    else if (/wave\s*height|\bwvht\b/i.test(fullText)) { metric = "wave height"; hasExplicitMetricHint = true; }
    else if (/wind/i.test(fullText)) { metric = "wind speed"; hasExplicitMetricHint = true; }
    else if (/pressure|baro|qnh/i.test(fullText)) { metric = "barometric pressure"; hasExplicitMetricHint = true; }
    else if (/humid/i.test(fullText)) { metric = "humidity"; hasExplicitMetricHint = true; }
    else if (/pm\s*2\.?5/i.test(fullText)) { metric = "pm2.5"; hasExplicitMetricHint = true; }
    else if (/pm\s*10/i.test(fullText)) { metric = "pm10"; hasExplicitMetricHint = true; }
    else if (/temp/i.test(fullText)) { metric = "temperature"; hasExplicitMetricHint = true; }
  }
  const isHealthCheck = !hasExplicitMetricHint || /\b(?:reporting|alive|online|heartbeat|fresh|healthy|active|live)\b/i.test(fullText || "");

  try {
    let result;
    if (target.provider === "usgs") result = await queryUsgs(fetchImpl, target.id, metric, isHealthCheck);
    else if (target.provider === "nws") result = await queryNws(fetchImpl, target.id, metric, isHealthCheck);
    else if (target.provider === "ndbc") result = await queryNdbc(fetchImpl, target.id, metric, isHealthCheck);
    else if (target.provider === "coops") result = await queryCoops(fetchImpl, target.id, metric, datum);
    else if (target.provider === "sensorcommunity") result = await querySensorCommunity(fetchImpl, target.id, metric, isHealthCheck);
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
        found: false,
        verdict: "Unavailable",
        confidence: 0.3,
        source: "XYZyrAI Sensor Telemetry Verifier",
        summary: `Upstream feed unavailable for ${sensor} (${metric}): ${err.message}`,
        ok: true,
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
