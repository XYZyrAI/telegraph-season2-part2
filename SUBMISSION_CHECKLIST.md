# `[YOU]` Submission & Deployment Checklist — Telegraph / Anjoman Season II Part 2

**Deadline:** **`2027-01-01T23:59Z`** (submit via `https://anjoman.ai/dashboard/submit`)  
**Award Cap Strategy:** Entrants may win **1 award per track** across Tracks 01, 02, and 03 (**$250 + $250 + $200 = $700 USDC** prize potential + ongoing 40%/40% fee splits).  
**Account / Payout Defaults (`XYZyrAI`):**
- GitHub: `https://github.com/XYZyrAI`
- Email: `zyrathegreat@proton.me`
- Payout / Sepolia Address: `0x7dA66ca0D44B08f11C03dA324915A3a4316c949b` (**keep the private key in runtime env ONLY; never commit it**)
- Contracts (`chain_id = 11155111` Sepolia):
  - Diamond: `0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b`
  - Test USDC: `0xcc194e1a843B658526D0D5C431f670028582Ae17`
  - Devnode: `https://devnode.telegraphprotocol.com`
  - Hackathon Backend: `https://backend.telegraphprotocol.com`

---

## Phase 1 — `[YOU]` Prerequisites (~15–20 min)

- [ ] **1.1 Anjoman Account & Wallet Link:** Sign in at https://anjoman.ai/dashboard/hackathon/season-2/part-2 with GitHub `XYZyrAI` and connect/verify `0x7dA66ca0D44B08f11C03dA324915A3a4316c949b`. Complete any KYC / payout eligibility check required on Anjoman.
- [ ] **1.2 Generate Anjoman API Key (`anjoman_...`) for MCP:** Create a key on https://anjoman.ai/dashboard and confirm access with `@telegraphprotocol/telegraph-protocol-mcp` (`v2.4.2`).
- [ ] **1.3 Sepolia ETH & Test USDC Faucets:** Ensure `0x7dA66ca0D44B08f11C03dA324915A3a4316c949b` holds Sepolia ETH (~`0.05 ETH` via Google Cloud / Alchemy Sepolia faucet) and test USDC (`0xcc194e1a843B658526D0D5C431f670028582Ae17`) for registration/stake calls if required on `devnode`.
- [ ] **1.4 Fork & Publish Clean Public Repo:** Create public repo `https://github.com/XYZyrAI/telegraph-season2-part2` from this workspace (`.gitignore` already excludes `.env`, `private_eval_material/`, `.cache/`, `adapters/packages/*.safetensors`, `node_modules/`), and fork `telegraphprotocol/bounties` so you can open clean PRs after claiming issues.

---

## Phase 2 — Track 01: Deploy & Register `6` Cloudflare Worker Miners (~15 min)

Our 6 Worker slugs (`xyzyr-btc-hashprice`, `xyzyr-grid-power`, `xyzyr-route-eta`, `xyzyr-macro-econ`, `xyzyr-eth-validator`, `xyzyr-usgs-sensor`) were verified free (`HTTP 404`) on `devnode` as of Dec 18, 2026.

```bash
cd c:\Users\PC\.gemini\antigravity\scratch\BuildingCryptoBounties\work\telegraph-season2-part2

# Deploy all 6 stateless Workers (no secrets needed)
for d in btc-hashprice grid-power route-eta macro-econ eth-validator usgs-sensor; do
  (cd "miners/$d" && npx wrangler deploy)
done
```

> **Important:** After deploying, replace `YOUR_SUBDOMAIN` in each `miners/<name>/miner.yaml` (`base_url: https://xyzyr-<name>.YOUR_SUBDOMAIN.workers.dev`) with your real `.workers.dev` subdomain, re-run `npm run validate:yamls` to capture updated `yamlHash` values, and push to your public repo (`raw.githubusercontent.com/XYZyrAI/...`).

Register each miner on-chain on Sepolia Diamond (`0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b`) once `yaml_url` and `endpoint` are live (`PRIVATE_KEY` only in shell env):
1. Smoke-test `https://xyzyr-<name>.<YOUR_SUBDOMAIN>.workers.dev/health` for all 6 Workers.
2. Call Telegraph CLI / `cast send` / devnode registration for each miner slug + raw GitHub `miner.yaml` URL + `validate:yamls` SHA-256 (`yamlHash`).
3. Confirm all 6 appear healthy via `https://devnode.telegraphprotocol.com/api/miners`.

---

## Phase 3 — Track 02: Host & Register Winning Evaluator Adapter (`CODE_PATCH_VERIFY` Priority)

### Recommended Hosting & Submission Priority (Ranked)

- **Recommended First Pick — `CODE_PATCH_VERIFY`** (`model-economy` #198 / `science-engineering` #268, `NO_CHAMP`): Largest improvement over the Foundation baseline (**`120/120` = `100%` vs `89/120` = `74.17%`**, **`+31` pairs / `+25.83 pp`**) and `+10.32` live `adapterexec` margin.
- **Strong Backup — `MACRO_ECONOMIC_INDICATOR`** (`institutional-markets` #191 / `asset-management` #201 / `mining-power` #200, `NO_CHAMP`): Beats Foundation **`90/90` = `100%` vs `76/90` = `84.44%`** (**`+14` pairs**), beating the incumbent competitor who previously lost `28/30` vs `27/30` Foundation!
- **Catalog-Exact Fallback — `CONTRACT_OBLIGATION_AUDIT`** (`legal` #192 / `business-commerce` #266, `NO_CHAMP`): Passes unmodified `./adapterbuild lora --score` (`0xbfbea348` x2) AND live `adapterexec`.

### Where to Host `adapterexec` (`POST /runnable`) + `.safetensors` (`wasmUrl`)

Validators fetch `wasmUrl` (static `3.16 MB` file) AND call `wasmRunnableUrl` (`POST /runnable`) over TLS (loopback/private IPs are rejected):

| Hosting Option for `adapterexec` | Cost | `[YOU]` Setup Time | Cold Start / Memory Fit (`~2.2 GB` RAM) | Switching Cost |
| --- | --- | --- | --- | --- |
| **Option A (Recommended): Railway / Fly.io Docker (`Dockerfile.executor`) + Cloudflare R2 / HF for `.safetensors`** | ~$2–$5 free credit / mo | ~10 min | Always-on HTTPS, 4–8 GB RAM container handles `adapterexec` reliably (`~15s` boot) | Low (URLs only) |
| **Option B: Cloudflared Named Tunnel from local WSL2 (`adapterexec`)** | $0 | ~8 min | Zero cloud deploy, but local PC must stay online for promotion + re-eval rounds | Low |
| **Option C: Hugging Face Spaces Docker** | $0–$9/mo | ~15 min | Free tier 16 GB RAM, may sleep unless pinged (could fail live validator timeouts) | Low |

**Pros & Cons:**
- **Option A (Recommended — Railway/Fly Docker):** *Pros:* 24/7 uptime across validator epochs (remember `telegraph-season2` validators re-check live endpoints during judging!), clean TLS URL, `Dockerfile.executor` is already ready. *Cons:* Needs Railway/Fly card or free tier credit & R2/HF static URL for the `3.16 MB` `.safetensors`.
- **Option B (Local `cloudflared` tunnel):** *Pros:* Zero cost, uses already-built WSL2 binary. *Cons:* Dies if your workstation sleeps/reboots before judging finishes.
- **Option C (HF Spaces):** *Pros:* Free public URL. *Cons:* Free CPU Spaces suspend after idle, causing 502/timeout rejections during validator checks.
- **Tie-breaker:** Use **Option B** only if you are keeping your PC awake during promotion window and want `$0`; use **Option A** for hands-off reliability through **`2027-01-01T23:59Z`**.

```bash
# Host adapters/packages/CODE_PATCH_VERIFY.safetensors publicly (e.g. R2, GitHub Release, or HF dataset),
# build & push Dockerfile.executor (Railway or Docker host):
docker build -f adapters/Dockerfile.executor \
  --build-arg ADAPTER_FILE=packages/CODE_PATCH_VERIFY.safetensors \
  -t xyzyr-cpv-adapter .

# Verify public TLS endpoint before registering on Sepolia:
# Foundation: ec915083f2861de46875bfafee1a9c93070d81d71a91cb22689a4adb4705b726
# CODE_PATCH_VERIFY keccak256 (wasm_hash): 0x1c6e437b4f67d191f9faa6a6b720d918b29a1c4bca37f8088dd5009fec4fda0e
# MACRO_ECONOMIC_INDICATOR keccak256:       0x63f8821228e1ad31c235fa7247d2ce34211f4951fa3cf5c8286a48ec952725fa
# CONTRACT_OBLIGATION_AUDIT keccak256:      0x831fa2dd86457189a736a38d4588023646373413b55b8641bbcf53852b5c6b07
```

---

## Phase 4 — Track 03: Upload Signed Evaluation Pool Batches (`[YOU]` Key Only)

All 6 `55`-row batches (`330` preference pairs) + `1` unblocking `truth_source` JSONL are already built and verified in `private_eval_material/`.

```bash
# Set PRIVATE_KEY ONLY in your active terminal session (never save to files!)
$env:PRIVATE_KEY="0x..."

# 1. Unblock MALWARE_DETECTION_HASH (currently 2/3 submitters)
node eval_material/scripts/upload_evalpool.mjs `
  --intent MALWARE_DETECTION_HASH `
  --file private_eval_material/MALWARE_DETECTION_HASH_truth.jsonl `
  --submit-hackathon --account 0x7dA66ca0D44B08f11C03dA324915A3a4316c949b --name XYZyrAI --email zyrathegreat@proton.me --missions science-engineering,model-economy

# 2. Upload all 6 preference_pair batches (55 rows each = 330 pairs)
foreach ($pair in @(
  @("MINING_HASHPRICE_VERIFY_GENERAL", "mining-power"),
  @("MACRO_ECONOMIC_INDICATOR_GENERAL", "institutional-markets,asset-management,mining-power"),
  @("CODE_PATCH_VERIFY_GENERAL", "model-economy,science-engineering"),
  @("CARRIER_SERVICEABILITY_GENERAL", "business-commerce"),
  @("TRAVEL_DISRUPTION_GENERAL", "consumer-automation"),
  @("DELIVERY_WINDOW_VERIFY_GENERAL", "consumer-automation,business-commerce")
)) {
  node eval_material/scripts/upload_evalpool.mjs `
    --intent $pair[0] `
    --file "private_eval_material/$($pair[0]).jsonl" `
    --submit-hackathon --account 0x7dA66ca0D44B08f11C03dA324915A3a4316c949b --name XYZyrAI --email zyrathegreat@proton.me --missions $pair[1]
}
```

---

## Phase 5 — Required Telegraph MCP Run Log + Demo Video

Live Anjoman rules require calling Telegraph via MCP and logging reproducible responses:

```json
// Example Claude/Cursor/Antigravity MCP config entry:
{
  "mcpServers": {
    "telegraph": {
      "command": "npx",
      "args": ["-y", "@telegraphprotocol/telegraph-protocol-mcp"],
      "env": {
        "ANJOMAN_API_KEY": "anjoman_..."
      }
    }
  }
}
```

- [ ] Run at least one live query through `@telegraphprotocol/telegraph-protocol-mcp` targeting your registered miners (e.g. `MINING_HASHPRICE_VERIFY_GENERAL`, `GRID_POWER_PRICE_GENERAL`, `ROUTE_ETA_GENERAL`) and save request/response transcript/receipt IDs.
- [ ] Record a clean **2–5 minute screen walkthrough** showing:
  1. `npm test` + `npm run test:live` + `npm run validate:yamls` passing locally.
  2. Live requests hitting your deployed `.workers.dev` miner endpoints.
  3. Live `./adapterexec` (`POST /runnable`) / devnode status showing promoted / active submissions (`CODE_PATCH_VERIFY`, `MACRO_ECONOMIC_INDICATOR`).
  4. Real MCP query routed through Anjoman/Telegraph using `@telegraphprotocol/telegraph-protocol-mcp`.
  Upload Unlisted/Public YouTube (or Loom/Stream) link per https://anjoman.ai/dashboard/submit.

---

## Phase 6 — GitHub Claims, PRs & Final Portal Submit (`telegraphprotocol/bounties`)

Remember Telegraph's `CONTRIBUTING.md` rules: non-exclusive `/claim` on the mission issue, `/progress` within `<72h`, NEVER commit raw `eval_material` rows to the public PR, and submit all links on **`https://anjoman.ai/dashboard/submit`** before **`2027-01-01T23:59Z`**.

### Recommended Claim Issues & Copy-Paste Templates

Priority issues (0 Season II Part 2 PRs as of Dec 18, 2026):
- **`#198`** (`Mission 10 — Model Economy`) — Track 02 `CODE_PATCH_VERIFY` Adapter + Track 03 Eval Pool
- **`#200`** (`Mission 12 — Mining & Power`) — Track 01 `xyzyr-btc-hashprice` + `xyzyr-grid-power` + Track 02 `MACRO_ECONOMIC_INDICATOR` + Track 03 Eval Pool
- **`#199`** (`Mission 11 — Autonomous Systems`) — Track 01 `xyzyr-route-eta` + `xyzyr-usgs-sensor`
- **`#191`** (`Mission 03 — Institutional Markets`) / **`#201`** (`Mission 13 — Asset Management`) — Track 01 `xyzyr-macro-econ` + Track 02 `MACRO_ECONOMIC_INDICATOR`
- **`#266`** (`Mission 16 — Business & Commerce`) — Track 02 `CONTRACT_OBLIGATION_AUDIT` + Track 03 `CARRIER_SERVICEABILITY_GENERAL` (unblocking 2/3 submitters) + `DELIVERY_WINDOW_VERIFY_GENERAL`

```markdown
<!-- Step 1: Post on each chosen issue (#198, #200, #199, #201, #266) -->
/claim
Tracks: Track 01 (Miners), Track 02 (Evaluator Adapter), Track 03 (Eval Pool Material)
Builder: XYZyrAI | Wallet: 0x7dA66ca0D44B08f11C03dA324915A3a4316c949b
Plan: Registering keyless real-data workers, unseen-benchmarked lora-v2 adapters, and signed shortcut-free evaluation material batches.

<!-- Step 2: Within 72h, post /progress with deployed URLs + registration TX hashes -->
/progress
- Miners deployed: <WORKER_URLS>
- Devnode miner/wasm registration TXs: <SEPOLIA_TX_HASHES>
- Evalpool batch hashes uploaded privately: <SHA256_FROM_UPLOAD_OUTPUT>

<!-- Step 3: Open PR to telegraphprotocol/bounties referencing issue & post /submit -->
/submit https://github.com/telegraphprotocol/bounties/pull/<PR_NUMBER>
```

- [ ] Submit final project entry (GitHub repo/PR URLs, live endpoints, registration IDs/TXs, MCP run log, 2–5 min video URL) at **https://anjoman.ai/dashboard/submit** before **`2027-01-01T23:59Z`**.
