/**
 * xyzyr-macro-econ — Macroeconomic Indicator Miner (MACRO_ECONOMIC_INDICATOR_GENERAL)
 * Authoritative World Bank Open Data API v2 oracle (default SL.UEM.TOTL.ZS unemployment rate,
 * plus inflation FP.CPI.TOTL.ZG and GDP growth NY.GDP.MKTP.KD.ZG) with deterministic country
 * resolution and World Bank fallback lookup.
 */

const INDICATOR_MAP = {
  "unemployment rate": { code: "SL.UEM.TOTL.ZS", label: "Unemployment rate (% of total labor force)" },
  "sl.uem.totl.zs": { code: "SL.UEM.TOTL.ZS", label: "Unemployment rate (% of total labor force)" },
  unemployment: { code: "SL.UEM.TOTL.ZS", label: "Unemployment rate (% of total labor force)" },
  inflation: { code: "FP.CPI.TOTL.ZG", label: "Inflation, consumer prices (annual %)" },
  cpi: { code: "FP.CPI.TOTL.ZG", label: "Inflation, consumer prices (annual %)" },
  "fp.cpi.totl.zg": { code: "FP.CPI.TOTL.ZG", label: "Inflation, consumer prices (annual %)" },
  "gdp growth": { code: "NY.GDP.MKTP.KD.ZG", label: "GDP growth (annual %)" },
  "ny.gdp.mktp.kd.zg": { code: "NY.GDP.MKTP.KD.ZG", label: "GDP growth (annual %)" },
};

const COUNTRY_ALIASES = {
  us: "USA", usa: "USA", "united states": "USA", "united states of america": "USA", america: "USA",
  uk: "GBR", gb: "GBR", gbr: "GBR", "united kingdom": "GBR", britain: "GBR", "great britain": "GBR",
  de: "DEU", deu: "DEU", germany: "DEU",
  fr: "FRA", fra: "FRA", france: "FRA",
  jp: "JPN", jpn: "JPN", japan: "JPN",
  cn: "CHN", chn: "CHN", china: "CHN",
  in: "IND", ind: "IND", india: "IND",
  ca: "CAN", can: "CAN", canada: "CAN",
  au: "AUS", aus: "AUS", australia: "AUS",
  br: "BRA", bra: "BRA", brazil: "BRA",
  kr: "KOR", kor: "KOR", "south korea": "KOR", "republic of korea": "KOR",
  it: "ITA", ita: "ITA", italy: "ITA",
  es: "ESP", esp: "ESP", spain: "ESP",
  nl: "NLD", nld: "NLD", netherlands: "NLD",
  ch: "CHE", che: "CHE", switzerland: "CHE",
  se: "SWE", swe: "SWE", sweden: "SWE",
  sg: "SGP", sgp: "SGP", singapore: "SGP",
  th: "THA", tha: "THA", thailand: "THA",
  mx: "MEX", mex: "MEX", mexico: "MEX",
  id: "IDN", idn: "IDN", indonesia: "IDN",
  eu: "EUU", euu: "EUU", "european union": "EUU",
  world: "WLD", wld: "WLD", global: "WLD",
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=300",
    },
  });
}

export function resolveIndicator(raw) {
  const norm = String(raw || "unemployment rate").trim().toLowerCase();
  if (INDICATOR_MAP[norm]) return INDICATOR_MAP[norm];
  if (/^[a-z]{2}\.[a-z0-9_.]+$/i.test(String(raw || "").trim())) {
    const code = String(raw).trim().toUpperCase();
    return { code, label: code };
  }
  return null;
}

export async function resolveCountryIso3(fetchImpl, rawCountry) {
  const clean = String(rawCountry || "").trim();
  if (!clean) throw new Error("country is required");
  const lower = clean.toLowerCase();
  if (COUNTRY_ALIASES[lower]) return COUNTRY_ALIASES[lower];
  if (/^[A-Za-z]{2,3}$/.test(clean)) return clean.toUpperCase();

  // Dynamic World Bank country lookup
  const res = await fetchImpl("https://api.worldbank.org/v2/country?per_page=400&format=json", {
    headers: { accept: "application/json", "user-agent": "xyzyr-macro-econ/1.0" },
  });
  if (!res.ok) throw new Error(`World Bank country directory HTTP ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data) ? data[1] || [] : [];
  const exact = list.find(
    (c) =>
      String(c.name || "").toLowerCase() === lower ||
      String(c.id || "").toLowerCase() === lower ||
      String(c.iso2Code || "").toLowerCase() === lower
  );
  if (exact?.id) return exact.id;
  const partial = list.find((c) => String(c.name || "").toLowerCase().includes(lower));
  if (partial?.id) return partial.id;
  throw new Error(`unrecognized country "${clean}"`);
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "xyzyr-macro-econ",
      intents: ["MACRO_ECONOMIC_INDICATOR_GENERAL"],
      version: "1.0.0",
    });
  }
  if (url.pathname === "/" && request.method === "GET" && !url.searchParams.has("country")) {
    return jsonResponse({
      name: "XYZyrAI Macroeconomic Indicator Oracle",
      slug: "xyzyr-macro-econ",
      intents: ["MACRO_ECONOMIC_INDICATOR_GENERAL"],
      supported_indicators: ["unemployment rate", "inflation", "cpi", "gdp growth"],
      endpoints: ["/macro?indicator=unemployment+rate&country=USA&year=2023", "/health"],
      source: "World Bank Open Data API v2",
    });
  }
  if (url.pathname !== "/macro" && url.pathname !== "/") {
    return jsonResponse({ error: "not found" }, 404);
  }

  let indicatorRaw = url.searchParams.get("indicator") || "unemployment rate";
  let countryRaw = url.searchParams.get("country");
  let yearRaw = url.searchParams.get("year");
  if (request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    indicatorRaw = body?.indicator ?? indicatorRaw;
    countryRaw = body?.country ?? countryRaw;
    yearRaw = body?.year ?? yearRaw;
  }

  const ind = resolveIndicator(indicatorRaw);
  if (!ind) {
    return jsonResponse(
      { error: `unsupported indicator "${indicatorRaw}". Allowed: unemployment rate, inflation, cpi, gdp growth` },
      400
    );
  }
  if (!countryRaw || !String(countryRaw).trim()) {
    return jsonResponse({ error: "country is required (ISO2, ISO3, or country name)" }, 400);
  }

  let year = null;
  if (yearRaw !== null && yearRaw !== undefined && String(yearRaw).trim() !== "") {
    const y = Number(String(yearRaw).trim());
    if (!Number.isInteger(y) || y < 1960 || y > 2100) {
      return jsonResponse({ error: "year must be an integer between 1960 and 2100" }, 400);
    }
    year = y;
  }

  let iso3;
  try {
    iso3 = await resolveCountryIso3(fetchImpl, countryRaw);
  } catch (err) {
    return jsonResponse({ error: err.message }, 404);
  }

  const wbUrl = year !== null
    ? `https://api.worldbank.org/v2/country/${encodeURIComponent(iso3)}/indicator/${encodeURIComponent(ind.code)}?date=${year}&format=json`
    : `https://api.worldbank.org/v2/country/${encodeURIComponent(iso3)}/indicator/${encodeURIComponent(ind.code)}?mrv=10&format=json`;

  try {
    const res = await fetchImpl(wbUrl, {
      headers: { accept: "application/json", "user-agent": "xyzyr-macro-econ/1.0" },
    });
    if (!res.ok) return jsonResponse({ error: `World Bank API HTTP ${res.status}` }, 502);
    const payload = await res.json();
    if (Array.isArray(payload) && payload[0]?.message) {
      return jsonResponse({ error: payload[0].message?.[0]?.value || "World Bank query error" }, 404);
    }
    const rows = Array.isArray(payload) ? payload[1] || [] : [];
    const obs = rows.find((r) => r && r.value !== null && r.value !== undefined);
    if (!obs) {
      return jsonResponse(
        { error: `no non-null World Bank observation for ${ind.code} (${iso3}${year ? `, ${year}` : ""})` },
        404
      );
    }
    return jsonResponse({
      rate_pct: Number(Number(obs.value).toFixed(6)),
      indicator: indicatorRaw,
      indicator_code: obs.indicator?.id || ind.code,
      indicator_name: obs.indicator?.value || ind.label,
      country: obs.countryiso3code || iso3,
      country_name: obs.country?.value || countryRaw,
      year: Number.parseInt(obs.date, 10),
      unit: "percent",
      source: `World Bank Open Data (${obs.indicator?.id || ind.code})`,
      last_updated: payload[0]?.lastupdated || null,
      status: "ok",
    });
  } catch (err) {
    return jsonResponse({ error: err.message }, 502);
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
