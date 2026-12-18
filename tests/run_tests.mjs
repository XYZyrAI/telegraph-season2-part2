#!/usr/bin/env node
/**
 * Reproducible unit + optional live test suite for all 5 XYZyrAI Miners.
 * Usage:
 *   node tests/run_tests.mjs         # offline deterministic mocked tests
 *   node tests/run_tests.mjs --live  # also calls live upstream APIs
 */

import assert from "node:assert/strict";
import zlib from "node:zlib";

import { handleRequest as btcHandler, computeBlockSubsidySats, computeHashprice } from "../miners/btc-hashprice/worker.js";
import { handleRequest as gridHandler, parseCaisoCsv, resolveZone } from "../miners/grid-power/worker.js";
import { handleRequest as etaHandler, parseCoordinatePair } from "../miners/route-eta/worker.js";
import { handleRequest as macroHandler, resolveIndicator } from "../miners/macro-econ/worker.js";
import { handleRequest as valHandler, normalizeValidatorId } from "../miners/eth-validator/worker.js";
import { handleRequest as sensorHandler, classifySensor } from "../miners/usgs-sensor/worker.js";

const LIVE = process.argv.includes("--live");
let passed = 0;

async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

function makeFakeZip(filename, contentStr) {
  const nameBuf = Buffer.from(filename, "utf8");
  const comp = zlib.deflateRawSync(Buffer.from(contentStr, "utf8"));
  const uncompLen = Buffer.byteLength(contentStr, "utf8");

  // Local file header (30 + fname)
  const local = Buffer.alloc(30 + nameBuf.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(uncompLen, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(local, 30);

  // Central directory header (46 + fname)
  const cd = Buffer.alloc(46 + nameBuf.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(comp.length, 20);
  cd.writeUInt32LE(uncompLen, 24);
  cd.writeUInt16LE(nameBuf.length, 28);
  cd.writeUInt32LE(0, 42); // localHeaderOffset
  nameBuf.copy(cd, 46);

  const cdOffset = local.length + comp.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([local, comp, cd, eocd]);
}

// 1. BTC Hashprice unit tests
await test("btc-hashprice: subsidy halvings & deterministic hashprice math", async () => {
  assert.equal(computeBlockSubsidySats(0), 5_000_000_000);
  assert.equal(computeBlockSubsidySats(840_000), 312_500_000);
  const res = computeHashprice({
    height: 870000,
    difficulty: 101646843652785.2,
    rewardSats: 315844267,
    btcUsd: 90000,
  });
  assert.equal(res.block_height, 870000);
  assert.ok(res.hashrate_eh_s > 700 && res.hashrate_eh_s < 760);
  assert.ok(res.hashprice_sats_per_ph_day > 60000 && res.hashprice_sats_per_ph_day < 65000);
  assert.ok(res.hashprice_usd_per_ph_day > 50);
});

await test("btc-hashprice: mocked HTTP handler + blockstream fallback", async () => {
  const mockFetch = async (url) => {
    if (url.includes("mempool.space")) return new Response("err", { status: 503 });
    if (url.endsWith("/blocks/tip/height")) return new Response("880000");
    if (url.endsWith("/block-height/870000")) return new Response("000000hash870");
    if (url.endsWith("/block/000000hash870")) {
      return new Response(JSON.stringify({ id: "000000hash870", difficulty: 100e12, timestamp: 1731419746 }));
    }
    if (url.endsWith("/txs/0")) {
      return new Response(JSON.stringify([{ vout: [{ value: 315_000_000 }] }]));
    }
    throw new Error("unexpected url " + url);
  };
  const r = await btcHandler(new Request("https://x.test/hashprice?block_height=870000"), {}, mockFetch);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.source, "blockstream.info");
  assert.equal(j.block_height, 870000);
  assert.equal(j.status, "ok");

  const bad = await btcHandler(new Request("https://x.test/hashprice?block_height=-5"), {}, mockFetch);
  assert.equal(bad.status, 400);
});

// 2. Grid Power unit tests
await test("grid-power: CAISO ZIP/CSV decompression and EU Energy-Charts + Frankfurter", async () => {
  assert.deepEqual(resolveZone("NP15"), { region: "caiso", node: "TH_NP15_GEN-APND" });
  assert.deepEqual(resolveZone("de-lu"), { region: "eu", zone: "DE-LU" });

  const csv = [
    "INTERVALSTARTTIME_GMT,INTERVALENDTIME_GMT,OPR_DT,OPR_HR,OPR_INTERVAL,NODE_ID_XML,NODE_ID,NODE,MARKET_RUN_ID,LMP_TYPE,XML_DATA_ITEM,PNODE_RESMRID,GRP_TYPE,POS,MW,GROUP",
    "2026-12-17T06:00:00-00:00,2026-12-17T07:00:00-00:00,2026-12-16,23,0,TH_NP15_GEN-APND,TH_NP15_GEN-APND,TH_NP15_GEN-APND,DAM,LMP,LMP_PRC,TH_NP15_GEN-APND,ALL_APNODES,0,58.75184,1",
  ].join("\n");
  const parsed = parseCaisoCsv(csv, "2026-12-17T06:00:00Z");
  assert.equal(parsed.mw, 58.75184);

  const zipBuf = makeFakeZip("caiso.csv", csv);
  const mockFetch = async (url) => {
    if (url.includes("oasis.caiso.com")) return new Response(zipBuf, { status: 200 });
    if (url.includes("energy-charts.info")) {
      return new Response(JSON.stringify({ unix_seconds: [1797487200], price: [100.0] }), { status: 200 });
    }
    if (url.includes("frankfurter.app")) {
      return new Response(JSON.stringify({ rates: { USD: 1.1 } }), { status: 200 });
    }
    throw new Error("unexpected url " + url);
  };
  const r1 = await gridHandler(
    new Request("https://x.test/grid-price?node_or_zone=NP15&interval_start=2026-12-17T06:00:00Z"),
    {},
    mockFetch
  );
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.lmp_usd_per_mwh, 58.75184);
  assert.equal(j1.node_or_zone, "TH_NP15_GEN-APND");
  assert.equal(j1.currency, "USD");

  const r2 = await gridHandler(new Request("https://x.test/grid-price?node_or_zone=DE-LU"), {}, mockFetch);
  assert.equal(r2.status, 200);
  const j2 = await r2.json();
  assert.equal(j2.lmp_usd_per_mwh, 110);
});

// 3. Route ETA unit tests
await test("route-eta: coordinate parsing, Photon + Nominatim fallback + OSRM", async () => {
  const c = parseCoordinatePair("41.8781,-87.6298");
  assert.equal(c[0].lat, 41.8781);
  assert.equal(c[0].lon, -87.6298);

  const mockFetch = async (url) => {
    if (url.includes("photon")) return new Response("err", { status: 503 });
    if (url.includes("nominatim")) {
      return new Response(JSON.stringify([{ lat: "41.8781", lon: "-87.6298", display_name: "Chicago", importance: 0.9 }]));
    }
    if (url.includes("router.project-osrm.org")) {
      return new Response(JSON.stringify({ code: "Ok", routes: [{ duration: 1667.4, distance: 29854.8 }] }));
    }
    throw new Error("unexpected url " + url);
  };
  const r = await etaHandler(
    new Request("https://x.test/eta?origin=Chicago&destination=41.9742,-87.9073"),
    {},
    mockFetch
  );
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.duration, 1667);
  assert.equal(j.unit, "seconds");
});

// 4. Macro Econ unit tests
await test("macro-econ: indicator resolution & World Bank country mapping", async () => {
  assert.equal(resolveIndicator("unemployment rate").code, "SL.UEM.TOTL.ZS");
  const mockFetch = async (url) => {
    assert.ok(url.includes("/country/USA/indicator/SL.UEM.TOTL.ZS?date=2023"));
    return new Response(
      JSON.stringify([
        { lastupdated: "2026-12-16" },
        [{ indicator: { id: "SL.UEM.TOTL.ZS", value: "Unemployment" }, country: { value: "United States" }, countryiso3code: "USA", date: "2023", value: 3.638 }],
      ])
    );
  };
  const r = await macroHandler(
    new Request("https://x.test/macro?indicator=unemployment%20rate&country=United%20States&year=2023"),
    {},
    mockFetch
  );
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.rate_pct, 3.638);
  assert.equal(j.country, "USA");
});

// 5. ETH Validator unit tests
await test("eth-validator: index validation & Beacon REST response normalization", async () => {
  assert.equal(normalizeValidatorId("412903"), "412903");
  assert.throws(() => normalizeValidatorId("-1"));
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        finalized: true,
        data: {
          index: "100",
          balance: "32050000000",
          status: "active_ongoing",
          validator: { pubkey: "0x" + "ab".repeat(48), effective_balance: "32000000000", slashed: false, activation_epoch: "0", exit_epoch: "18446744073709551615" },
        },
      })
    );
  const r = await valHandler(new Request("https://x.test/validator?validator_index=100"), {}, mockFetch);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.effective_balance, 32000000000);
  assert.equal(j.effective_balance_eth, 32);
  assert.equal(j.slashed, false);
});

// 6. Sensor Telemetry unit tests
await test("usgs-sensor: USGS/NWS/NDBC classification & mocked response", async () => {
  assert.deepEqual(classifySensor("USGS 01646500"), { provider: "usgs", id: "01646500" });
  assert.deepEqual(classifySensor("KJFK"), { provider: "nws", id: "KJFK" });
  assert.deepEqual(classifySensor("NDBC 41029"), { provider: "ndbc", id: "41029" });
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        value: {
          timeSeries: [{
            sourceInfo: { siteName: "POTOMAC RIVER" },
            variable: { variableName: "Streamflow", unit: { unitCode: "ft3/s" } },
            values: [{ value: [{ value: "19500", qualifiers: ["P"], dateTime: "2026-12-17T15:50:00.000-05:00" }] }],
          }],
        },
      })
    );
  const r = await sensorHandler(
    new Request("https://x.test/sensor?sensor=USGS%2001646500&metric=streamflow"),
    {},
    mockFetch
  );
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.value, 19500);
  assert.equal(j.ok, true);
});

if (LIVE) {
  await test("LIVE: btc-hashprice block 870000", async () => {
    const r = await btcHandler(new Request("https://x.test/hashprice?block_height=870000"));
    assert.equal(r.status, 200);
    const j = await r.json();
    console.log("  live btc-hashprice:", j.hashprice_sats_per_ph_day, "sats/PH/d");
    assert.ok(j.hashprice_sats_per_ph_day > 0);
  });

  await test("LIVE: grid-power CAISO NP15 + DE-LU", async () => {
    const r1 = await gridHandler(new Request("https://x.test/grid-price?node_or_zone=NP15&interval_start=2026-12-17T06:00:00Z"));
    assert.equal(r1.status, 200);
    const j1 = await r1.json();
    console.log("  live CAISO NP15:", j1.lmp_usd_per_mwh, "USD/MWh");
    const r2 = await gridHandler(new Request("https://x.test/grid-price?node_or_zone=DE-LU"));
    assert.equal(r2.status, 200);
    const j2 = await r2.json();
    console.log("  live Energy-Charts DE-LU:", j2.lmp_usd_per_mwh, "USD/MWh");
  });

  await test("LIVE: route-eta Chicago Loop -> O'Hare", async () => {
    const r = await etaHandler(new Request("https://x.test/eta?origin=Chicago%20Loop&destination=O%27Hare%20International%20Airport"));
    assert.equal(r.status, 200);
    const j = await r.json();
    console.log("  live route-eta:", j.duration, "sec,", j.distance_km, "km");
    assert.ok(j.duration > 300);
  });

  await test("LIVE: macro-econ USA unemployment 2023", async () => {
    const r = await macroHandler(new Request("https://x.test/macro?indicator=unemployment%20rate&country=USA&year=2023"));
    assert.equal(r.status, 200);
    const j = await r.json();
    console.log("  live macro-econ:", j.rate_pct, "%");
    assert.ok(j.rate_pct > 0);
  });

  await test("LIVE: eth-validator 412903", async () => {
    const r = await valHandler(new Request("https://x.test/validator?validator_index=412903"));
    assert.equal(r.status, 200);
    const j = await r.json();
    console.log("  live eth-validator:", j.effective_balance, "gwei, status:", j.status);
  });

  await test("LIVE: usgs-sensor 01646500", async () => {
    const r = await sensorHandler(new Request("https://x.test/sensor?sensor=USGS%2001646500&metric=streamflow"));
    assert.equal(r.status, 200);
    const j = await r.json();
    console.log("  live usgs-sensor:", j.value, j.unit);
    assert.ok(j.value > 0);
  });
}

console.log(`\nALL ${passed} TESTS PASSED${LIVE ? " (INCLUDING LIVE)" : ""}.`);
