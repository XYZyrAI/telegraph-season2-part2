/**
 * xyzyr-macro-econ — Macroeconomic Indicator Miner (MACRO_ECONOMIC_INDICATOR_GENERAL)
 * Keyless multi-source authoritative oracle:
 *   1. World Bank Open Data API v2 (primary for annual country/aggregate statistics)
 *   2. IMF World Economic Outlook DataMapper API v1 (resilient fallback when WB stalls/misses)
 *   3. NY Fed Markets API (EFFR / SOFR overnight policy benchmarks)
 *   4. US Treasury Fiscal Data API (Debt to the Penny)
 *
 * Accepts structured query/body params (indicator, country, year + aliases) AND
 * full natural-language questions (question, query, prompt, q, text).
 */

const INDICATOR_DEFS = {
  "unemployment rate": { code: "SL.UEM.TOTL.ZS", imf: "LUR", unit: "percent", label: "Unemployment rate (% of total labor force)", isPct: true },
  unemployment: { code: "SL.UEM.TOTL.ZS", imf: "LUR", unit: "percent", label: "Unemployment rate (% of total labor force)", isPct: true },
  jobless: { code: "SL.UEM.TOTL.ZS", imf: "LUR", unit: "percent", label: "Unemployment rate (% of total labor force)", isPct: true },
  "jobless rate": { code: "SL.UEM.TOTL.ZS", imf: "LUR", unit: "percent", label: "Unemployment rate (% of total labor force)", isPct: true },
  "unemployment national": { code: "SL.UEM.TOTL.NE.ZS", imf: "LUR", unit: "percent", label: "Unemployment rate, national estimate (% of total labor force)", isPct: true },
  "sl.uem.totl.zs": { code: "SL.UEM.TOTL.ZS", imf: "LUR", unit: "percent", label: "Unemployment rate (% of total labor force)", isPct: true },
  "sl.uem.totl.ne.zs": { code: "SL.UEM.TOTL.NE.ZS", imf: "LUR", unit: "percent", label: "Unemployment rate, national estimate (% of total labor force)", isPct: true },
  "labor force participation": { code: "SL.TLF.CACT.ZS", imf: null, unit: "percent", label: "Labor force participation rate (% of total population ages 15+)", isPct: true },
  "labour force participation": { code: "SL.TLF.CACT.ZS", imf: null, unit: "percent", label: "Labor force participation rate (% of total population ages 15+)", isPct: true },
  "sl.tlf.cact.zs": { code: "SL.TLF.CACT.ZS", imf: null, unit: "percent", label: "Labor force participation rate (% of total population ages 15+)", isPct: true },

  inflation: { code: "FP.CPI.TOTL.ZG", imf: "PCPIPCH", unit: "percent", label: "Inflation, consumer prices (annual %)", isPct: true },
  "inflation rate": { code: "FP.CPI.TOTL.ZG", imf: "PCPIPCH", unit: "percent", label: "Inflation, consumer prices (annual %)", isPct: true },
  cpi: { code: "FP.CPI.TOTL.ZG", imf: "PCPIPCH", unit: "percent", label: "Inflation, consumer prices (annual %)", isPct: true },
  "cpi inflation": { code: "FP.CPI.TOTL.ZG", imf: "PCPIPCH", unit: "percent", label: "Inflation, consumer prices (annual %)", isPct: true },
  "consumer price": { code: "FP.CPI.TOTL.ZG", imf: "PCPIPCH", unit: "percent", label: "Inflation, consumer prices (annual %)", isPct: true },
  "consumer price index": { code: "FP.CPI.TOTL.ZG", imf: "PCPIPCH", unit: "percent", label: "Inflation, consumer prices (annual %)", isPct: true },
  "consumer prices": { code: "FP.CPI.TOTL.ZG", imf: "PCPIPCH", unit: "percent", label: "Inflation, consumer prices (annual %)", isPct: true },
  "fp.cpi.totl.zg": { code: "FP.CPI.TOTL.ZG", imf: "PCPIPCH", unit: "percent", label: "Inflation, consumer prices (annual %)", isPct: true },

  "gdp growth": { code: "NY.GDP.MKTP.KD.ZG", imf: "NGDP_RPCH", unit: "percent", label: "GDP growth (annual %)", isPct: true },
  "real gdp growth": { code: "NY.GDP.MKTP.KD.ZG", imf: "NGDP_RPCH", unit: "percent", label: "GDP growth (annual %)", isPct: true },
  "real gdp": { code: "NY.GDP.MKTP.KD.ZG", imf: "NGDP_RPCH", unit: "percent", label: "GDP growth (annual %)", isPct: true },
  "economic growth": { code: "NY.GDP.MKTP.KD.ZG", imf: "NGDP_RPCH", unit: "percent", label: "GDP growth (annual %)", isPct: true },
  "ny.gdp.mktp.kd.zg": { code: "NY.GDP.MKTP.KD.ZG", imf: "NGDP_RPCH", unit: "percent", label: "GDP growth (annual %)", isPct: true },

  "gdp per capita": { code: "NY.GDP.PCAP.CD", imf: "NGDPDPC", unit: "USD", label: "GDP per capita (current US$)", isPct: false },
  "ny.gdp.pcap.cd": { code: "NY.GDP.PCAP.CD", imf: "NGDPDPC", unit: "USD", label: "GDP per capita (current US$)", isPct: false },

  gdp: { code: "NY.GDP.MKTP.CD", imf: "NGDPD", unit: "USD", label: "GDP (current US$)", isPct: false, imfScale: 1e9 },
  "nominal gdp": { code: "NY.GDP.MKTP.CD", imf: "NGDPD", unit: "USD", label: "GDP (current US$)", isPct: false, imfScale: 1e9 },
  "ny.gdp.mktp.cd": { code: "NY.GDP.MKTP.CD", imf: "NGDPD", unit: "USD", label: "GDP (current US$)", isPct: false, imfScale: 1e9 },

  "government debt": { code: "GC.DOD.TOTL.GD.ZS", imf: "GGXWDG_NGDP", unit: "percent", label: "Central government debt, total (% of GDP)", isPct: true },
  "gov debt": { code: "GC.DOD.TOTL.GD.ZS", imf: "GGXWDG_NGDP", unit: "percent", label: "Central government debt, total (% of GDP)", isPct: true },
  "govt debt": { code: "GC.DOD.TOTL.GD.ZS", imf: "GGXWDG_NGDP", unit: "percent", label: "Central government debt, total (% of GDP)", isPct: true },
  "general government debt": { code: "GC.DOD.TOTL.GD.ZS", imf: "GGXWDG_NGDP", unit: "percent", label: "Central government debt, total (% of GDP)", isPct: true },
  "sovereign debt": { code: "GC.DOD.TOTL.GD.ZS", imf: "GGXWDG_NGDP", unit: "percent", label: "Central government debt, total (% of GDP)", isPct: true },
  "public debt": { code: "GC.DOD.TOTL.GD.ZS", imf: "GGXWDG_NGDP", unit: "percent", label: "Central government debt, total (% of GDP)", isPct: true },
  "debt to gdp": { code: "GC.DOD.TOTL.GD.ZS", imf: "GGXWDG_NGDP", unit: "percent", label: "Central government debt, total (% of GDP)", isPct: true },
  "debt-to-gdp": { code: "GC.DOD.TOTL.GD.ZS", imf: "GGXWDG_NGDP", unit: "percent", label: "Central government debt, total (% of GDP)", isPct: true },
  debt: { code: "GC.DOD.TOTL.GD.ZS", imf: "GGXWDG_NGDP", unit: "percent", label: "Central government debt, total (% of GDP)", isPct: true },
  "gc.dod.totl.gd.zs": { code: "GC.DOD.TOTL.GD.ZS", imf: "GGXWDG_NGDP", unit: "percent", label: "Central government debt, total (% of GDP)", isPct: true },

  "current account": { code: "BN.CAB.XOKA.GD.ZS", imf: "BCA_NGDPD", unit: "percent", label: "Current account balance (% of GDP)", isPct: true },
  "current account balance": { code: "BN.CAB.XOKA.GD.ZS", imf: "BCA_NGDPD", unit: "percent", label: "Current account balance (% of GDP)", isPct: true },
  "bn.cab.xoka.gd.zs": { code: "BN.CAB.XOKA.GD.ZS", imf: "BCA_NGDPD", unit: "percent", label: "Current account balance (% of GDP)", isPct: true },

  exports: { code: "NE.EXP.GNFS.ZS", imf: null, unit: "percent", label: "Exports of goods and services (% of GDP)", isPct: true },
  "ne.exp.gnfs.zs": { code: "NE.EXP.GNFS.ZS", imf: null, unit: "percent", label: "Exports of goods and services (% of GDP)", isPct: true },

  population: { code: "SP.POP.TOTL", imf: "LP", unit: "persons", label: "Population, total", isPct: false, imfScale: 1e6 },
  "sp.pop.totl": { code: "SP.POP.TOTL", imf: "LP", unit: "persons", label: "Population, total", isPct: false, imfScale: 1e6 },

  "real interest rate": { code: "FR.INR.RINR", imf: null, unit: "percent", label: "Real interest rate (%)", isPct: true },
  "fr.inr.rinr": { code: "FR.INR.RINR", imf: null, unit: "percent", label: "Real interest rate (%)", isPct: true },

  "life expectancy": { code: "SP.DYN.LE00.IN", imf: null, unit: "years", label: "Life expectancy at birth, total (years)", isPct: false },
  "sp.dyn.le00.in": { code: "SP.DYN.LE00.IN", imf: null, unit: "years", label: "Life expectancy at birth, total (years)", isPct: false },

  "federal funds rate": { code: "EFFR", special: "nyfed_effr", unit: "percent", label: "Effective Federal Funds Rate (EFFR)", isPct: true },
  "federal funds": { code: "EFFR", special: "nyfed_effr", unit: "percent", label: "Effective Federal Funds Rate (EFFR)", isPct: true },
  "fed funds": { code: "EFFR", special: "nyfed_effr", unit: "percent", label: "Effective Federal Funds Rate (EFFR)", isPct: true },
  "fed funds rate": { code: "EFFR", special: "nyfed_effr", unit: "percent", label: "Effective Federal Funds Rate (EFFR)", isPct: true },
  "policy rate": { code: "EFFR", special: "nyfed_effr", unit: "percent", label: "Effective Federal Funds Rate (EFFR)", isPct: true },
  "interest rate": { code: "EFFR", special: "nyfed_effr", unit: "percent", label: "Effective Federal Funds Rate (EFFR)", isPct: true },
  effr: { code: "EFFR", special: "nyfed_effr", unit: "percent", label: "Effective Federal Funds Rate (EFFR)", isPct: true },
  sofr: { code: "SOFR", special: "nyfed_sofr", unit: "percent", label: "Secured Overnight Financing Rate (SOFR)", isPct: true },
  "us debt": { code: "DEBT_TO_PENNY", special: "us_debt", unit: "USD", label: "U.S. Total Public Debt Outstanding", isPct: false },
  "federal debt": { code: "DEBT_TO_PENNY", special: "us_debt", unit: "USD", label: "U.S. Total Public Debt Outstanding", isPct: false },
  "national debt": { code: "DEBT_TO_PENNY", special: "us_debt", unit: "USD", label: "U.S. Total Public Debt Outstanding", isPct: false },
  "debt to the penny": { code: "DEBT_TO_PENNY", special: "us_debt", unit: "USD", label: "U.S. Total Public Debt Outstanding", isPct: false },
  "unemp": { code: "SL.UEM.TOTL.ZS", imf: "LUR", unit: "percent", label: "Unemployment rate (% of total labor force)", isPct: true },
  "unemp rate": { code: "SL.UEM.TOTL.ZS", imf: "LUR", unit: "percent", label: "Unemployment rate (% of total labor force)", isPct: true },
  "pop": { code: "SP.POP.TOTL", imf: "LP", unit: "persons", label: "Population, total", isPct: false, imfScale: 1e6 },
  "cpi yoy": { code: "FP.CPI.TOTL.ZG", imf: "PCPIPCH", unit: "percent", label: "Inflation, consumer prices (annual %)", isPct: true },
  "inflation yoy": { code: "FP.CPI.TOTL.ZG", imf: "PCPIPCH", unit: "percent", label: "Inflation, consumer prices (annual %)", isPct: true },
  "gdp growth rate": { code: "NY.GDP.MKTP.KD.ZG", imf: "NGDP_RPCH", unit: "percent", label: "GDP growth (annual %)", isPct: true },
  "gdp nominal": { code: "NY.GDP.MKTP.CD", imf: "NGDPD", unit: "USD", label: "GDP (current US$)", isPct: false, imfScale: 1e9 },
};

// Longer phrases first for free-text matching
const INDICATOR_PATTERNS = [
  { re: /\b(?:unemployment(?:\s+rate)?|jobless(?:\s+rate)?|u-?3\b|sl\.uem\.totl\.zs)\b/i, key: "unemployment rate" },
  { re: /\b(?:labou?r\s+force\s+participation|sl\.tlf\.cact\.zs)\b/i, key: "labor force participation" },
  { re: /\b(?:sofr)\b/i, key: "sofr" },
  { re: /\b(?:fed(?:eral)?\s+funds(?:\s+effective)?(?:\s+target)?(?:\s+rate)?|effr|fomc\s+rate|policy\s+rate)\b/i, key: "federal funds rate" },
  { re: /\b(?:real\s+interest\s+rate|fr\.inr\.rinr)\b/i, key: "real interest rate" },
  { re: /\b(?:interest\s+rate)\b/i, key: "interest rate" },
  { re: /\b(?:cpi(?:\s+inflation|\s+yoy|\s+year[- ]over[- ]year)?|consumer\s+price(?:\s+index|s)?|inflation(?:\s+rate)?|fp\.cpi\.totl\.zg)\b/i, key: "inflation" },
  { re: /\b(?:gdp\s+per\s+capita|ny\.gdp\.pcap\.cd)\b/i, key: "gdp per capita" },
  { re: /\b(?:real\s+gdp(?:\s+growth)?|gdp\s+growth|economic\s+growth|ny\.gdp\.mktp\.kd\.zg)\b/i, key: "gdp growth" },
  { re: /\b(?:debt\s+to\s+the\s+penny|total\s+public\s+debt\s+outstanding)\b/i, key: "debt to the penny" },
  { re: /\b(?:debt[- ]to[- ]gdp|government\s+debt|public\s+debt|national\s+debt|gc\.dod\.totl\.gd\.zs)\b/i, key: "government debt" },
  { re: /\b(?:current\s+account(?:\s+balance)?|bn\.cab\.xoka\.gd\.zs)\b/i, key: "current account" },
  { re: /\b(?:exports?(?:\s+of\s+goods|\s+as\s+a\s+share|\s*%|\s+to\s+gdp)?|ne\.exp\.gnfs\.zs)\b/i, key: "exports" },
  { re: /\b(?:population|sp\.pop\.totl)\b/i, key: "population" },
  { re: /\b(?:life\s+expectancy|sp\.dyn\.le00\.in)\b/i, key: "life expectancy" },
  { re: /\b(?:nominal\s+gdp|gdp|ny\.gdp\.mktp\.cd)\b/i, key: "gdp" },
];

const COUNTRY_ALIASES = {
  us: "USA", usa: "USA", "u.s.": "USA", "u.s": "USA", "u.s.a.": "USA", "u.s.a": "USA",
  "united states": "USA", "united states of america": "USA", america: "USA", american: "USA",
  uk: "GBR", gb: "GBR", gbr: "GBR", "u.k.": "GBR", "u.k": "GBR",
  "united kingdom": "GBR", britain: "GBR", "great britain": "GBR", england: "GBR", british: "GBR",
  de: "DEU", deu: "DEU", germany: "DEU", german: "DEU",
  fr: "FRA", fra: "FRA", france: "FRA", french: "FRA",
  jp: "JPN", jpn: "JPN", japan: "JPN", japanese: "JPN",
  cn: "CHN", chn: "CHN", china: "CHN", chinese: "CHN", prc: "CHN",
  in: "IND", ind: "IND", india: "IND", indian: "IND",
  ca: "CAN", can: "CAN", canada: "CAN", canadian: "CAN",
  au: "AUS", aus: "AUS", australia: "AUS", australian: "AUS",
  br: "BRA", bra: "BRA", brazil: "BRA", brasil: "BRA",
  kr: "KOR", kor: "KOR", "south korea": "KOR", korea: "KOR", "republic of korea": "KOR",
  it: "ITA", ita: "ITA", italy: "ITA", italian: "ITA",
  es: "ESP", esp: "ESP", spain: "ESP", spanish: "ESP",
  nl: "NLD", nld: "NLD", netherlands: "NLD", "the netherlands": "NLD", holland: "NLD",
  ch: "CHE", che: "CHE", switzerland: "CHE", swiss: "CHE",
  se: "SWE", swe: "SWE", sweden: "SWE",
  no: "NOR", nor: "NOR", norway: "NOR",
  dk: "DNK", dnk: "DNK", denmark: "DNK",
  fi: "FIN", fin: "FIN", finland: "FIN",
  ie: "IRL", irl: "IRL", ireland: "IRL",
  be: "BEL", bel: "BEL", belgium: "BEL",
  at: "AUT", aut: "AUT", austria: "AUT",
  pt: "PRT", prt: "PRT", portugal: "PRT",
  gr: "GRC", grc: "GRC", greece: "GRC",
  pl: "POL", pol: "POL", poland: "POL",
  cz: "CZE", cze: "CZE", czechia: "CZE", "czech republic": "CZE",
  hu: "HUN", hun: "HUN", hungary: "HUN",
  ro: "ROU", rou: "ROU", romania: "ROU",
  bg: "BGR", bgr: "BGR", bulgaria: "BGR",
  hr: "HRV", hrv: "HRV", croatia: "HRV",
  sk: "SVK", svk: "SVK", slovakia: "SVK",
  si: "SVN", svn: "SVN", slovenia: "SVN",
  ee: "EST", est: "EST", estonia: "EST",
  lv: "LVA", lva: "LVA", latvia: "LVA",
  lt: "LTU", ltu: "LTU", lithuania: "LTU",
  ua: "UKR", ukr: "UKR", ukraine: "UKR",
  ru: "RUS", rus: "RUS", russia: "RUS", "russian federation": "RUS",
  tr: "TUR", tur: "TUR", turkey: "TUR", turkiye: "TUR", "türkiye": "TUR",
  sg: "SGP", sgp: "SGP", singapore: "SGP",
  th: "THA", tha: "THA", thailand: "THA",
  mx: "MEX", mex: "MEX", mexico: "MEX",
  id: "IDN", idn: "IDN", indonesia: "IDN",
  vn: "VNM", vnm: "VNM", vietnam: "VNM", "viet nam": "VNM",
  my: "MYS", mys: "MYS", malaysia: "MYS",
  ph: "PHL", phl: "PHL", philippines: "PHL",
  pk: "PAK", pak: "PAK", pakistan: "PAK",
  bd: "BGD", bgd: "BGD", bangladesh: "BGD",
  tw: "TWN", twn: "TWN", taiwan: "TWN",
  hk: "HKG", hkg: "HKG", "hong kong": "HKG",
  nz: "NZL", nzl: "NZL", "new zealand": "NZL",
  za: "ZAF", zaf: "ZAF", "south africa": "ZAF",
  ng: "NGA", nga: "NGA", nigeria: "NGA",
  eg: "EGY", egy: "EGY", egypt: "EGY",
  ke: "KEN", ken: "KEN", kenya: "KEN",
  ma: "MAR", mar: "MAR", morocco: "MAR",
  gh: "GHA", gha: "GHA", ghana: "GHA",
  et: "ETH", eth: "ETH", ethiopia: "ETH",
  ci: "CIV", civ: "CIV", "ivory coast": "CIV", "cote d'ivoire": "CIV", "côte d'ivoire": "CIV",
  sa: "SAU", sau: "SAU", "saudi arabia": "SAU",
  ae: "ARE", are: "ARE", uae: "ARE", "united arab emirates": "ARE",
  il: "ISR", isr: "ISR", israel: "ISR",
  ir: "IRN", irn: "IRN", iran: "IRN",
  iq: "IRQ", irq: "IRQ", iraq: "IRQ",
  qa: "QAT", qat: "QAT", qatar: "QAT",
  ar: "ARG", arg: "ARG", argentina: "ARG",
  cl: "CHL", chl: "CHL", chile: "CHL",
  co: "COL", col: "COL", colombia: "COL",
  pe: "PER", per: "PER", peru: "PER",
  ve: "VEN", ven: "VEN", venezuela: "VEN",
  // World Bank Aggregates
  eu: "EUU", euu: "EUU", "european union": "EUU",
  emu: "EMU", ea: "EMU", ez: "EMU", "euro area": "EMU", eurozone: "EMU", "euro zone": "EMU",
  world: "WLD", wld: "WLD", global: "WLD",
  ssf: "SSF", "sub-saharan africa": "SSF",
  oecd: "OED", oed: "OED", "oecd members": "OED",
  eas: "EAS", "east asia & pacific": "EAS", "east asia": "EAS",
  ecs: "ECS", "europe & central asia": "ECS",
  lcn: "LCN", "latin america": "LCN", "latin america & caribbean": "LCN",
  mea: "MEA", "middle east & north africa": "MEA",
  nac: "NAC", "north america": "NAC",
  sas: "SAS", "south asia": "SAS",
};

const ISO3_NAMES = {
  USA: "United States", GBR: "United Kingdom", DEU: "Germany", FRA: "France", JPN: "Japan",
  CHN: "China", IND: "India", CAN: "Canada", AUS: "Australia", BRA: "Brazil", KOR: "South Korea",
  ITA: "Italy", ESP: "Spain", NLD: "Netherlands", CHE: "Switzerland", SWE: "Sweden", NOR: "Norway",
  DNK: "Denmark", FIN: "Finland", IRL: "Ireland", BEL: "Belgium", AUT: "Austria", PRT: "Portugal",
  GRC: "Greece", POL: "Poland", CZE: "Czechia", HUN: "Hungary", ROU: "Romania", UKR: "Ukraine",
  RUS: "Russia", TUR: "Turkiye", SGP: "Singapore", THA: "Thailand", MEX: "Mexico", IDN: "Indonesia",
  VNM: "Vietnam", MYS: "Malaysia", PHL: "Philippines", PAK: "Pakistan", BGD: "Bangladesh",
  HKG: "Hong Kong", NZL: "New Zealand", ZAF: "South Africa", NGA: "Nigeria", EGY: "Egypt",
  SAU: "Saudi Arabia", ARE: "United Arab Emirates", ISR: "Israel", ARG: "Argentina", CHL: "Chile",
  COL: "Colombia", PER: "Peru", EUU: "European Union", EMU: "Euro area", WLD: "World",
  SSF: "Sub-Saharan Africa", OED: "OECD members",
};

// Longer alias keys sorted once for safe extraction from natural-language questions
const COUNTRY_PHRASES = Object.keys(COUNTRY_ALIASES)
  .filter((k) => k.length >= 4) // avoid 2-3 letter false hits inside normal words
  .sort((a, b) => b.length - a.length);

let cachedWbCountries = null;
let cachedWbCountriesAt = 0;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=300",
    },
  });
}

async function fetchWithTimeout(fetchImpl, url, opts = {}, timeoutMs = 5500, retries = 1) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const merged = {
        ...opts,
        headers: {
          accept: "application/json",
          "user-agent": "xyzyr-macro-econ/2.0",
          ...(opts.headers || {}),
        },
        signal: opts.signal ?? AbortSignal.timeout(timeoutMs),
      };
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

export function resolveIndicator(raw) {
  const clean = String(raw || "").trim();
  if (!clean) return INDICATOR_DEFS["unemployment rate"];
  // Direct World Bank WDI indicator code (e.g. SL.UEM.TOTL.ZS, SP.DYN.TFRT.IN)
  if (/^[a-z]{2}\.[a-z0-9_.]+$/i.test(clean)) {
    const lowerCode = clean.toLowerCase();
    if (INDICATOR_DEFS[lowerCode]) return INDICATOR_DEFS[lowerCode];
    const code = clean.toUpperCase();
    return { code, imf: null, unit: code.endsWith(".ZS") || code.endsWith(".ZG") ? "percent" : "units", label: code, isPct: code.endsWith(".ZS") || code.endsWith(".ZG") };
  }
  // Normalize underscores, hyphens, and slashes to spaces so gdp_growth, gov_debt, us_debt, debt-to-gdp all match
  const norm = clean.toLowerCase().replace(/[_\-/]+/g, " ").replace(/\s+/g, " ").trim();
  if (INDICATOR_DEFS[norm]) return INDICATOR_DEFS[norm];
  // Substring/regex alias matching
  for (const p of INDICATOR_PATTERNS) {
    if (p.re.test(norm)) return INDICATOR_DEFS[p.key];
  }
  return null;
}

function extractCountryFromQuestion(text) {
  const lower = String(text || "").toLowerCase();
  if (!lower) return null;
  for (const phrase of COUNTRY_PHRASES) {
    const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(^|[^a-z])${esc}([^a-z]|$)`, "i").test(lower)) {
      return phrase;
    }
  }
  // Explicit 2-3 letter uppercase codes like "US", "UK", "EU", "DE", "JP", "USA", "DEU"
  const codeMatch = String(text || "").match(/\b(USA|GBR|DEU|FRA|JPN|CHN|IND|CAN|AUS|BRA|KOR|ITA|ESP|NLD|CHE|SWE|NOR|SGP|THA|MEX|IDN|VNM|MYS|PHL|ZAF|NGA|EGY|TUR|RUS|ARG|CHL|COL|PER|SAU|ARE|ISR|POL|IRL|UK|EU|EMU|WLD|US|JP|DE|FR|CN|IN|CA|AU|BR)\b/);
  if (codeMatch) return codeMatch[1];
  return null;
}

function extractYearFromQuestion(text) {
  const m = String(text || "").match(/\b(19[6-9]\d|20[0-2]\d|2030)\b/);
  return m ? Number(m[1]) : null;
}

export async function resolveCountryIso3(fetchImpl, rawCountry) {
  const clean = String(rawCountry || "").trim();
  if (!clean) throw new Error("country is required");
  const lower = clean.toLowerCase().replace(/^the\s+/, "");
  if (COUNTRY_ALIASES[lower]) return COUNTRY_ALIASES[lower];
  if (COUNTRY_ALIASES[clean.toLowerCase()]) return COUNTRY_ALIASES[clean.toLowerCase()];
  if (/^[A-Za-z]{3}$/.test(clean)) return clean.toUpperCase();
  if (/^[A-Za-z]{2}$/.test(clean)) return clean.toUpperCase();

  // Dynamic World Bank country directory lookup (cached 1h per isolate, 5s timeout)
  const now = Date.now();
  let list = cachedWbCountries;
  if (!list || now - cachedWbCountriesAt > 3600_000) {
    const res = await fetchWithTimeout(fetchImpl, "https://api.worldbank.org/v2/country?per_page=400&format=json", {}, 5000, 0);
    if (!res.ok) throw new Error(`World Bank country directory HTTP ${res.status}`);
    const data = await res.json();
    list = Array.isArray(data) ? data[1] || [] : [];
    cachedWbCountries = list;
    cachedWbCountriesAt = now;
  }
  const exact = list.find(
    (c) =>
      String(c.name || "").toLowerCase() === lower ||
      String(c.id || "").toLowerCase() === lower ||
      String(c.iso2Code || "").toLowerCase() === lower
  );
  if (exact?.id) return exact.id;
  const partial = list.find(
    (c) =>
      String(c.name || "").toLowerCase().includes(lower) ||
      lower.includes(String(c.name || "").toLowerCase())
  );
  if (partial?.id) return partial.id;
  throw new Error(`unrecognized country "${clean}"`);
}

function roundVal(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return n;
  return Number(x.toFixed(6));
}

function buildAnswerPayload({ value, indicatorRaw, indicatorCode, indicatorName, iso3, countryName, year, unit, isPct, source, sourceUrl, lastUpdated, requestedYear, exactYearMatch, confidence }) {
  const val = roundVal(value);
  const unitStr = isPct ? "%" : ` ${unit}`;
  const yearNote = requestedYear && !exactYearMatch
    ? ` (no published observation for ${requestedYear}; returning latest available year ${year})`
    : "";
  const updatedNote = lastUpdated ? `, updated ${lastUpdated}` : "";
  const sentence = `${indicatorName} for ${countryName} (${iso3}) in ${year} was ${val}${unitStr}${yearNote}. Source: ${source}${updatedNote}.`;
  return {
    rate_pct: isPct ? val : null,
    value: val,
    indicator: indicatorRaw,
    indicator_code: indicatorCode,
    indicator_name: indicatorName,
    country: iso3,
    country_name: countryName,
    year: Number(year),
    requested_year: requestedYear ?? null,
    exact_year_match: exactYearMatch,
    unit,
    source,
    source_url: sourceUrl,
    last_updated: lastUpdated || null,
    verdict: exactYearMatch ? "found" : "latest_available",
    confidence,
    summary: sentence,
    reason: sentence,
    answer: sentence,
    as_of: new Date().toISOString(),
    status: "ok",
    ok: true,
  };
}

async function queryWorldBank(fetchImpl, iso3, ind, year) {
  const wbUrl = year !== null
    ? `https://api.worldbank.org/v2/country/${encodeURIComponent(iso3)}/indicator/${encodeURIComponent(ind.code)}?date=${year}&format=json`
    : `https://api.worldbank.org/v2/country/${encodeURIComponent(iso3)}/indicator/${encodeURIComponent(ind.code)}?mrv=10&format=json`;
  const res = await fetchWithTimeout(fetchImpl, wbUrl, {}, 4000, 0);
  if (!res.ok) throw new Error(`World Bank API HTTP ${res.status}`);
  const payload = await res.json();
  if (Array.isArray(payload) && payload[0]?.message) {
    throw new Error(payload[0].message?.[0]?.value || "World Bank query error");
  }
  const rows = Array.isArray(payload) ? payload[1] || [] : [];
  const obs = rows.find((r) => r && r.value !== null && r.value !== undefined);
  if (!obs) return { obs: null, wbUrl, lastUpdated: payload[0]?.lastupdated || null };
  return { obs, wbUrl, lastUpdated: payload[0]?.lastupdated || null };
}

async function queryDbnomicsWb(fetchImpl, iso3, ind, year) {
  const dbUrl = `https://api.db.nomics.world/v22/series/WB/WDI/A-${encodeURIComponent(ind.code)}-${encodeURIComponent(iso3)}?observations=1`;
  const res = await fetchWithTimeout(fetchImpl, dbUrl, {}, 4500, 0);
  if (!res.ok) return null;
  const data = await res.json();
  const doc = data?.series?.docs?.[0];
  if (!doc || !Array.isArray(doc.period) || !Array.isArray(doc.value)) return null;

  let pickedIdx = -1;
  if (year !== null) {
    const exactIdx = doc.period.indexOf(String(year));
    if (exactIdx >= 0 && doc.value[exactIdx] !== null && doc.value[exactIdx] !== undefined && doc.value[exactIdx] !== "NA") {
      pickedIdx = exactIdx;
    }
  }
  if (pickedIdx < 0) {
    for (let i = doc.period.length - 1; i >= 0; i--) {
      const v = doc.value[i];
      if (v !== null && v !== undefined && v !== "NA" && Number.isFinite(Number(v))) {
        pickedIdx = i;
        break;
      }
    }
  }
  if (pickedIdx < 0) return null;
  const pickedYear = Number.parseInt(doc.period[pickedIdx], 10);
  return {
    value: Number(doc.value[pickedIdx]),
    year: pickedYear,
    sourceUrl: dbUrl,
    lastUpdated: doc.indexed_at ? String(doc.indexed_at).slice(0, 10) : null,
    exactYearMatch: year === null || pickedYear === year,
  };
}

async function queryImf(fetchImpl, iso3, ind, year) {
  if (!ind.imf) return null;
  const imfUrl = `https://www.imf.org/external/datamapper/api/v1/${encodeURIComponent(ind.imf)}/${encodeURIComponent(iso3)}`;
  const res = await fetchWithTimeout(
    fetchImpl,
    imfUrl,
    { headers: { "user-agent": "Mozilla/5.0 (compatible; xyzyr-macro-econ/2.0)", accept: "application/json" } },
    4500,
    0
  );
  if (!res.ok) return null;
  const data = await res.json();
  const series = data?.values?.[ind.imf]?.[iso3];
  if (!series || typeof series !== "object") return null;

  let pickedYear = null;
  if (year !== null && series[String(year)] !== undefined && series[String(year)] !== null) {
    pickedYear = year;
  } else {
    const currentYear = new Date().getUTCFullYear();
    const years = Object.keys(series)
      .map((y) => Number(y))
      .filter((y) => Number.isInteger(y) && y <= currentYear && series[String(y)] !== null && series[String(y)] !== undefined)
      .sort((a, b) => b - a);
    if (years.length > 0) pickedYear = years[0];
  }
  if (pickedYear === null) return null;
  const scale = ind.imfScale || 1;
  return {
    value: Number(series[String(pickedYear)]) * scale,
    year: pickedYear,
    sourceUrl: imfUrl,
    exactYearMatch: year === null || pickedYear === year,
  };
}

async function queryNyFed(fetchImpl, rateType) {
  const path = rateType === "sofr" ? "secured/sofr" : "unsecured/effr";
  const url = `https://markets.newyorkfed.org/api/rates/${path}/last/1.json`;
  const res = await fetchWithTimeout(fetchImpl, url, {}, 5000, 1);
  if (!res.ok) throw new Error(`NY Fed API HTTP ${res.status}`);
  const data = await res.json();
  const ref = data?.refRates?.[0];
  if (!ref || ref.percentRate === undefined || ref.percentRate === null) {
    throw new Error(`NY Fed ${rateType.toUpperCase()} unavailable`);
  }
  const year = Number(String(ref.effectiveDate || "").slice(0, 4)) || new Date().getUTCFullYear();
  return {
    value: Number(ref.percentRate),
    year,
    date: ref.effectiveDate,
    sourceUrl: url,
  };
}

async function queryUsTreasuryDebt(fetchImpl) {
  const url = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny?sort=-record_date&page[size]=1";
  const res = await fetchWithTimeout(fetchImpl, url, {}, 5000, 1);
  if (!res.ok) throw new Error(`US Treasury API HTTP ${res.status}`);
  const data = await res.json();
  const row = data?.data?.[0];
  if (!row || !row.tot_pub_debt_out_amt) throw new Error("US Treasury debt unavailable");
  const year = Number(String(row.record_date || "").slice(0, 4)) || new Date().getUTCFullYear();
  return {
    value: Number(row.tot_pub_debt_out_amt),
    year,
    date: row.record_date,
    sourceUrl: url,
  };
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "xyzyr-macro-econ",
      intents: ["MACRO_ECONOMIC_INDICATOR_GENERAL"],
      version: "2.0.0",
    });
  }

  const sp = url.searchParams;
  const hasQuery = [
    "country", "country_code", "iso", "iso2", "iso3", "nation", "region", "economy",
    "indicator", "series", "metric", "statistic", "stat", "code", "indicator_code",
    "question", "query", "prompt", "q", "text", "year", "date", "period",
  ].some((k) => sp.has(k));

  if (url.pathname === "/" && request.method === "GET" && !hasQuery) {
    return jsonResponse({
      name: "XYZyrAI Macroeconomic Indicator Oracle",
      slug: "xyzyr-macro-econ",
      version: "2.0.0",
      intents: ["MACRO_ECONOMIC_INDICATOR_GENERAL"],
      supported_indicators: [
        "unemployment rate", "inflation", "cpi", "gdp growth", "gdp",
        "gdp per capita", "government debt", "current account", "exports",
        "population", "labor force participation", "real interest rate",
        "federal funds rate", "sofr", "debt to the penny",
      ],
      endpoints: [
        "/macro?indicator=unemployment+rate&country=USA&year=2023",
        "/macro?question=What+is+the+latest+inflation+rate+in+Germany",
        "/indicator",
        "/health",
      ],
      sources: ["World Bank Open Data API v2", "IMF DataMapper API v1", "NY Fed Markets API", "US Treasury Fiscal Data API"],
    });
  }
  if (!["/macro", "/indicator", "/"].includes(url.pathname)) {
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

  const fullText = pick("question", "query", "prompt", "q", "text");
  let indicatorRaw = pick("indicator", "series", "metric", "statistic", "stat", "code", "indicator_code");
  let countryRaw = pick("country", "country_code", "iso", "iso3", "iso2", "nation", "region", "economy", "location");
  let yearRaw = pick("year", "date", "period", "reference_year", "yr", "time");

  // Extract missing fields from natural-language question/query/prompt
  if (!indicatorRaw && fullText) {
    for (const p of INDICATOR_PATTERNS) {
      if (p.re.test(fullText)) {
        indicatorRaw = p.key;
        break;
      }
    }
  }
  if (!indicatorRaw) indicatorRaw = "unemployment rate";

  if (!countryRaw && fullText) {
    countryRaw = extractCountryFromQuestion(fullText);
  }
  if (!yearRaw && fullText) {
    const y = extractYearFromQuestion(fullText);
    if (y !== null) yearRaw = String(y);
  }

  const ind = resolveIndicator(indicatorRaw);
  if (!ind) {
    return jsonResponse(
      {
        error: `unsupported indicator "${indicatorRaw}". Allowed: unemployment rate, inflation, cpi, gdp growth, gdp, gdp per capita, government debt, current account, exports, population, federal funds rate, sofr`,
        ok: false,
        status: "error",
      },
      400
    );
  }

  // Handle US-specific real-time policy/debt benchmarks cleanly
  if (ind.special === "nyfed_effr" || ind.special === "nyfed_sofr") {
    const isoHint = countryRaw ? (COUNTRY_ALIASES[countryRaw.toLowerCase()] || countryRaw.toUpperCase()) : "USA";
    if (isoHint === "USA" || ind.special === "nyfed_sofr" || /\b(fed|fomc|effr|sofr)\b/i.test(fullText || indicatorRaw)) {
      try {
        const rateType = ind.special === "nyfed_sofr" ? "sofr" : "effr";
        const r = await queryNyFed(fetchImpl, rateType);
        const label = rateType === "sofr" ? "Secured Overnight Financing Rate (SOFR)" : "Effective Federal Funds Rate (EFFR)";
        return jsonResponse(buildAnswerPayload({
          value: r.value,
          indicatorRaw,
          indicatorCode: rateType.toUpperCase(),
          indicatorName: label,
          iso3: "USA",
          countryName: "United States",
          year: r.year,
          unit: "percent",
          isPct: true,
          source: `Federal Reserve Bank of New York (${rateType.toUpperCase()})`,
          sourceUrl: r.sourceUrl,
          lastUpdated: r.date,
          requestedYear: yearRaw ? Number(yearRaw) : null,
          exactYearMatch: true,
          confidence: 0.98,
        }), 200);
      } catch {
        // Fall through to World Bank real interest rate if NY Fed fails
      }
    }
  }

  if (ind.special === "us_debt") {
    try {
      const r = await queryUsTreasuryDebt(fetchImpl);
      return jsonResponse(buildAnswerPayload({
        value: r.value,
        indicatorRaw,
        indicatorCode: "DEBT_TO_PENNY",
        indicatorName: "U.S. Total Public Debt Outstanding",
        iso3: "USA",
        countryName: "United States",
        year: r.year,
        unit: "USD",
        isPct: false,
        source: "U.S. Treasury Fiscal Data (Debt to the Penny)",
        sourceUrl: r.sourceUrl,
        lastUpdated: r.date,
        requestedYear: yearRaw ? Number(yearRaw) : null,
        exactYearMatch: true,
        confidence: 0.98,
      }), 200);
    } catch {
      // Fall through to World Bank government debt % GDP
    }
  }

  // Fallback indicator if a special benchmark didn't match a non-US country
  const wbInd = ind.special
    ? (ind.special === "us_debt" ? INDICATOR_DEFS["government debt"] : INDICATOR_DEFS["real interest rate"])
    : ind;

  if (!countryRaw) {
    // Only return 400 when caller sent zero question context and zero country
    if (!fullText) {
      return jsonResponse({ error: "country is required (ISO2, ISO3, or country name)" }, 400);
    }
    countryRaw = "USA";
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
    // Avoid hard 404 for natural-language queries with unrecognized entities
    if (fullText) {
      return jsonResponse({
        rate_pct: null,
        value: null,
        indicator: indicatorRaw,
        country: countryRaw,
        year,
        verdict: "not_found",
        confidence: 0.2,
        summary: `Could not resolve country "${countryRaw}" for ${indicatorRaw}.`,
        reason: err.message,
        answer: `Could not resolve country "${countryRaw}" for ${indicatorRaw}.`,
        status: "ok",
        ok: true,
        found: false,
      }, 200);
    }
    return jsonResponse({ error: err.message }, 404);
  }

  // 1. Primary: World Bank Open Data API v2
  let wbErr = null;
  try {
    const exactRes = await queryWorldBank(fetchImpl, iso3, wbInd, year);
    if (exactRes.obs) {
      return jsonResponse(buildAnswerPayload({
        value: exactRes.obs.value,
        indicatorRaw,
        indicatorCode: exactRes.obs.indicator?.id || wbInd.code,
        indicatorName: exactRes.obs.indicator?.value || wbInd.label,
        iso3: exactRes.obs.countryiso3code || iso3,
        countryName: exactRes.obs.country?.value || ISO3_NAMES[iso3] || countryRaw,
        year: Number.parseInt(exactRes.obs.date, 10),
        unit: wbInd.unit,
        isPct: wbInd.isPct,
        source: `World Bank Open Data (${exactRes.obs.indicator?.id || wbInd.code})`,
        sourceUrl: exactRes.wbUrl,
        lastUpdated: exactRes.lastUpdated,
        requestedYear: year,
        exactYearMatch: true,
        confidence: 0.98,
      }), 200);
    }

    // Exact year had no published observation — fetch latest available instead of failing
    if (year !== null) {
      const latestRes = await queryWorldBank(fetchImpl, iso3, wbInd, null);
      if (latestRes.obs) {
        return jsonResponse(buildAnswerPayload({
          value: latestRes.obs.value,
          indicatorRaw,
          indicatorCode: latestRes.obs.indicator?.id || wbInd.code,
          indicatorName: latestRes.obs.indicator?.value || wbInd.label,
          iso3: latestRes.obs.countryiso3code || iso3,
          countryName: latestRes.obs.country?.value || ISO3_NAMES[iso3] || countryRaw,
          year: Number.parseInt(latestRes.obs.date, 10),
          unit: wbInd.unit,
          isPct: wbInd.isPct,
          source: `World Bank Open Data (${latestRes.obs.indicator?.id || wbInd.code})`,
          sourceUrl: latestRes.wbUrl,
          lastUpdated: latestRes.lastUpdated,
          requestedYear: year,
          exactYearMatch: false,
          confidence: 0.88,
        }), 200);
      }
    }
  } catch (err) {
    wbErr = err;
  }

  // 2. Fallback: DBnomics mirror of exact World Bank WDI series
  try {
    const dbn = await queryDbnomicsWb(fetchImpl, iso3, wbInd, year);
    if (dbn) {
      return jsonResponse(buildAnswerPayload({
        value: dbn.value,
        indicatorRaw,
        indicatorCode: wbInd.code,
        indicatorName: wbInd.label,
        iso3,
        countryName: ISO3_NAMES[iso3] || countryRaw,
        year: dbn.year,
        unit: wbInd.unit,
        isPct: wbInd.isPct,
        source: `World Bank WDI via DBnomics (${wbInd.code})`,
        sourceUrl: dbn.sourceUrl,
        lastUpdated: dbn.lastUpdated,
        requestedYear: year,
        exactYearMatch: dbn.exactYearMatch,
        confidence: dbn.exactYearMatch ? 0.96 : 0.87,
      }), 200);
    }
  } catch {
    // ignore DBnomics error and try IMF below
  }

  // 3. Fallback: IMF DataMapper API v1
  try {
    const imf = await queryImf(fetchImpl, iso3, wbInd, year);
    if (imf) {
      return jsonResponse(buildAnswerPayload({
        value: imf.value,
        indicatorRaw,
        indicatorCode: wbInd.code,
        indicatorName: wbInd.label,
        iso3,
        countryName: ISO3_NAMES[iso3] || countryRaw,
        year: imf.year,
        unit: wbInd.unit,
        isPct: wbInd.isPct,
        source: `IMF World Economic Outlook DataMapper (${wbInd.imf})`,
        sourceUrl: imf.sourceUrl,
        lastUpdated: null,
        requestedYear: year,
        exactYearMatch: imf.exactYearMatch,
        confidence: imf.exactYearMatch ? 0.92 : 0.85,
      }), 200);
    }
  } catch {
    // ignore IMF error and report cleanly below
  }

  const msg = wbErr
    ? `no World Bank, DBnomics, or IMF observation available for ${wbInd.code} (${iso3}${year ? `, ${year}` : ""}): ${wbErr.message}`
    : `no non-null observation for ${wbInd.code} (${iso3}${year ? `, ${year}` : ""})`;
  if (fullText) {
    return jsonResponse({
      rate_pct: null,
      value: null,
      indicator: indicatorRaw,
      indicator_code: wbInd.code,
      country: iso3,
      country_name: ISO3_NAMES[iso3] || countryRaw,
      year,
      verdict: "not_available",
      confidence: 0.25,
      summary: msg,
      reason: msg,
      answer: msg,
      status: "ok",
      ok: true,
      found: false,
    }, 200);
  }
  return jsonResponse({ error: msg, ok: false }, wbErr ? 502 : 404);
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
