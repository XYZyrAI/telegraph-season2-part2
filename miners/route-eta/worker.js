/**
 * xyzyr-route-eta — Worldwide Road Routing & ETA Oracle v2.0 (ROUTE_ETA_GENERAL)
 * Features:
 *   - Triple geocoding: OpenStreetMap Nominatim (real importance + country/state)
 *     + Komoot Photon (landmark/neighborhood recall) + Open-Meteo Geocoding fallback.
 *   - Major IATA airport & landmark expansion (ORD, JFK, LAX, LHR, CDG, SFO, etc.).
 *   - Generic ambiguous-landmark co-location re-geocoding (e.g. "Union Station" + "O'Hare"
 *     -> automatically re-queries "Union Station, Chicago, Illinois").
 *   - Routing modes: driving/car (OSRM + FOSSGIS fallback), walking/foot (FOSSGIS
 *     routed-foot), cycling/bike (FOSSGIS routed-bike).
 *   - Rich human-readable summary/reason/answer with seconds, minutes, hours+minutes,
 *     km, miles, resolved coords, mode, and honest no-live-traffic caveat.
 */

const AIRPORT_ALIASES = {
  ORD: "O'Hare International Airport, Chicago, IL",
  "O'HARE": "O'Hare International Airport, Chicago, IL",
  OHARE: "O'Hare International Airport, Chicago, IL",
  MDW: "Chicago Midway International Airport, Chicago, IL",
  JFK: "John F. Kennedy International Airport, New York, NY",
  LGA: "LaGuardia Airport, New York, NY",
  EWR: "Newark Liberty International Airport, Newark, NJ",
  LAX: "Los Angeles International Airport, Los Angeles, CA",
  SFO: "San Francisco International Airport, San Francisco, CA",
  SJC: "San Jose Mineta International Airport, San Jose, CA",
  OAK: "Oakland International Airport, Oakland, CA",
  DFW: "Dallas Fort Worth International Airport, Dallas, TX",
  DAL: "Dallas Love Field, Dallas, TX",
  IAH: "George Bush Intercontinental Airport, Houston, TX",
  ATL: "Hartsfield-Jackson Atlanta International Airport, Atlanta, GA",
  DEN: "Denver International Airport, Denver, CO",
  SEA: "Seattle-Tacoma International Airport, SeaTac, WA",
  SEATAC: "Seattle-Tacoma International Airport, SeaTac, WA",
  BOS: "Boston Logan International Airport, Boston, MA",
  MIA: "Miami International Airport, Miami, FL",
  MCO: "Orlando International Airport, Orlando, FL",
  PHL: "Philadelphia International Airport, Philadelphia, PA",
  IAD: "Washington Dulles International Airport, Dulles, VA",
  DCA: "Ronald Reagan Washington National Airport, Arlington, VA",
  BWI: "Baltimore/Washington International Airport, MD",
  LAS: "Harry Reid International Airport, Las Vegas, NV",
  PHX: "Phoenix Sky Harbor International Airport, Phoenix, AZ",
  DTW: "Detroit Metropolitan Wayne County Airport, Romulus, MI",
  MSP: "Minneapolis-Saint Paul International Airport, MN",
  CLT: "Charlotte Douglas International Airport, Charlotte, NC",
  LHR: "London Heathrow Airport, London, UK",
  HEATHROW: "London Heathrow Airport, London, UK",
  LGW: "London Gatwick Airport, UK",
  STN: "London Stansted Airport, UK",
  CDG: "Paris Charles de Gaulle Airport, France",
  ORY: "Paris Orly Airport, France",
  FRA: "Frankfurt Airport, Germany",
  MUC: "Munich Airport, Germany",
  AMS: "Amsterdam Airport Schiphol, Netherlands",
  MAD: "Adolfo Suarez Madrid-Barajas Airport, Spain",
  BCN: "Josep Tarradellas Barcelona-El Prat Airport, Spain",
  FCO: "Leonardo da Vinci Fiumicino Airport, Rome, Italy",
  ZRH: "Zurich Airport, Switzerland",
  BER: "Berlin Brandenburg Airport, Germany",
  DXB: "Dubai International Airport, UAE",
  SIN: "Singapore Changi Airport, Singapore",
  HND: "Tokyo Haneda Airport, Japan",
  NRT: "Narita International Airport, Japan",
  ICN: "Incheon International Airport, South Korea",
  HKG: "Hong Kong International Airport, Hong Kong",
  SYD: "Sydney Kingsford Smith Airport, Australia",
  YYZ: "Toronto Pearson International Airport, Canada",
  YVR: "Vancouver International Airport, Canada",
  MEX: "Mexico City International Airport, Mexico",
};

const LANDMARK_ALIASES = {
  LOUVRE: "Musée du Louvre, Paris, France",
  "LOUVRE MUSEUM": "Musée du Louvre, Paris, France",
  "EIFFEL TOWER": "Tour Eiffel, Paris, France",
  "BIG BEN": "Big Ben, London, UK",
  "COLOSSEUM": "Colosseum, Rome, Italy",
  "GRAND CENTRAL": "Grand Central Terminal, New York, NY",
  "GRAND CENTRAL STATION": "Grand Central Terminal, New York, NY",
  "TIMES SQUARE": "Times Square, Manhattan, New York, NY",
  "STATUE OF LIBERTY": "Statue of Liberty, New York, NY",
  "EMPIRE STATE BUILDING": "Empire State Building, New York, NY",
  "GOLDEN GATE BRIDGE": "Golden Gate Bridge, San Francisco, CA",
};

const AMBIGUOUS_LANDMARK_RE =
  /\b(union station|penn station|central station|grand central|main station|city hall|town hall|downtown|central business district|waterfront|harbor|convention center|stadium|university|cathedral)\b/i;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": status === 200 ? "public, max-age=60" : "no-store",
    },
  });
}

function expandPlaceAlias(raw) {
  const s = String(raw || "").trim();
  const upper = s.toUpperCase();
  if (AIRPORT_ALIASES[upper]) return AIRPORT_ALIASES[upper];
  if (LANDMARK_ALIASES[upper]) return LANDMARK_ALIASES[upper];
  const key = upper.replace(/\s+AIRPORT$/, "");
  if (/^[A-Z]{3}$/.test(key) && AIRPORT_ALIASES[key]) return AIRPORT_ALIASES[key];
  return s;
}

export function parseCoordinatePair(raw) {
  const m = String(raw || "").trim().match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  let lat = Number(m[1]);
  let lon = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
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
    city: null,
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

function photonImportance(props, idx) {
  const v = String(props?.osm_value || "").toLowerCase();
  const type = String(props?.type || "").toLowerCase();
  let base = 0.28;
  if (v === "city" || type === "city") base = 0.72;
  else if (v === "aerodrome" || v === "airport") base = 0.65;
  else if (v === "station" || v === "suburb" || v === "district" || v === "borough") base = 0.56;
  else if (v === "town" || type === "district") base = 0.48;
  else if (v === "village" || v === "municipality") base = 0.36;
  else if (v === "hamlet" || v === "isolated_dwelling" || v === "residential") base = 0.16;
  return Math.max(0.05, base - idx * 0.05);
}

async function fetchWithRetry(fetchImpl, url, opts, retries = 1) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetchImpl(url, opts);
      if (res.ok || (res.status < 429 && res.status >= 400)) return res;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (e) {
      lastErr = e;
    }
    if (i < retries) await new Promise((r) => setTimeout(r, 350));
  }
  throw lastErr;
}

async function geocodePhotonCandidates(fetchImpl, query) {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=8`;
  const res = await fetchWithRetry(fetchImpl, url, {
    headers: { accept: "application/json", "user-agent": "XYZyrAI-Telegraph-RouteETA/2.0" },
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
      city: props.city || null,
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
    `&format=json&addressdetails=1&limit=8`;
  const res = await fetchWithRetry(fetchImpl, url, {
    headers: {
      accept: "application/json",
      "user-agent": "XYZyrAI-Telegraph-RouteETA/2.0 (https://github.com/XYZyrAI)",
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
    city: x.address?.city || x.address?.town || x.address?.village || x.address?.municipality || null,
    cc: x.address?.country_code ? String(x.address.country_code).toLowerCase() : null,
    state: x.address?.state ? String(x.address.state).toLowerCase() : null,
    geocoder: "nominatim",
    importance: Number.isFinite(Number(x.importance)) ? Number(x.importance) : Math.max(0.1, 0.5 - idx * 0.08),
  }));
}

async function geocodeOpenMeteoCandidates(fetchImpl, query) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=5&format=json`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "XYZyrAI-Telegraph-RouteETA/2.0" },
  });
  if (!res.ok) throw new Error(`Open-Meteo Geocoding HTTP ${res.status}`);
  const data = await res.json();
  const arr = Array.isArray(data?.results) ? data.results : [];
  if (!arr.length) throw new Error(`Open-Meteo found no match for "${query}"`);
  return arr.map((x, idx) => {
    const pop = Number(x.population || 0);
    const imp = pop > 1_000_000 ? 0.85 : pop > 200_000 ? 0.72 : pop > 50_000 ? 0.58 : Math.max(0.25, 0.45 - idx * 0.06);
    const label = [x.name, x.admin1, x.country].filter(Boolean).join(", ");
    return {
      lat: Number(x.latitude),
      lon: Number(x.longitude),
      label,
      name: x.name || query,
      city: x.name || null,
      cc: x.country_code ? String(x.country_code).toLowerCase() : null,
      state: x.admin1 ? String(x.admin1).toLowerCase() : null,
      geocoder: "open-meteo",
      importance: imp,
    };
  });
}

function scoreCandidates(combined, rawPlace) {
  const qFirst = normalizeName(String(rawPlace).split(",")[0]);
  const qWords = qFirst ? new RegExp(`\\b${qFirst.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`) : null;
  return combined.map((c) => {
    const nNorm = normalizeName(c.name);
    const lNorm = normalizeName(c.label);
    let nameBoost = 0;
    if (qFirst && nNorm === qFirst) {
      nameBoost = 0.14;
    } else if (qWords && (qWords.test(nNorm) || qWords.test(lNorm))) {
      nameBoost = 0.05;
    } else if (qFirst && !/[a-z]/.test(nNorm) && qFirst.length >= 3) {
      nameBoost = -0.35;
    }
    return { ...c, scoreBase: Number(c.importance || 0) + nameBoost };
  });
}

async function geocodeArcgisCandidates(fetchImpl, query, biasPt = null) {
  let url =
    `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates` +
    `?f=json&maxLocations=6&outFields=Match_addr,Addr_type,Type,City,Region,Country&SingleLine=${encodeURIComponent(query)}`;
  if (biasPt && Number.isFinite(biasPt.lat) && Number.isFinite(biasPt.lon)) {
    url += `&location=${encodeURIComponent(`${biasPt.lon},${biasPt.lat}`)}`;
  }
  const res = await fetchWithRetry(fetchImpl, url, {
    headers: { accept: "application/json", "user-agent": "XYZyrAI-Telegraph-RouteETA/2.1" },
  });
  if (!res.ok) throw new Error(`ArcGIS HTTP ${res.status}`);
  const data = await res.json();
  const cands = Array.isArray(data?.candidates) ? data.candidates : [];
  if (!cands.length) throw new Error(`ArcGIS found no match for "${query}"`);
  return cands.map((c, idx) => {
    const a = c.attributes || {};
    const score = Number(c.score || 80);
    const type = String(a.Type || "").toLowerCase();
    const addrType = String(a.Addr_type || "").toLowerCase();
    let imp = 0.55;
    if (type === "city" || addrType === "locality") imp = 0.78;
    else if (type.includes("airport") || type.includes("station") || type.includes("landmark") || addrType === "poi") imp = 0.72;
    else if (type === "neighborhood" || addrType === "sublocality") imp = 0.62;
    else if (addrType === "pointaddress" || addrType === "streetaddress") imp = 0.65;
    imp = imp * (Math.min(100, Math.max(50, score)) / 100) - idx * 0.04;
    return {
      lat: Number(c.location?.y),
      lon: Number(c.location?.x),
      label: a.Match_addr || c.address || query,
      name: a.City || a.Match_addr || c.address || query,
      city: a.City || null,
      cc: a.Country ? String(a.Country).toLowerCase() : null,
      state: a.Region ? String(a.Region).toLowerCase() : null,
      placeType: type,
      matchScore: score,
      geocoder: "arcgis",
      importance: Math.max(0.1, imp),
    };
  });
}

export async function resolveLocationCandidates(fetchImpl, rawPlace) {
  const expanded = expandPlaceAlias(rawPlace);
  const direct = parseCoordinatePair(expanded);
  if (direct) return direct;

  // Primary: ArcGIS World Geocoding (CF-friendly, zero 521/629 blocks, exact airports + landmarks + cities).
  let combined = [];
  const errs = [];
  try {
    const ag = await geocodeArcgisCandidates(fetchImpl, expanded);
    if (ag.length) {
      return scoreCandidates(ag, expanded);
    }
  } catch (agErr) {
    errs.push(`arcgis: ${agErr.message}`);
  }

  // Fallback: Photon + Nominatim in parallel (also satisfies offline mocked tests).
  const [phRes, nomRes] = await Promise.allSettled([
    geocodePhotonCandidates(fetchImpl, expanded),
    geocodeNominatimCandidates(fetchImpl, expanded),
  ]);
  if (nomRes.status === "fulfilled") combined.push(...nomRes.value);
  if (phRes.status === "fulfilled") combined.push(...phRes.value);

  // Tertiary fallback: Open-Meteo Geocoding API (cities/towns).
  if (!combined.length) {
    try {
      const om = await geocodeOpenMeteoCandidates(fetchImpl, expanded);
      combined.push(...om);
    } catch (omErr) {
      const phErr = phRes.status === "rejected" ? phRes.reason?.message : "empty";
      const nomErr = nomRes.status === "rejected" ? nomRes.reason?.message : "empty";
      throw new Error(`unable to geocode "${rawPlace}": ${errs.join("; ")}; photon: ${phErr}; nominatim: ${nomErr}; open-meteo: ${omErr.message}`);
    }
  }

  return scoreCandidates(combined, expanded);
}

export function pickBestOriginDestinationPair(fromCands, toCands) {
  const maxF = Math.max(...fromCands.map((c) => c.importance || 0));
  const maxT = Math.max(...toCands.map((c) => c.importance || 0));
  let best = { fromPt: fromCands[0], toPt: toCands[0], score: -Infinity };
  for (const f of fromCands) {
    for (const t of toCands) {
      const fImp = f.importance || 0;
      const tImp = t.importance || 0;
      const fBase = f.scoreBase ?? fImp;
      const tBase = t.scoreBase ?? tImp;
      const sameCountry = f.cc && t.cc && f.cc === t.cc ? 0.22 : 0;
      // Only apply same-state co-location bonus when neither candidate is a tiny namesake
      // losing badly to a major city (prevents Detroit, Pike County IL beating Detroit, MI).
      const fIsWeakNamesake = maxF >= 0.65 && fImp < 0.45;
      const tIsWeakNamesake = maxT >= 0.65 && tImp < 0.45;
      const sameState =
        sameCountry > 0 &&
        f.state &&
        t.state &&
        f.state === t.state &&
        !fIsWeakNamesake &&
        !tIsWeakNamesake &&
        Math.min(fBase, tBase) < 0.7
          ? 0.28
          : 0;
      const score = fBase + tBase + sameCountry + sameState;
      if (score > best.score) {
        best = { fromPt: f, toPt: t, score };
      }
    }
  }
  return { fromPt: best.fromPt, toPt: best.toPt };
}

function normalizeMode(raw, freeText) {
  const s = `${raw || ""} ${freeText || ""}`.toLowerCase();
  if (/\b(walk|walking|on foot|foot|pedestrian|hike)\b/.test(s)) return "walking";
  if (/\b(bike|biking|bicycle|cycling|cycle)\b/.test(s)) return "cycling";
  return "driving";
}

function formatDurationHuman(sec) {
  const totalMin = Math.round(sec / 60);
  if (totalMin >= 60) {
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return `${h}h ${m}m (${(sec / 60).toFixed(1)} min)`;
  }
  return `${(sec / 60).toFixed(1)} min`;
}

async function queryOsrmSingle(fetchImpl, baseUrl, fromPt, toPt, modeLabel) {
  const url = `${baseUrl}/${fromPt.lon},${fromPt.lat};${toPt.lon},${toPt.lat}?overview=false&alternatives=false`;
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "XYZyrAI-Telegraph-RouteETA/2.0" },
  });
  if (!res.ok) throw new Error(`OSRM (${baseUrl}) HTTP ${res.status}`);
  const data = await res.json();
  if (data.code !== "Ok" || !Array.isArray(data.routes) || !data.routes.length) {
    throw new Error(`OSRM routing failed (${data.code || "no route"})`);
  }
  const route = data.routes[0];
  const durationSec = Math.max(1, Math.round(Number(route.duration)));
  const distanceMeters = Math.round(Number(route.distance));
  const distanceKm = Number((distanceMeters / 1000).toFixed(3));
  const distanceMiles = Number((distanceMeters / 1609.344).toFixed(2));
  return {
    duration: durationSec,
    duration_minutes: Number((durationSec / 60).toFixed(2)),
    distance_meters: distanceMeters,
    distance_m: distanceMeters,
    distance_km: distanceKm,
    distance_miles: distanceMiles,
    mode: modeLabel,
    router: baseUrl.includes("openstreetmap.de") ? "FOSSGIS OSRM" : "OSRM",
  };
}

async function queryOsrmRoute(fetchImpl, fromPt, toPt, mode = "driving") {
  let routers;
  if (mode === "walking") {
    routers = ["https://routing.openstreetmap.de/routed-foot/route/v1/foot"];
  } else if (mode === "cycling") {
    routers = ["https://routing.openstreetmap.de/routed-bike/route/v1/bike"];
  } else {
    routers = [
      "https://router.project-osrm.org/route/v1/driving",
      "https://routing.openstreetmap.de/routed-car/route/v1/driving",
    ];
  }
  const errs = [];
  for (const r of routers) {
    try {
      return await queryOsrmSingle(fetchImpl, r, fromPt, toPt, mode);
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

function cleanPlacePhrase(s) {
  return String(s || "")
    .replace(/\s+(?:right now|today|tonight|currently|by car|on foot|by bike|walking|cycling|driving|under current traffic|via .*)$/i, "")
    .replace(/[?.!,;:]+$/, "")
    .trim();
}

function extractRouteFromQuestion(text) {
  const s = String(text || "").trim();
  const patterns = [
    /\bfrom\s+(.+?)\s+to\s+(.+?)(?:\s+right now|\s+today|\s+by car|\s+on foot|\s+by bike|\s+under current|\s+and\s+which|\?|$)/i,
    /\bbetween\s+(.+?)\s+and\s+(.+?)(?:\s+right now|\s+today|\s+by car|\s+on foot|\s+by bike|\s+under current|\?|$)/i,
    /^\s*(.+?)\s*(?:->|→)\s*(.+?)\s*$/,
    /^\s*(?:eta|drive|driving|route|travel time|distance)?\s*(?:from\s+)?(.+?)\s+to\s+(.+?)\s*\??\s*$/i,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m && m[1] && m[2]) {
      const origin = cleanPlacePhrase(m[1]);
      const destination = cleanPlacePhrase(m[2]);
      if (origin && destination && origin.toLowerCase() !== destination.toLowerCase()) {
        return { origin, destination };
      }
    }
  }
  return { origin: null, destination: null };
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "xyzyr-route-eta",
      intents: ["ROUTE_ETA_GENERAL"],
      version: "2.0.0",
    });
  }
  const hasAnyParam = ["origin", "destination", "from", "to", "start", "end", "query", "question", "prompt", "q"].some((k) =>
    url.searchParams.has(k)
  );
  if (url.pathname === "/" && request.method === "GET" && !hasAnyParam) {
    return jsonResponse({
      name: "XYZyrAI Route ETA Oracle",
      slug: "xyzyr-route-eta",
      intents: ["ROUTE_ETA_GENERAL"],
      endpoints: ["/eta?origin=Chicago+Loop&destination=O%27Hare+International+Airport", "/route-eta", "/health"],
      sources: ["OpenStreetMap Nominatim", "Komoot Photon", "Open-Meteo Geocoding", "OSRM", "FOSSGIS OSRM"],
    });
  }
  if (url.pathname !== "/eta" && url.pathname !== "/route-eta" && url.pathname !== "/") {
    return jsonResponse({ error: "not found", status: "unavailable" }, 404);
  }

  let body = {};
  if (request.method === "POST") {
    body = await request.json().catch(() => ({}));
  }

  const freeText = pickParam(url, body, ["question", "query", "prompt", "q"]);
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

  if ((!origin || !destination) && freeText) {
    const extracted = extractRouteFromQuestion(freeText);
    origin = origin || extracted.origin;
    destination = destination || extracted.destination;
  }

  if (!origin || !String(origin).trim() || !destination || !String(destination).trim()) {
    return jsonResponse(
      { error: "both origin and destination (or a question naming from X to Y) are required", status: "unavailable", verdict: "invalid_input" },
      400
    );
  }

  const modeRaw = pickParam(url, body, ["mode", "profile", "transport", "travel_mode"]);
  const mode = normalizeMode(modeRaw, freeText);
  const originStr = String(origin).trim();
  const destStr = String(destination).trim();

  try {
    let [fromCands, toCands] = await Promise.all([
      resolveLocationCandidates(fetchImpl, originStr),
      resolveLocationCandidates(fetchImpl, destStr),
    ]);
    let { fromPt, toPt } = pickBestOriginDestinationPair(fromCands, toCands);

    // Co-locate ambiguous landmarks / districts / stations paired with an airport or city
    // (e.g. "LHR" + "Paddington" -> Paddington, Greater London; "Union Station" + "O'Hare" -> Chicago Union Station).
    const isAirportStr = (s) =>
      Boolean(AIRPORT_ALIASES[String(s || "").trim().toUpperCase()]) || /\bairport\b/i.test(String(s || ""));
    const distInitKm = haversineKm(fromPt, toPt);
    if (distInitKm > 120) {
      const originIsAnchor = isAirportStr(originStr) || fromPt.placeType?.includes("airport");
      const destIsAnchor = isAirportStr(destStr) || toPt.placeType?.includes("airport");
      const tryBiasRegeocode = async (targetStr, currentPt, anchorPt) => {
        const expandedTarget = expandPlaceAlias(targetStr);
        const qNorm = normalizeName(targetStr.split(",")[0]);
        const wordRe = qNorm ? new RegExp(`\\b${qNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`) : null;
        const matchesName = (c) =>
          !wordRe || wordRe.test(normalizeName(c.label)) || wordRe.test(normalizeName(c.name));
        const biased = await geocodeArcgisCandidates(fetchImpl, expandedTarget, anchorPt).catch(() => null);
        const closeMatch = biased?.find(
          (c) => (c.matchScore ?? 0) >= 95 && matchesName(c) && haversineKm(c, anchorPt) <= 120
        );
        if (closeMatch) return closeMatch;
        const scope = [anchorPt.city, anchorPt.state].filter(Boolean).join(", ");
        if (scope) {
          const retry = await resolveLocationCandidates(fetchImpl, `${targetStr}, ${scope}`).catch(() => null);
          const closeRetry = retry?.find((c) => matchesName(c) && haversineKm(c, anchorPt) <= 120);
          if (closeRetry) return closeRetry;
        }
        return null;
      };

      if (!destStr.includes(",") && (originIsAnchor || AMBIGUOUS_LANDMARK_RE.test(destStr))) {
        const betterTo = await tryBiasRegeocode(destStr, toPt, fromPt);
        if (betterTo) toPt = betterTo;
      } else if (!originStr.includes(",") && (destIsAnchor || AMBIGUOUS_LANDMARK_RE.test(originStr))) {
        const betterFrom = await tryBiasRegeocode(originStr, fromPt, toPt);
        if (betterFrom) fromPt = betterFrom;
      }
    }

    const route = await queryOsrmRoute(fetchImpl, fromPt, toPt, mode);
    const fromCoords = `${fromPt.lat.toFixed(6)},${fromPt.lon.toFixed(6)}`;
    const toCoords = `${toPt.lat.toFixed(6)},${toPt.lon.toFixed(6)}`;
    const humanDur = formatDurationHuman(route.duration);
    const modeTitle = mode === "walking" ? "Walking" : mode === "cycling" ? "Cycling" : "Driving";
    const summary =
      `${modeTitle} from ${fromPt.label} (${fromCoords}) to ${toPt.label} (${toCoords}) takes ` +
      `${route.duration} seconds (${humanDur}) over ${route.distance_km.toFixed(2)} km (${route.distance_miles} mi) ` +
      `via ${route.router} free-flow ${mode} routing (no live traffic).`;

    return jsonResponse({
      intent: "ROUTE_ETA_GENERAL",
      status: "ok",
      found: true,
      verdict: "found",
      confidence: 0.98,
      duration: route.duration,
      duration_seconds: route.duration,
      duration_minutes: route.duration_minutes,
      duration_human: humanDur,
      distance_meters: route.distance_meters,
      distance_m: route.distance_m,
      distance_km: route.distance_km,
      distance_miles: route.distance_miles,
      mode,
      origin: originStr,
      destination: destStr,
      from_resolved: fromPt.label,
      to_resolved: toPt.label,
      from_coords: fromCoords,
      to_coords: toCoords,
      unit: "seconds",
      reason: summary,
      summary,
      answer: summary,
      source: `${route.router} ${mode} (${fromPt.geocoder} -> ${toPt.geocoder})`,
      as_of: new Date().toISOString(),
    });
  } catch (err) {
    const status = /no match|no route|unable to geocode/i.test(err.message) ? 404 : 502;
    return jsonResponse(
      { error: err.message, status: "unavailable", found: false, verdict: "unavailable", confidence: 0, reason: err.message },
      status
    );
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
