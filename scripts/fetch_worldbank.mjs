#!/usr/bin/env node
/**
 * Shared World Bank Open Data API v2 fetcher for adapter datasets and eval material.
 * Reuses Node's TLS/HTTP2 keep-alive pool with short timeouts and exponential jitter retries.
 *
 * Usage:
 *   node scripts/fetch_worldbank.mjs '<json_payload>'
 * Input JSON:
 *   { "indicators": ["SL.UEM.TOTL.ZS", ...], "years": [2014, ...], "countries": ["USA", ...] }
 * Output JSON (stdout):
 *   { "USA|SL.UEM.TOTL.ZS|2014": ["United States", 6.168], ... }
 */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchUrl(url, maxAttempts = 6) {
  let lastErr;
  for (let i = 1; i <= maxAttempts; i++) {
    try {
      const res = await fetch(url, {
        headers: { accept: "application/json", "user-agent": "xyzyr-macro-loader/1.0" },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [];
    } catch (err) {
      lastErr = err;
      await sleep(250 * i);
    }
  }
  console.error(`WARN: failed ${url}: ${lastErr?.message}`);
  return [];
}

async function main() {
  const rawArg = process.argv[2];
  if (!rawArg) throw new Error("Expected JSON payload argument");
  const { indicators, years, countries } = JSON.parse(rawArg);
  const want = new Set(countries);
  const out = {};

  for (const code of indicators) {
    for (const yr of years) {
      const url = `https://api.worldbank.org/v2/country/all/indicator/${encodeURIComponent(code)}?date=${yr}&per_page=300&format=json`;
      const rows = await fetchUrl(url);
      for (const r of rows) {
        const iso3 = r?.countryiso3code;
        if (want.has(iso3) && r.value !== null && r.value !== undefined) {
          out[`${iso3}|${code}|${yr}`] = [r.country?.value || iso3, Number(Number(r.value).toFixed(3))];
        }
      }
      await sleep(100);
    }
  }
  process.stdout.write(JSON.stringify(out));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
