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
- [x] **1.4 Fork & Publish Clean Public Repo:** Published clean public repo **https://github.com/XYZyrAI/telegraph-season2-part2** (`.gitignore` excludes `.env`, `private_eval_material/`, `.cache/`, `adapters/packages/*.safetensors`, `node_modules/`). Fork `telegraphprotocol/bounties` when ready to open PRs from `[YOU]` final verification.

---

## Phase 2 — Track 01: `6` Cloudflare Worker Miners (Deployed Live + Verified)

- [x] **Deployed all 6 stateless Workers** on `justsayit10000.workers.dev` and updated `miners/*/miner.yaml` + pushed raw manifests to `https://raw.githubusercontent.com/XYZyrAI/telegraph-season2-part2/main/miners/<dir>/miner.yaml`:
  - `xyzyr-btc-hashprice`: `https://xyzyr-btc-hashprice.justsayit10000.workers.dev/hashprice` (`yamlHash`: `0xb8895181fc9868d872af7849599b624382b3ece13983865f58268023b0817c95`)
  - `xyzyr-grid-power`: `https://xyzyr-grid-power.justsayit10000.workers.dev/grid-price` (`yamlHash`: `0x80ebaa6e0de90308fc5d8bd16bc3ff03416af23a268076ab16a883408faabf67`)
  - `xyzyr-route-eta`: `https://xyzyr-route-eta.justsayit10000.workers.dev/eta` (`yamlHash`: `0xc17a3b9b330695a1fc34d4fa5d4d535cc2e77ef71e42a771ee172e23d45fe10e`)
  - `xyzyr-macro-econ`: `https://xyzyr-macro-econ.justsayit10000.workers.dev/macro` (`yamlHash`: `0x6816b3ce97a5bb7bdac7ed0bd45a7c8adc59b8732ad1d5abd4cf0db5468420ad`)
  - `xyzyr-eth-validator`: `https://xyzyr-eth-validator.justsayit10000.workers.dev/validator` (`yamlHash`: `0x49d7c5caa28bbde14c9ec715d1bc39c6e4a11c91c27f193ec53f852a7229903f`)
  - `xyzyr-usgs-sensor`: `https://xyzyr-usgs-sensor.justsayit10000.workers.dev/sensor` (`yamlHash`: `0x6fcda0eccb6a0835875d31c91b70172edb0fc1eaefc661300a8b917c8863b618`)

- [ ] **`[YOU]` On-Chain Sepolia Registration (`miners` + `adapters`):** Ensure `0x7dA66ca0D44B08f11C03dA324915A3a4316c949b` has Sepolia ETH, keep `PRIVATE_KEY` only in shell env (never commit), and run:

```powershell
Set-Location "c:\Users\PC\.gemini\antigravity\scratch\BuildingCryptoBounties\work\telegraph-season2-part2"
node scripts/register_all_sepolia.mjs --dry-run
$env:PRIVATE_KEY = "0xYOUR_PRIVATE_KEY"
node scripts/register_all_sepolia.mjs --only all
Remove-Item Env:PRIVATE_KEY
```

Then confirm all 6 miners appear healthy via `https://devnode.telegraphprotocol.com/api/miners`.

---

## Phase 3 — Track 02: Hosted Evaluator Adapters (Live on Railway + Cloudflare)

- [x] **Static `.safetensors` Packages Hosted (`xyzyr-adapter-pkgs.justsayit10000.workers.dev`, direct HTTP 200, Keccak-256 verified):**
  - `CODE_PATCH_VERIFY.safetensors`: `https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/CODE_PATCH_VERIFY.safetensors` (`3,162,928` B, `wasmHash`: `0x1c6e437b4f67d191f9faa6a6b720d918b29a1c4bca37f8088dd5009fec4fda0e`)
  - `MACRO_ECONOMIC_INDICATOR.safetensors`: `https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/MACRO_ECONOMIC_INDICATOR.safetensors` (`3,162,936` B, `wasmHash`: `0x63f8821228e1ad31c235fa7247d2ce34211f4951fa3cf5c8286a48ec952725fa`)
  - `CONTRACT_OBLIGATION_AUDIT.safetensors`: `https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/CONTRACT_OBLIGATION_AUDIT.safetensors` (`3,162,936` B, `wasmHash`: `0x831fa2dd86457189a736a38d4588023646373413b55b8641bbcf53852b5c6b07`)
- [x] **Live Railway `adapterexec` Endpoints Verified (`POST /runnable`, bit-exact x2):**
  - `CODE_PATCH_VERIFY` (Primary, `#198` `model-economy`): **`https://adapter-cpv-production.up.railway.app/runnable`** (`chosen_f32: 3.750486`, `rejected_f32: -6.566244`, `+10.31673` margin; `120/120` = `100%` vs Foundation `89/120`)
  - `MACRO_ECONOMIC_INDICATOR` (Backup, `#201`/`#200`): **`https://adapter-macro-production.up.railway.app/runnable`** (`chosen_f32: 5.476408`, `rejected_f32: -5.933205`, `+11.409613` margin; `90/90` = `100%` vs Foundation `76/90`)
- [ ] **`[YOU]` Register Adapters on Sepolia:** Covered automatically by `node scripts/register_all_sepolia.mjs --only all` (or `--only adapters`) above!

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

## Phase 6 — GitHub Claims, Progress Updates, PRs & Final Anjoman Submission (`telegraphprotocol/bounties`)

Remember Telegraph's `CONTRIBUTING.md` rules: non-exclusive `/claim` on the mission issue, `/progress` within `<72h`, NEVER commit raw `eval_material` rows to the public PR, and submit all links on **`https://anjoman.ai/dashboard/submit`** before **`2027-01-01T23:59Z`**.

- [x] **Claimed & Logged Progress (`@XYZyrAI`) on `telegraphprotocol/bounties`:** Issues **`#198`**, **`#200`**, **`#199`**, **`#201`**, and **`#266`** (verified `github-actions` claim + progress recordings).
- [ ] **`[YOU]` Open Final PRs & Post `/submit`:** Once Phases 2–5 (`register_all_sepolia.mjs`, `upload_evalpool.mjs`, MCP run log, 2–5 min video) are finished:
  1. Fork `telegraphprotocol/bounties` to `XYZyrAI/bounties` (if opening PRs into upstream) and submit clean PRs using `.github/PULL_REQUEST_TEMPLATE.md` (`## What changed?`, `## Why?`, `## Proof`, `## Checklist`) — **never** commit `private_eval_material/` rows.
  2. Post `/submit https://github.com/telegraphprotocol/bounties/pull/<PR_NUMBER>` on each completed issue.
  3. Submit final project entry (GitHub repo/PR URLs, live Cloudflare/Railway URLs, Sepolia registration TXs, MCP run log, 2–5 min video URL) at **`https://anjoman.ai/dashboard/submit`** before **`2027-01-01T23:59Z`**.
