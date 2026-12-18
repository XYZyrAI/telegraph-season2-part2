/**
 * xyzyr-eth-validator — Ethereum Beacon Validator Telemetry Miner (VALIDATOR_PERFORMANCE_VERIFY_GENERAL)
 * Queries Ethereum Beacon Chain Standard REST API (ethereum-beacon-api.publicnode.com with ChainSafe
 * Lodestar fallback) returning exact validator effective_balance in gwei, balance, status, and slashing flag.
 */

const BEACON_UPSTREAMS = [
  { name: "publicnode", base: "https://ethereum-beacon-api.publicnode.com" },
  { name: "chainsafe-lodestar", base: "https://lodestar-mainnet.chainsafe.io" },
];

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=30",
    },
  });
}

export function normalizeValidatorId(raw) {
  const s = String(raw ?? "").trim();
  if (/^\d+$/.test(s)) {
    const idx = Number(s);
    if (!Number.isSafeInteger(idx) || idx < 0 || idx > 1_000_000_000) {
      throw new Error("validator_index out of range [0, 1000000000]");
    }
    return String(idx);
  }
  if (/^0x[0-9a-fA-F]{96}$/.test(s)) {
    return s.toLowerCase();
  }
  throw new Error("validator_index must be a non-negative integer or 0x-prefixed 48-byte BLS pubkey");
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return jsonResponse({
      ok: true,
      service: "xyzyr-eth-validator",
      intents: ["VALIDATOR_PERFORMANCE_VERIFY_GENERAL"],
      version: "1.0.0",
    });
  }
  if (url.pathname === "/" && request.method === "GET" && !url.searchParams.has("validator_index")) {
    return jsonResponse({
      name: "XYZyrAI Ethereum Validator Performance Oracle",
      slug: "xyzyr-eth-validator",
      intents: ["VALIDATOR_PERFORMANCE_VERIFY_GENERAL"],
      endpoints: ["/validator?validator_index=412903", "/health"],
      sources: BEACON_UPSTREAMS.map((u) => u.base),
    });
  }
  if (url.pathname !== "/validator" && url.pathname !== "/") {
    return jsonResponse({ error: "not found" }, 404);
  }

  let rawId = url.searchParams.get("validator_index");
  if (request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    rawId = body?.validator_index ?? rawId;
  }

  let id;
  try {
    id = normalizeValidatorId(rawId);
  } catch (err) {
    return jsonResponse({ error: err.message }, 400);
  }

  const errors = [];
  for (const upstream of BEACON_UPSTREAMS) {
    const apiUrl = `${upstream.base}/eth/v1/beacon/states/head/validators/${encodeURIComponent(id)}`;
    try {
      const res = await fetchImpl(apiUrl, {
        headers: { accept: "application/json", "user-agent": "xyzyr-eth-validator/1.0" },
      });
      if (res.status === 404) {
        return jsonResponse({ error: `validator ${id} not found on Ethereum beacon chain` }, 404);
      }
      if (!res.ok) {
        errors.push(`${upstream.name}: HTTP ${res.status}`);
        continue;
      }
      const payload = await res.json();
      const d = payload?.data;
      const v = d?.validator;
      if (!d || !v) {
        errors.push(`${upstream.name}: malformed beacon payload`);
        continue;
      }
      const effGwei = Number(v.effective_balance);
      const balGwei = Number(d.balance);
      return jsonResponse({
        validator_index: Number.parseInt(d.index, 10),
        pubkey: v.pubkey,
        status: d.status,
        slashed: Boolean(v.slashed),
        effective_balance: effGwei,
        effective_balance_eth: Number((effGwei / 1e9).toFixed(6)),
        balance_gwei: balGwei,
        balance_eth: Number((balGwei / 1e9).toFixed(6)),
        activation_epoch: v.activation_epoch,
        exit_epoch: v.exit_epoch,
        finalized: Boolean(payload.finalized),
        unit: "gwei",
        source: `Ethereum Beacon REST API (${upstream.name})`,
        api_status: "ok",
      });
    } catch (err) {
      errors.push(`${upstream.name}: ${err.message}`);
    }
  }

  return jsonResponse({ error: `all beacon upstreams failed: ${errors.join("; ")}` }, 502);
}

export default {
  fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
