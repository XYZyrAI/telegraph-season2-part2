#!/usr/bin/env node
/**
 * Fetch 100% REAL public-API ground-truth records for Track 02 lora-v3 adapters:
 *   1. VULNERABILITY_TRIAGE: Real CVEs from services.nvd.nist.gov (CVSS v3.1, severity, vector, CWE, description)
 *   2. MINING_HASHPRICE_VERIFY: Real Bitcoin blocks + historical BTC/USD from mempool.space
 *   3. ROUTE_ETA: Real driving routes from router.project-osrm.org (exact duration s, distance m)
 *
 * Saves strictly inside adapters/data_v3/raw_*.json (never touches eval_material/ or private_eval_material/).
 */
import fs from "node:fs";
import path from "node:path";

const OUT_DIR = path.resolve("adapters/data_v3");
fs.mkdirSync(OUT_DIR, { recursive: true });

const UA = { "User-Agent": "XYZyrAI-adapter-v3/1.0" };

async function fetchJson(url, retries = 3, timeoutMs = 15000) {
  for (let i = 0; i < retries; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeoutMs) });
      if (r.ok) return await r.json();
      if (r.status === 429 || r.status >= 500) {
        await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
        continue;
      }
      throw new Error(`HTTP ${r.status} for ${url}`);
    } catch (e) {
      if (i === retries - 1) throw e;
      await new Promise((res) => setTimeout(res, 1200 * (i + 1)));
    }
  }
}

async function fetchNvdCves() {
  const out = [];
  // Fetch several recent slices of CVEs (diverse years/products/severities, real CVSS v3.1)
  const startDates = [
    ["2025-01-01T00:00:00.000", "2025-01-20T00:00:00.000"],
    ["2025-06-01T00:00:00.000", "2025-06-20T00:00:00.000"],
    ["2025-11-01T00:00:00.000", "2025-11-20T00:00:00.000"],
    ["2026-03-01T00:00:00.000", "2026-03-20T00:00:00.000"],
    ["2026-08-01T00:00:00.000", "2026-08-20T00:00:00.000"],
  ];
  for (const [pubStart, pubEnd] of startDates) {
    const url = `https://services.nvd.nist.gov/rest/json/cves/2.0?pubStartDate=${pubStart}&pubEndDate=${pubEnd}&resultsPerPage=250`;
    try {
      const data = await fetchJson(url, 3, 25000);
      for (const item of data.vulnerabilities || []) {
        const cve = item.cve;
        const m31 = cve.metrics?.cvssMetricV31?.[0]?.cvssData || cve.metrics?.cvssMetricV30?.[0]?.cvssData;
        if (!m31 || !m31.baseScore || !m31.baseSeverity) continue;
        const desc = (cve.descriptions || []).find((d) => d.lang === "en")?.value || "";
        if (desc.length < 40) continue;
        const cwe = cve.weaknesses?.[0]?.description?.find((d) => d.lang === "en")?.value || "NVD-CWE-noinfo";
        out.push({
          id: cve.id,
          published: (cve.published || "").slice(0, 10),
          score: Number(m31.baseScore),
          severity: String(m31.baseSeverity).toUpperCase(),
          vector: m31.vectorString || "",
          cwe,
          description: desc.replace(/\s+/g, " ").trim().slice(0, 280),
        });
      }
      console.log(`NVD ${pubStart.slice(0, 7)} -> total so far: ${out.length}`);
      await new Promise((r) => setTimeout(r, 1200)); // respect NVD public rate limit
    } catch (e) {
      console.warn(`NVD slice ${pubStart} failed: ${e.message}`);
    }
  }
  const uniq = [...new Map(out.map((c) => [c.id, c])).values()];
  fs.writeFileSync(path.join(OUT_DIR, "raw_cves.json"), JSON.stringify(uniq, null, 2));
  console.log(`Saved ${uniq.length} unique real CVEs -> raw_cves.json`);
}

function blockSubsidyBtc(height) {
  const halvings = Math.floor(height / 210000);
  if (halvings >= 64) return 0;
  return 50 / Math.pow(2, halvings);
}

async function fetchMempoolBlocks() {
  // Sample blocks spanning 2021-2026 across 2 halving epochs (6.25 -> 3.125 BTC)
  const tips = [];
  for (let h = 680000; h <= 965000; h += 4200) tips.push(h);
  const blocks = [];
  const priceCache = new Map();

  async function getDayPrice(ts) {
    const day = Math.floor(ts / 86400) * 86400;
    if (priceCache.has(day)) return priceCache.get(day);
    try {
      const p = await fetchJson(`https://mempool.space/api/v1/historical-price?currency=USD&timestamp=${day}`, 2, 10000);
      const usd = p?.prices?.[0]?.USD;
      if (usd) {
        priceCache.set(day, Number(usd));
        return Number(usd);
      }
    } catch {}
    return null;
  }

  for (let i = 0; i < tips.length; i += 4) {
    const slice = tips.slice(i, i + 4);
    await Promise.all(
      slice.map(async (startH) => {
        try {
          const arr = await fetchJson(`https://mempool.space/api/v1/blocks/${startH}`, 2, 12000);
          for (const b of arr.slice(0, 12)) {
            const sub = blockSubsidyBtc(b.height);
            const feeBtc = ((b.extras?.totalFees || 0) / 1e8);
            const revBtc = sub + feeBtc;
            const diff = Number(b.difficulty || 0);
            if (!diff) continue;
            // Network hashrate approx (H/s) = difficulty * 2^32 / 600
            const netHs = (diff * 4294967296) / 600;
            const netPh = netHs / 1e15;
            // Daily BTC per PH/s (assuming 144 blocks/day at this block's revenue)
            const btcPerPhDay = (revBtc * 144) / netPh;
            const satsPerPhDay = btcPerPhDay * 1e8;
            const usdPrice = await getDayPrice(b.timestamp);
            if (!usdPrice) continue;
            const usdPerPhDay = btcPerPhDay * usdPrice;
            blocks.push({
              height: b.height,
              date: new Date(b.timestamp * 1000).toISOString().slice(0, 10),
              timestamp: b.timestamp,
              difficulty: Math.round(diff),
              subsidy_btc: Number(sub.toFixed(8)),
              fees_btc: Number(feeBtc.toFixed(6)),
              reward_btc: Number(revBtc.toFixed(6)),
              tx_count: b.tx_count,
              btc_usd: Number(usdPrice.toFixed(2)),
              sats_per_ph_day: Number(satsPerPhDay.toFixed(2)),
              usd_per_ph_day: Number(usdPerPhDay.toFixed(2)),
              net_eh_s: Number((netHs / 1e18).toFixed(2)),
            });
          }
        } catch (e) {
          console.warn(`mempool ${startH}: ${e.message}`);
        }
      })
    );
  }
  const uniq = [...new Map(blocks.map((b) => [b.height, b])).values()].sort((a, b) => a.height - b.height);
  fs.writeFileSync(path.join(OUT_DIR, "raw_btc_blocks.json"), JSON.stringify(uniq, null, 2));
  console.log(`Saved ${uniq.length} unique real Bitcoin blocks -> raw_btc_blocks.json`);
}

const CITIES = [
  ["Berlin, DE", 13.405, 52.52], ["Munich, DE", 11.582, 48.135], ["Hamburg, DE", 9.9937, 53.5511],
  ["Frankfurt, DE", 8.6821, 50.1109], ["Cologne, DE", 6.9603, 50.9375], ["Stuttgart, DE", 9.1829, 48.7758],
  ["Paris, FR", 2.3522, 48.8566], ["Lyon, FR", 4.8357, 45.764], ["Marseille, FR", 5.3698, 43.2965],
  ["Bordeaux, FR", -0.5792, 44.8378], ["Lille, FR", 3.0573, 50.6292], ["Toulouse, FR", 1.4442, 43.6047],
  ["Amsterdam, NL", 4.9041, 52.3676], ["Rotterdam, NL", 4.4777, 51.9244], ["Brussels, BE", 4.3517, 50.8503],
  ["Zurich, CH", 8.5417, 47.3769], ["Vienna, AT", 16.3738, 48.2082], ["Prague, CZ", 14.4378, 50.0755],
  ["Milan, IT", 9.19, 45.4642], ["Rome, IT", 12.4964, 41.9028], ["Madrid, ES", -3.7038, 40.4168],
  ["Barcelona, ES", 2.1734, 41.3851], ["Lisbon, PT", -9.1393, 38.7223],
  ["New York, NY", -74.006, 40.7128], ["Boston, MA", -71.0589, 42.3601], ["Philadelphia, PA", -75.1652, 39.9526],
  ["Washington, DC", -77.0369, 38.9072], ["Baltimore, MD", -76.6122, 39.2904], ["Atlanta, GA", -84.388, 33.749],
  ["Charlotte, NC", -80.8431, 35.2271], ["Miami, FL", -80.1918, 25.7617], ["Orlando, FL", -81.3792, 28.5383],
  ["Chicago, IL", -87.6298, 41.8781], ["Detroit, MI", -83.0458, 42.3314], ["Minneapolis, MN", -93.265, 44.9778],
  ["Dallas, TX", -96.797, 32.7767], ["Houston, TX", -95.3698, 29.7604], ["Austin, TX", -97.7431, 30.2672],
  ["San Antonio, TX", -98.4936, 29.4241], ["Denver, CO", -104.9903, 39.7392], ["Phoenix, AZ", -112.074, 33.4484],
  ["Las Vegas, NV", -115.1398, 36.1699], ["Los Angeles, CA", -118.2437, 34.0522], ["San Diego, CA", -117.1611, 32.7157],
  ["San Francisco, CA", -122.4194, 37.7749], ["San Jose, CA", -121.8863, 37.3382], ["Seattle, WA", -122.3321, 47.6062],
  ["Portland, OR", -122.6765, 45.5152], ["ORD Airport", -87.9048, 41.9742], ["JFK Airport", -73.7781, 40.6413],
  ["LAX Airport", -118.4085, 33.9416], ["SFO Airport", -122.379, 37.6213],
];

async function fetchOsrmRoutes() {
  // Choose 180 realistic regional pairs (EU<->EU, US<->US) so driving routes actually exist!
  const eu = CITIES.slice(0, 23);
  const us = CITIES.slice(23);
  const pairs = [];
  for (let i = 0; i < eu.length; i++) {
    for (let j = i + 1; j < eu.length; j++) {
      if ((i + j) % 2 === 0) pairs.push([eu[i], eu[j]]);
    }
  }
  for (let i = 0; i < us.length; i++) {
    for (let j = i + 1; j < us.length; j++) {
      const dist = Math.hypot(us[i][1] - us[j][1], us[i][2] - us[j][2]);
      if (dist > 0.25 && dist < 16 && (i * 7 + j * 3) % 3 === 0) pairs.push([us[i], us[j]]);
    }
  }
  // Shuffle deterministically & cap at 260
  const selected = pairs.slice(0, 260);
  const routes = [];
  for (let i = 0; i < selected.length; i += 6) {
    const batch = selected.slice(i, i + 6);
    await Promise.all(
      batch.map(async ([a, b]) => {
        const url = `https://router.project-osrm.org/route/v1/driving/${a[1]},${a[2]};${b[1]},${b[2]}?overview=false`;
        try {
          const d = await fetchJson(url, 2, 10000);
          const rt = d.routes?.[0];
          if (rt && rt.duration > 60 && rt.distance > 1000) {
            routes.push({
              origin: a[0],
              destination: b[0],
              origin_coord: `${a[2]},${a[1]}`,
              dest_coord: `${b[2]},${b[1]}`,
              duration_s: Math.round(rt.duration),
              duration_min: Number((rt.duration / 60).toFixed(1)),
              distance_km: Number((rt.distance / 1000).toFixed(2)),
              distance_mi: Number((rt.distance / 1609.344).toFixed(2)),
            });
          }
        } catch {}
      })
    );
  }
  fs.writeFileSync(path.join(OUT_DIR, "raw_routes.json"), JSON.stringify(routes, null, 2));
  console.log(`Saved ${routes.length} unique real OSRM routes -> raw_routes.json`);
}

await Promise.all([fetchNvdCves(), fetchMempoolBlocks(), fetchOsrmRoutes()]);
