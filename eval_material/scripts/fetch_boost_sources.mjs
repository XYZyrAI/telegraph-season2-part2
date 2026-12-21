#!/usr/bin/env node
/**
 * Fetch live keyless public API facts for Track 03 evaluation pool boost batches:
 *   1. mempool.space (Bitcoin blocks spanning 2018-2026 across 3 halving epochs)
 *   2. api.worldbank.org (8 macro indicators distinct from earlier 3, across 2019-2024)
 *   3. cveawg.mitre.org (real CVE records with CVSS scores & affected products)
 *
 * Writes ONLY to gitignored private_eval_material/_sources_cache.json.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = path.join(ROOT, "private_eval_material", "_sources_cache.json");

async function fetchJson(url, timeoutMs = 12000) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "User-Agent": "xyzyr-evalpool-boost/2.0", Accept: "application/json" },
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return r.json();
}

async function fetchBitcoinBlocks() {
  // Diverse heights across 2018-2026 (avoiding existing 850014, 875014, 900014, 925014 range)
  const anchors = [
    525000, 565000, 605000, 632000, 668000, 704000,
    742000, 778000, 808000, 839999, 845000, 862000,
    888000, 912000, 922000, 932000,
  ];
  const blocks = [];
  for (let i = 0; i < anchors.length; i += 4) {
    const batch = anchors.slice(i, i + 4);
    await Promise.all(
      batch.map(async (h) => {
        try {
          const arr = await fetchJson(`https://mempool.space/api/v1/blocks/${h}`);
          if (Array.isArray(arr) && arr[0]) {
            const b = arr[0];
            blocks.push({
              height: b.height,
              id: b.id,
              timestamp: b.timestamp,
              difficulty: b.difficulty,
              tx_count: b.tx_count,
              size: b.size,
              weight: b.weight,
              reward: b.extras?.reward ?? null,
              totalFees: b.extras?.totalFees ?? null,
              medianFee: b.extras?.medianFee ?? null,
              pool: b.extras?.pool?.name ?? "Unknown",
              url: `https://mempool.space/block/${b.id}`,
            });
          }
          // Also pick 4th and 8th block in the 10-block slice for wider pool/fee spread
          for (const idx of [4, 8]) {
            const b2 = arr[idx];
            if (b2) {
              blocks.push({
                height: b2.height,
                id: b2.id,
                timestamp: b2.timestamp,
                difficulty: b2.difficulty,
                tx_count: b2.tx_count,
                size: b2.size,
                weight: b2.weight,
                reward: b2.extras?.reward ?? null,
                totalFees: b2.extras?.totalFees ?? null,
                medianFee: b2.extras?.medianFee ?? null,
                pool: b2.extras?.pool?.name ?? "Unknown",
                url: `https://mempool.space/block/${b2.id}`,
              });
            }
          }
        } catch (e) {
          console.warn(`mempool anchor ${h} failed: ${e.message}`);
        }
      })
    );
  }
  const seen = new Set();
  return blocks
    .filter((b) => {
      if (seen.has(b.height)) return false;
      // Avoid 850000-850020, 875000-875020, 900000-900020, 925000-925020 (existing batch)
      for (const a of [850014, 875014, 900014, 925014]) {
        if (Math.abs(b.height - a) < 30) return false;
      }
      seen.add(b.height);
      return true;
    })
    .sort((a, b) => a.height - b.height);
}

async function fetchWorldBank() {
  // Fresh indicators NOT in the original batch (original used SL.UEM.TOTL.ZS, FP.CPI.TOTL.ZG, NY.GDP.MKTP.KD.ZG 2023-2024)
  const indicators = [
    ["GC.DOD.TOTL.GD.ZS", "central government debt (% of GDP)"],
    ["NE.EXP.GNFS.ZS", "exports of goods and services (% of GDP)"],
    ["NE.IMP.GNFS.ZS", "imports of goods and services (% of GDP)"],
    ["BX.KLT.DINV.WD.GD.ZS", "foreign direct investment net inflows (% of GDP)"],
    ["BN.CAB.XOKA.GD.ZS", "current account balance (% of GDP)"],
    ["SP.URB.TOTL.IN.ZS", "urban population share (%)"],
    ["SE.XPD.TOTL.GD.ZS", "government education expenditure (% of GDP)"],
    ["SH.XPD.CHEX.GD.ZS", "current health expenditure (% of GDP)"],
    ["IT.NET.USER.ZS", "internet users (% of population)"],
    ["FR.INR.RINR", "real interest rate (%)"],
    ["MS.MIL.XPND.GD.ZS", "military expenditure (% of GDP)"],
    ["NV.IND.TOTL.ZS", "industry value added (% of GDP)"],
  ];
  const countries = [
    "USA", "DEU", "FRA", "GBR", "JPN", "CAN", "AUS", "ITA", "ESP", "NLD",
    "CHE", "SWE", "NOR", "KOR", "BRA", "MEX", "IND", "IDN", "THA", "POL",
    "SGP", "FIN", "DNK", "AUT", "BEL", "PRT", "IRL", "NZL", "CHL", "CZE",
    "HUN", "GRC", "COL", "PHL", "VNM", "ZAF", "TUR", "SAU", "ARE", "ISR",
    "MYS", "ROU", "PER", "ARG", "EGY", "NGA", "KEN", "MAR", "PAK", "BGD",
  ];
  const records = [];
  const cStr = countries.join(";");
  for (const [code, label] of indicators) {
    try {
      const url = `https://api.worldbank.org/v2/country/${cStr}/indicator/${code}?date=2019:2024&format=json&per_page=500`;
      const data = await fetchJson(url, 15000);
      const rows = Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [];
      for (const r of rows) {
        if (r.value === null || r.value === undefined) continue;
        const iso3 = r.countryiso3code || r.country?.id;
        if (!iso3 || iso3.length !== 3) continue;
        const yr = parseInt(r.date, 10);
        if (!yr) continue;
        records.push({
          iso3,
          country: r.country?.value || iso3,
          indicator: code,
          label,
          year: yr,
          value: Number(r.value),
          url: `https://api.worldbank.org/v2/country/${iso3}/indicator/${code}?date=${yr}&format=json`,
        });
      }
    } catch (e) {
      console.warn(`worldbank ${code} failed: ${e.message}`);
    }
  }
  return records;
}

async function fetchCves() {
  // Real, well-documented CVEs across ecosystems (web, OS, k8s, TLS, DB, cloud, SSH, supply-chain)
  const cveIds = [
    "CVE-2024-3094", "CVE-2024-6387", "CVE-2024-21626", "CVE-2024-23897",
    "CVE-2024-3400", "CVE-2024-1709", "CVE-2024-4577", "CVE-2024-38077",
    "CVE-2024-27198", "CVE-2024-47575", "CVE-2024-0012", "CVE-2024-20353",
    "CVE-2024-21887", "CVE-2024-40711", "CVE-2024-50623", "CVE-2024-3273",
    "CVE-2023-44487", "CVE-2023-34362", "CVE-2023-4966", "CVE-2023-23397",
    "CVE-2023-46604", "CVE-2023-27997", "CVE-2023-38545", "CVE-2023-4863",
    "CVE-2023-20198", "CVE-2023-3519", "CVE-2023-4911", "CVE-2023-22515",
    "CVE-2023-42793", "CVE-2023-36884", "CVE-2022-22965", "CVE-2022-1388",
    "CVE-2022-26134", "CVE-2022-0847", "CVE-2022-30190", "CVE-2022-41040",
    "CVE-2022-40684", "CVE-2022-42475", "CVE-2021-44228", "CVE-2021-4034",
    "CVE-2021-3156", "CVE-2021-26855", "CVE-2021-34527", "CVE-2021-22986",
    "CVE-2021-41773", "CVE-2020-1472", "CVE-2020-0601", "CVE-2020-5902",
    "CVE-2019-19781", "CVE-2019-0708", "CVE-2024-21762", "CVE-2024-24919",
    "CVE-2024-28995", "CVE-2024-29847", "CVE-2024-38816", "CVE-2024-4367",
    "CVE-2024-6670", "CVE-2024-7593", "CVE-2024-8956", "CVE-2024-9474",
    "CVE-2024-1086", "CVE-2024-38063", "CVE-2024-43491", "CVE-2024-55591",
    "CVE-2025-0282", "CVE-2025-24813", "CVE-2025-31324", "CVE-2025-29927",
    "CVE-2025-21333", "CVE-2025-24085", "CVE-2025-0108", "CVE-2025-2304",
  ];
  const out = [];
  for (let i = 0; i < cveIds.length; i += 8) {
    const batch = cveIds.slice(i, i + 8);
    await Promise.all(
      batch.map(async (id) => {
        try {
          const j = await fetchJson(`https://cveawg.mitre.org/api/cve/${id}`, 10000);
          const cna = j.containers?.cna || {};
          const adpList = j.containers?.adp || [];
          const desc = (cna.descriptions || []).find((d) => d.lang?.startsWith("en"))?.value || "";
          const affected = (cna.affected || [])[0] || {};
          const vendor = affected.vendor || "";
          const product = affected.product || "";
          let cvss = null;
          let severity = null;
          let vector = null;
          const allMetrics = [...(cna.metrics || [])];
          for (const adp of adpList) allMetrics.push(...(adp.metrics || []));
          for (const m of allMetrics) {
            const v = m.cvssV3_1 || m.cvssV3_0 || m.cvssV4_0;
            if (v && typeof v.baseScore === "number") {
              cvss = v.baseScore;
              severity = v.baseSeverity || null;
              vector = v.vectorString || null;
              break;
            }
          }
          if (desc && cvss !== null) {
            out.push({
              id,
              vendor,
              product,
              cvss,
              severity: severity || (cvss >= 9 ? "CRITICAL" : cvss >= 7 ? "HIGH" : cvss >= 4 ? "MEDIUM" : "LOW"),
              vector,
              summary: desc.replace(/\s+/g, " ").trim().slice(0, 260),
              datePublished: (j.cveMetadata?.datePublished || "").slice(0, 10),
              url: `https://cveawg.mitre.org/api/cve/${id}`,
            });
          }
        } catch (e) {
          // silently skip missing/404 CVEs
        }
      })
    );
  }
  return out;
}

async function main() {
  console.log("Fetching Bitcoin blocks (mempool.space)...");
  const btc = await fetchBitcoinBlocks();
  console.log(`  got ${btc.length} blocks`);

  console.log("Fetching World Bank indicators (api.worldbank.org)...");
  const wb = await fetchWorldBank();
  console.log(`  got ${wb.length} observations`);

  console.log("Fetching real CVEs (cveawg.mitre.org)...");
  const cves = await fetchCves();
  console.log(`  got ${cves.length} CVE records with CVSS`);

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ btc, wb, cves, fetchedAt: new Date().toISOString() }, null, 2), "utf8");
  console.log(`Saved cache -> ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
