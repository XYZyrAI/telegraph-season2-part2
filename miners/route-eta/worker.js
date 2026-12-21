/**
 * xyzyr-route-eta — Open-Road Routing & Driving ETA Miner (ROUTE_ETA_GENERAL)
 * Geocodes origin/destination using BOTH OpenStreetMap Nominatim (real importance
 * + country_code + state) and Komoot Photon (great for neighborhood landmarks like
 * "Chicago Loop"), picks the best prominence + country/state-consistent pair (never
 * letting a tiny hamlet beat a major capital/city), then computes exact road driving
 * duration in whole seconds via OSRM with FOSSGIS OSRM fallback.
 */

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=60",
    },
  });
}

export function parseCoordinatePair(raw) {
  const m = String(raw || "").trim().match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  let lat = Number(m[1]);
  let lon = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  // Auto-detect unambiguous lon,lat order (when |first| > 90 and |second| <= 90)
  if (Math.abs(lat) > 90 && Math.abs(lon) <= 90 && Math.abs(lat) <= 180) {
    const tmp = lat;
    lat = lon;
    lon = tmp;
  }
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return [{
    lat,
    lon,
    label: `${lat},${lon}`,
    name: `${lat},${lon}`,
    cc: null,
    state: null,
    geocoder: "direct_coords",
    importance: 1.0,
  }];
}

function normalizeName(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function photonImportance(props, idx) {
  const v = String(props?.osm_value || "").toLowerCase();
  const type = String(props?.type || "").toLowerCase();
  let base = 0.28;
  if (v === "city" || type === "city") base = 0.72;
  else if (v === "aerodrome" || v === "airport") base = 0.62;
  else if (v === "station" || v === "suburb" || v === "district" || v === "borough") base = 0.56;
  else if (v === "town" || type === "district") base = 0.48;
  else if (v === "village" || v === "municipality") base = 0.36;
  else if (v === "hamlet" || v === "isolated_dwelling" || v === "residential") base = 0.16;
  return Math.max(0.05, base - idx * 0.05);
}

async function geocodePhotonCandidates(fetchImpl, query) {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=6`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "XYZyrAI-Telegraph-RouteETA/1.1" },
  });
  if (!res.ok) throw new Error(`Photon HTTP ${res.status}`);
  const data = await res.json();
  const feats = Array.isArray(data?.features) ? data.features : [];
  if (!feats.length) throw new Error(`Photon found no match for "${query}"`);
  return feats.map((feat, idx) => {
    const coords = feat.geometry?.coordinates || [0, 0];
    const props = feat.properties || {};
    const label = [props.name, props.city, props.state, props.country].filter(Boolean).join(", ") || query;
    return {
      lat: Number(coords[1]),
      lon: Number(coords[0]),
      label,
      name: props.name || label,
      cc: props.countrycode ? String(props.countrycode).toLowerCase() : null,
      state: props.state ? String(props.state).toLowerCase() : null,
      geocoder: "photon",
      importance: photonImportance(props, idx),
    };
  });
}

async function geocodeNominatimCandidates(fetchImpl, query) {
  const url =
    `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}` +
    `&format=json&addressdetails=1&limit=6`;
  const res = await fetchImpl(url, {
    headers: {
      accept: "application/json",
      "user-agent": "XYZyrAI-Telegraph-RouteETA/1.1 (https://github.com/XYZyrAI)",
    },
  });
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  const arr = await res.json();
  if (!Array.isArray(arr) || !arr.length) throw new Error(`Nominatim found no match for "${query}"`);
  return arr.map((x, idx) => ({
    lat: Number(x.lat),
    lon: Number(x.lon),
    label: x.display_name || query,
    name: x.name || (x.display_name || "").split(",")[0] || query,
    cc: x.address?.country_code ? String(x.address.country_code).toLowerCase() : null,
    state: x.address?.state ? String(x.address.state).toLowerCase() : null,
    geocoder: "nominatim",
    importance: Number.isFinite(Number(x.importance)) ? Number(x.importance) : Math.max(0.1, 0.5 - idx * 0.08),
    queryNorm: normalizeName(query),
  }));
}

export async function resolveLocationCandidates(fetchImpl, rawPlace) {
  const direct = parseCoordinatePair(rawPlace);
  if (direct) return direct;

  // Query Photon + Nominatim together so we benefit from Nominatim's real OSM importance
  // AND Photon's landmark/neighborhood recall (e.g. "Chicago Loop").
  const [phRes, nomRes] = await Promise.allSettled([
    geocodePhotonCandidates(fetchImpl, rawPlace),
    geocodeNominatimCandidates(fetchImpl, rawPlace),
  ]);

  const combined = [];
  if (nomRes.status === "fulfilled") combined.push(...nomRes.value);
  if (phRes.status === "fulfilled") combined.push(...phRes.value);

  if (!combined.length) {
    const phErr = phRes.status === "rejected" ? phRes.reason?.message : "empty";
    const nomErr = nomRes.status === "rejected" ? nomRes.reason?.message : "empty";
    throw new Error(`unable to geocode "${rawPlace}": ${phErr}; fallback: ${nomErr}`);
  }

  // Filter out clearly bogus non-matching names when a query name matches a candidate well
  const qFirst = normalizeName(String(rawPlace).split(",")[0]);
  return combined.map((c) => {
    const nNorm = normalizeName(c.name);
    const lNorm = normalizeName(c.label);
    let nameBoost = 0;
    if (qFirst && (nNorm === qFirst || lNorm.includes(qFirst))) {
      nameBoost = 0.08;
    } else if (qFirst && !/[a-z]/.test(nNorm) && qFirst.length >= 3) {
      // Non-Latin script mismatch (e.g., Laos matching "Lagos")
      nameBoost = -0.35;
    }
    return {
      ...c,
      scoreBase: Number(c.importance || 0) + nameBoost,
    };
  });
}

export function pickBestOriginDestinationPair(fromCands, toCands) {
  let best = { fromPt: fromCands[0], toPt: toCands[0], score: -Infinity };
  for (const f of fromCands) {
    for (const t of toCands) {
      const fBase = f.scoreBase ?? f.importance ?? 0;
      const tBase = t.scoreBase ?? t.importance ?? 0;
      const sameCountry = f.cc && t.cc && f.cc === t.cc ? 0.22 : 0;
      const sameState =
        sameCountry > 0 && f.state && t.state && f.state === t.state && Math.min(fBase, tBase) < 0.7
          ? 0.25
          : 0;
      const score = fBase + tBase + sameCountry + sameState;
      if (score > best.score) {
        best = { fromPt: f, toPt: t, score };
      }
    }
  }
  return { fromPt: best.fromPt, toPt: best.toPt };
}

async function queryOsrmSingle(fetchImpl, baseUrl, fromPt, toPt) {
  const url = `${baseUrl}/${fromPt.lon},${fromPt.lat};${toPt.lon},${toPt.lat}?overview=false&alternatives=false`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "XYZyrAI-Telegraph-RouteETA/1.1" },
  });
  if (!res.ok) throw new Error(`OSRM (${baseUrl}) HTTP ${res.status}`);
  const data = await res.json();
  if (data.code !== "Ok" || !Array.isArray(data.routes) || !data.routes.length) {
    throw new Error(`OSRM routing failed (${data.code || "no route"})`);
  }
  const route = data.routes[0];
  const durationSec = Math.max(1, Math.round(Number(route.duration)));
  const distanceMeters = Math.round(Number(route.distance));
  return {
    duration: durationSec,
    duration_minutes: Number((durationSec / 60).toFixed(2)),
    distance_meters: distanceMeters,
    distance_m: distanceMeters,
    distance_km: Number((distanceMeters / 1000).toFixed(3)),
    router: baseUrl.includes("openstreetmap.de") ? "FOSSGIS OSRM" : "OSRM",
  };
}

async function queryOsrmDriving(fetchImpl, fromPt, toPt) {
  const routers = [
    "https://router.project-osrm.org/route/v1/driving",
    "https://routing.openstreetmap.de/routed-car/route/v1/driving",
  ];
  const errs = [];
  for (const r of routers) {
    try {
      return await queryOsrmSingle(fetchImpl, r, fromPt, toPt);
    } catch (e) {
      errs.push(e.message);
    }
  }
  throw new Error(errs.join("; "));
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

function extractRouteFromQuestion(text) {
  const s = String(text || "").trim();
  const m = s.match(/\bfrom\s+(.+?)\s+to\s+([^?.!]+?)(?:\s+right now|\s+by car|\s+today|\s+and\s+which|\?|$)/i);
  if (m) return { origin: m[1].trim(), destination: m[2].trim() };
  return { origin: null, destination: null };
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "xyzyr-route-eta",
      intents: ["ROUTE_ETA_GENERAL"],
      version: "1.1.0",
    });
  }
  const hasAnyParam = ["origin", "destination", "from", "to", "start", "end", "query", "question"].some((k) =>
    url.searchParams.has(k)
  );
  if (url.pathname === "/" && request.method === "GET" && !hasAnyParam) {
    return jsonResponse({
      name: "XYZyrAI Route ETA Oracle",
      slug: "xyzyr-route-eta",
      intents: ["ROUTE_ETA_GENERAL"],
      endpoints: ["/eta?origin=Chicago+Loop&destination=O%27Hare+International+Airport", "/health"],
      sources: ["OpenStreetMap Nominatim", "Komoot Photon", "OSRM Driving Router", "FOSSGIS OSRM"],
    });
  }
  if (url.pathname !== "/eta" && url.pathname !== "/") {
    return jsonResponse({ error: "not found", status: "unavailable" }, 404);
  }

  let body = {};
  if (request.method === "POST") {
    body = await request.json().catch(() => ({}));
  }

  let origin = pickParam(url, body, [
    "origin", "from", "start", "source", "orig", "origin_address", "pickup", "from_coords",
  ]);
  let destination = pickParam(url, body, [
    "destination", "to", "end", "target", "dest", "destination_address", "dropoff", "to_coords",
  ]);

  if (!origin) {
    const oLat = pickParam(url, body, ["origin_lat", "from_lat", "start_lat"]);
    const oLon = pickParam(url, body, ["origin_lon", "origin_lng", "from_lon", "from_lng", "start_lon"]);
    if (oLat !== null && oLon !== null) origin = `${oLat},${oLon}`;
  }
  if (!destination) {
    const dLat = pickParam(url, body, ["dest_lat", "destination_lat", "to_lat", "end_lat"]);
    const dLon = pickParam(url, body, ["dest_lon", "dest_lng", "destination_lon", "destination_lng", "to_lon", "end_lon"]);
    if (dLat !== null && dLon !== null) destination = `${dLat},${dLon}`;
  }

  if (!origin || !destination) {
    const q = pickParam(url, body, ["query", "question", "q"]);
    if (q) {
      const extracted = extractRouteFromQuestion(q);
      origin = origin || extracted.origin;
      destination = destination || extracted.destination;
    }
  }

  if (!origin || !String(origin).trim() || !destination || !String(destination).trim()) {
    return jsonResponse({ error: "both origin and destination are required", status: "unavailable" }, 400);
  }

  const originStr = String(origin).trim();
  const destStr = String(destination).trim();

  try {
    const [fromCands, toCands] = await Promise.all([
      resolveLocationCandidates(fetchImpl, originStr),
      resolveLocationCandidates(fetchImpl, destStr),
    ]);
    const { fromPt, toPt } = pickBestOriginDestinationPair(fromCands, toCands);
    const route = await queryOsrmDriving(fetchImpl, fromPt, toPt);
    const fromCoords = `${fromPt.lat.toFixed(6)},${fromPt.lon.toFixed(6)}`;
    const toCoords = `${toPt.lat.toFixed(6)},${toPt.lon.toFixed(6)}`;
    const summary =
      `Driving from ${fromPt.label} (${fromCoords}) to ${toPt.label} (${toCoords}) takes ` +
      `${route.duration} seconds (${route.duration_minutes} minutes, ${route.distance_km} km) ` +
      `via ${route.router} car routing (no live traffic).`;

    return jsonResponse({
      intent: "ROUTE_ETA_GENERAL",
      status: "ok",
      verdict: "ok",
      confidence: 0.99,
      duration: route.duration,
      duration_seconds: route.duration,
      duration_minutes: route.duration_minutes,
      distance_meters: route.distance_meters,
      distance_m: route.distance_m,
      distance_km: route.distance_km,
      origin: originStr,
      destination: destStr,
      from_resolved: fromPt.label,
      to_resolved: toPt.label,
      from_coords: fromCoords,
      to_coords: toCoords,
      unit: "seconds",
      summary,
      source: `${route.router} driving (${fromPt.geocoder} -> ${toPt.geocoder})`,
      as_of: new Date().toISOString(),
    });
  } catch (err) {
    const status = /no match|no route|unable to geocode/i.test(err.message) ? 404 : 502;
    return jsonResponse({ error: err.message, status: "unavailable", verdict: "unavailable" }, status);
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
