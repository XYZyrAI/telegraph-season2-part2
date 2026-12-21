import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CACHE_PATH = path.join(ROOT, "private_eval_material", "_sources_cache.json");

const INDICATORS = [
  ["NE.EXP.GNFS.ZS", "exports of goods and services (% of GDP)"],
  ["NE.IMP.GNFS.ZS", "imports of goods and services (% of GDP)"],
  ["BX.KLT.DINV.WD.GD.ZS", "foreign direct investment net inflows (% of GDP)"],
  ["BN.CAB.XOKA.GD.ZS", "current account balance (% of GDP)"],
  ["SP.URB.TOTL.IN.ZS", "urban population share (%)"],
  ["SH.XPD.CHEX.GD.ZS", "current health expenditure (% of GDP)"],
  ["IT.NET.USER.ZS", "internet users (% of population)"],
  ["MS.MIL.XPND.GD.ZS", "military expenditure (% of GDP)"],
  ["NV.IND.TOTL.ZS", "industry value added (% of GDP)"],
  ["SE.XPD.TOTL.GD.ZS", "government education expenditure (% of GDP)"],
];
const COUNTRIES = new Set([
  "USA", "DEU", "FRA", "GBR", "JPN", "CAN", "AUS", "ITA", "ESP", "NLD",
  "CHE", "SWE", "NOR", "KOR", "BRA", "MEX", "IND", "IDN", "THA", "POL",
  "SGP", "FIN", "DNK", "AUT", "BEL", "PRT", "IRL", "NZL", "CHL", "CZE",
  "HUN", "GRC", "COL", "PHL", "VNM", "ZAF", "TUR", "SAU", "ARE", "ISR",
  "MYS", "ROU", "PER", "ARG", "EGY", "NGA", "KEN", "MAR", "PAK", "BGD",
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchUrl(url, maxAttempts = 4) {
  let lastErr;
  for (let i = 1; i <= maxAttempts; i++) {
    try {
      const res = await fetch(url, {
        headers: { accept: "application/json", "user-agent": "xyzyr-macro-loader/1.0" },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [];
    } catch (err) {
      lastErr = err;
      await sleep(250 * i);
    }
  }
  console.warn(`WARN: failed ${url}: ${lastErr?.message}`);
  return [];
}

async function main() {
  const cache = JSON.parse(fs.readFileSync(CACHE_PATH, "utf8"));
  const tasks = [];
  for (const [code, label] of INDICATORS) {
    for (const yr of [2022, 2023]) {
      tasks.push({ code, label, yr });
    }
  }
  const records = [];
  for (let i = 0; i < tasks.length; i += 4) {
    const batch = tasks.slice(i, i + 4);
    await Promise.all(
      batch.map(async ({ code, label, yr }) => {
        const url = `https://api.worldbank.org/v2/country/all/indicator/${encodeURIComponent(code)}?date=${yr}&per_page=300&format=json`;
        const rows = await fetchUrl(url);
        let kept = 0;
        for (const r of rows) {
          const iso3 = r?.countryiso3code;
          if (!COUNTRIES.has(iso3) || r.value === null || r.value === undefined) continue;
          records.push({
            iso3,
            country: r.country?.value || iso3,
            indicator: code,
            label,
            year: yr,
            value: Number(Number(r.value).toFixed(3)),
            url: `https://api.worldbank.org/v2/country/${iso3}/indicator/${code}?date=${yr}&format=json`,
          });
          kept++;
        }
        console.log(`${code} ${yr}: kept ${kept}`);
      })
    );
  }
  cache.wb = records;
  cache.wbFetchedAt = new Date().toISOString();
  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), "utf8");
  console.log(`Updated cache wb=${records.length}, btc=${cache.btc.length}, cves=${cache.cves.length}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
