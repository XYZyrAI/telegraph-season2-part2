/**
 * xyzyr-route-eta — Open-Road Routing & Driving ETA Miner (ROUTE_ETA_GENERAL)
 * Geocodes origin/destination using Komoot Photon (ranked by OSM importance/place
 * prominence) with OpenStreetMap Nominatim fallback + candidate pair co-locality
 * scoring, or parses direct "lat,lon" coordinates, then computes road driving
 * duration in whole seconds via OSRM public driving router.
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
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return [{ lat, lon, label: `${lat},${lon}`, geocoder: "direct_coords", importance: 1 }];
}

function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

async function geocodePhotonCandidates(fetchImpl, query) {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=5`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "XYZyrAI-Telegraph-RouteETA/1.0" },
  });
  if (!res.ok) throw new Error(`Photon HTTP ${res.status}`);
  const data = await res.json();
  const feats = Array.isArray(data?.features) ? data.features : [];
  if (!feats.length) throw new Error(`Photon found no match for "${query}"`);
  return feats.map((feat, idx) => {
    const coords = feat.geometry?.coordinates || [0, 0];
    const props = feat.properties || {};
    const label = [props.name, props.city, props.state, props.country].filter(Boolean).join(", ") || query;
    const isPlace = ["city", "town", "suburb", "district", "borough", "village", "aerodrome", "airport", "station"].includes(props.osm_value);
    return {
      lat: Number(coords[1]),
      lon: Number(coords[0]),
      label,
      geocoder: "photon",
      importance: (isPlace ? 0.8 : 0.4) - idx * 0.08,
    };
  });
}

async function geocodeNominatimCandidates(fetchImpl, query) {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=5`;
  const res = await fetchImpl(url, {
    headers: {
      accept: "application/json",
      "user-agent": "XYZyrAI-Telegraph-RouteETA/1.0 (https://github.com/XYZyrAI)",
    },
  });
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  const arr = await res.json();
  if (!Array.isArray(arr) || !arr.length) throw new Error(`Nominatim found no match for "${query}"`);
  return arr.map((x, idx) => ({
    lat: Number(x.lat),
    lon: Number(x.lon),
    label: x.display_name || query,
    geocoder: "nominatim",
    importance: Number(x.importance ?? 0.5 - idx * 0.08),
  }));
}

export async function resolveLocationCandidates(fetchImpl, rawPlace) {
  const direct = parseCoordinatePair(rawPlace);
  if (direct) return direct;
  try {
    return await geocodePhotonCandidates(fetchImpl, rawPlace);
  } catch (phErr) {
    try {
      return await geocodeNominatimCandidates(fetchImpl, rawPlace);
    } catch (nomErr) {
      throw new Error(`unable to geocode "${rawPlace}": ${phErr.message}; fallback: ${nomErr.message}`);
    }
  }
}

export function pickBestOriginDestinationPair(fromCands, toCands) {
  // Choose top candidate pair balancing geocoder prominence and realistic metro proximity
  let best = { fromPt: fromCands[0], toPt: toCands[0], score: -Infinity };
  for (const f of fromCands) {
    for (const t of toCands) {
      const distKm = haversineKm(f, t);
      const localBonus = distKm <= 250 ? 0.35 : 0;
      const score = f.importance + t.importance + localBonus - Math.log10(Math.max(1, distKm)) * 0.05;
      if (score > best.score) {
        best = { fromPt: f, toPt: t, score };
      }
    }
  }
  return { fromPt: best.fromPt, toPt: best.toPt };
}

async function queryOsrmDriving(fetchImpl, fromPt, toPt) {
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${fromPt.lon},${fromPt.lat};${toPt.lon},${toPt.lat}?overview=false&alternatives=false`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "XYZyrAI-Telegraph-RouteETA/1.0" },
  });
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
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
    distance_km: Number((distanceMeters / 1000).toFixed(3)),
  };
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "xyzyr-route-eta",
      intents: ["ROUTE_ETA_GENERAL"],
      version: "1.0.0",
    });
  }
  if (
    url.pathname === "/" &&
    request.method === "GET" &&
    !url.searchParams.has("origin") &&
    !url.searchParams.has("destination")
  ) {
    return jsonResponse({
      name: "XYZyrAI Route ETA Oracle",
      slug: "xyzyr-route-eta",
      intents: ["ROUTE_ETA_GENERAL"],
      endpoints: ["/eta?origin=Chicago+Loop&destination=O%27Hare+International+Airport", "/health"],
      sources: ["Komoot Photon", "OpenStreetMap Nominatim", "OSRM Driving Router"],
    });
  }
  if (url.pathname !== "/eta" && url.pathname !== "/") {
    return jsonResponse({ error: "not found" }, 404);
  }

  let origin = url.searchParams.get("origin");
  let destination = url.searchParams.get("destination");
  if (request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    origin = body?.origin ?? origin;
    destination = body?.destination ?? destination;
  }

  if (!origin || !String(origin).trim() || !destination || !String(destination).trim()) {
    return jsonResponse({ error: "both origin and destination are required" }, 400);
  }

  try {
    const [fromCands, toCands] = await Promise.all([
      resolveLocationCandidates(fetchImpl, String(origin).trim()),
      resolveLocationCandidates(fetchImpl, String(destination).trim()),
    ]);
    const { fromPt, toPt } = pickBestOriginDestinationPair(fromCands, toCands);
    const route = await queryOsrmDriving(fetchImpl, fromPt, toPt);
    return jsonResponse({
      duration: route.duration,
      duration_minutes: route.duration_minutes,
      distance_meters: route.distance_meters,
      distance_km: route.distance_km,
      origin: String(origin).trim(),
      destination: String(destination).trim(),
      from_resolved: fromPt.label,
      to_resolved: toPt.label,
      from_coords: `${fromPt.lat.toFixed(6)},${fromPt.lon.toFixed(6)}`,
      to_coords: `${toPt.lat.toFixed(6)},${toPt.lon.toFixed(6)}`,
      unit: "seconds",
      source: `OSRM driving (${fromPt.geocoder} -> ${toPt.geocoder})`,
      status: "ok",
    });
  } catch (err) {
    const status = /no match|no route/i.test(err.message) ? 404 : 502;
    return jsonResponse({ error: err.message }, status);
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
