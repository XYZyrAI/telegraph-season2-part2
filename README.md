# Telegraph Protocol / Anjoman Season II Part 2 — Multi-Track Builder Suite

**Builder:** `XYZyrAI` (`https://github.com/XYZyrAI`)  
**Hackathon:** [Anjoman / Telegraph Season II Part 2](https://anjoman.ai/dashboard/hackathon/season-2/part-2) (`$3,000 USDC` across 13 awards — Miners, Evaluator Adapters, Evaluation Pool Material — closes **`2027-01-01T23:59Z`**)  
**License:** [MIT](LICENSE)

This workspace delivers standalone, reproducible, tested assets across **all three open submission tracks** (eligible for 1 award per track, up to **$700 USDC** combined + ongoing 40%/40% protocol fee splits) without touching mainnet/testnet keys or pushing external PRs prior to `[YOU]` review.

---

## Repository Structure

```text
telegraph-season2-part2/
├── miners/                         # Track 01: 6 keyless Cloudflare Workers + strict V2 miner.yaml specs
│   ├── btc-hashprice/              # MINING_HASHPRICE_VERIFY_GENERAL (mempool.space + blockstream fallback)
│   ├── grid-power/                 # GRID_POWER_PRICE_GENERAL (CAISO OASIS ZIP + EU Energy-Charts + Frankfurter ECB)
│   ├── route-eta/                  # ROUTE_ETA_GENERAL (Photon + Nominatim co-locality geocoding + OSRM)
│   ├── macro-econ/                 # MACRO_ECONOMIC_INDICATOR_GENERAL (World Bank Open Data v2)
│   ├── eth-validator/              # VALIDATOR_PERFORMANCE_VERIFY_GENERAL (Ethereum Beacon REST APIs)
│   └── usgs-sensor/                # SENSOR_TELEMETRY_VERIFY_GENERAL (USGS OGC/NWIS + NOAA NWS/METAR + NDBC)
├── adapters/                       # Track 02: 3 lora-v2 MiniCheck-DeBERTa-v3-Large (512-tok) Evaluator Adapters
│   ├── data/                       # --check-data passing train splits & held-out unseen eval splits
│   ├── artifacts/                  # Verified result.json, adapterbuild manifest, and adapterexec proof logs
│   ├── packages/                   # Exported *.safetensors packages (~3.16 MB each; gitignored via .gitignore)
│   ├── scripts/                    # Dataset generator & Foundation-vs-Adapter benchmark script
│   └── Dockerfile.executor         # Production container serving `adapterexec` (`POST /runnable`)
├── eval_material/                  # Track 03: Evaluation Pool Material builder, EIP-191 uploader & CIRCL truth source
│   ├── truth_sources/              # MALWARE_DETECTION_HASH_circl.yaml (keyless CIRCL Hashlookup oracle)
│   ├── scripts/                    # Live API dataset builder + EIP-191 signer/uploader
│   └── MANIFEST.json               # Sanitized inventory (raw pairs stay gitignored in private_eval_material/)
├── private_eval_material/          # Gitignored local 330 preference_pair rows + 1 truth_source JSONL
├── scripts/                        # validate_yamls.mjs, register_all_sepolia.mjs, fetch_worldbank.mjs, keccak256.mjs
├── tests/                          # Unit, mocked-handler, and live upstream integration test suite
└── SUBMISSION_CHECKLIST.md         # Step-by-step `[YOU]` deployment, registration, MCP & Anjoman submission guide
```

---

## Track 01 — Miners (`6` Real-Data Cloudflare Workers)

All 6 workers implement stateless Cloudflare Worker handlers (`handleRequest(request, env, fetchImpl)`), pass offline mocked tests and live upstream integration tests (`13/13`), and validate cleanly against Telegraph's closed V2 YAML schema:

| Worker Slug | Intent (`*_GENERAL`) | Target Missions | Live Endpoint | Upstream Sources (Keyless) | `miner.yaml` SHA-256 |
| --- | --- | --- | --- | --- | --- |
| `xyzyr-btc-hashprice` | `MINING_HASHPRICE_VERIFY_GENERAL` | `#200` `mining-power` | [`GET /hashprice`](https://xyzyr-btc-hashprice.justsayit10000.workers.dev/hashprice?block_height=870000) | `mempool.space`, `blockstream.info` | `0xb8895181fc9868d872af7849599b624382b3ece13983865f58268023b0817c95` |
| `xyzyr-grid-power` | `GRID_POWER_PRICE_GENERAL` | `#200` `mining-power`, `#194` `resources-agriculture` | [`GET /grid-price`](https://xyzyr-grid-power.justsayit10000.workers.dev/grid-price?node_or_zone=NP15&interval_start=2026-12-17T06:00:00Z) | CAISO OASIS ZIP (`DecompressionStream`), Energy-Charts, Frankfurter ECB | `0x80ebaa6e0de90308fc5d8bd16bc3ff03416af23a268076ab16a883408faabf67` |
| `xyzyr-route-eta` | `ROUTE_ETA_GENERAL` | `#199` `autonomous-systems`, `#203` `consumer-automation` | [`GET /eta`](https://xyzyr-route-eta.justsayit10000.workers.dev/eta?origin=Chicago+Loop&destination=O%27Hare+Airport) | Komoot Photon + OSM Nominatim co-locality + OSRM | `0xc17a3b9b330695a1fc34d4fa5d4d535cc2e77ef71e42a771ee172e23d45fe10e` |
| `xyzyr-macro-econ` | `MACRO_ECONOMIC_INDICATOR_GENERAL` | `#191` `institutional-markets`, `#201` `asset-management` | [`GET /macro`](https://xyzyr-macro-econ.justsayit10000.workers.dev/macro?indicator=unemployment+rate&country=USA&year=2023) | World Bank Open Data API v2 | `0xb44aba02fa9c290e863c274a9edcd5b7e9541612be2d2352d8b262fc3af1515e` |
| `xyzyr-eth-validator` | `VALIDATOR_PERFORMANCE_VERIFY_GENERAL` | `#189` `exchange`, `#202` `web3-defi` | [`GET /validator`](https://xyzyr-eth-validator.justsayit10000.workers.dev/validator?validator_index=412903) | Ethereum Beacon REST (`ethereum-beacon-api.publicnode.com`, `lodestar-mainnet.chainsafe.io`) | `0x49d7c5caa28bbde14c9ec715d1bc39c6e4a11c91c27f193ec53f852a7229903f` |
| `xyzyr-usgs-sensor` | `SENSOR_TELEMETRY_VERIFY_GENERAL` | `#199` `autonomous-systems`, `#194` `resources-agriculture`, `#268` `science-engineering` | [`GET /sensor`](https://xyzyr-usgs-sensor.justsayit10000.workers.dev/sensor?sensor=USGS+01646500&metric=streamflow) | USGS Water Data OGC API + NWIS, NOAA NWS/METAR, NOAA NDBC buoys | `0x6fcda0eccb6a0835875d31c91b70172edb0fc1eaefc661300a8b917c8863b618` |

---

## Track 02 — Evaluator Adapters (`3` `lora-v2` Packages)

Trained in WSL2 Ubuntu on an NVIDIA RTX 4090 from the released 512-token **MiniCheck-DeBERTa-v3-Large Foundation** (`foundation_hash: ec915083f2861de46875bfafee1a9c93070d81d71a91cb22689a4adb4705b726`, `engine_hash: 7927d9c857e575ac21b3f2a7b6d5b2fa0d1af8f2c8dd68ef75078ff56ef9a5e8`, `tokenizer_hash: 8bfb874b90f3b3ea9481289bf351eef77462f0935f526ea107f53789708cc5d4`). All three intents had `NO_CHAMP` on `devnode.telegraphprotocol.com` as of Dec 18, 2026:

| Intent | Missions | `--check-data` Gate | Unseen Held-Out vs Foundation | Live Railway `adapterexec` (`POST /runnable`) | Static Package (`wasmUrl`) & Keccak-256 (`wasmHash`) |
| --- | --- | --- | --- | --- | --- |
| **`CODE_PATCH_VERIFY`** | `#198` `model-economy`, `#268` `science-engineering` | **PASS** (700 pairs; len `50.4%`, BoW `53.4%`) | **`120/120` (`100%`)** vs Foundation **`89/120` (`74.17%`)** (**`+31` pairs**) | [`https://adapter-cpv-production.up.railway.app/runnable`](https://adapter-cpv-production.up.railway.app/runnable) (Bit-exact x2; `3.750486` vs `-6.566244`, `+10.31673` margin) | [`CODE_PATCH_VERIFY.safetensors`](https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/CODE_PATCH_VERIFY.safetensors) (`0x1c6e437b4f67d191f9faa6a6b720d918b29a1c4bca37f8088dd5009fec4fda0e`) |
| **`MACRO_ECONOMIC_INDICATOR`** | `#191` `institutional-markets`, `#201` `asset-management`, `#200` `mining-power` | **PASS** (650 pairs; len `51.5%`, BoW `48.2%`) | **`90/90` (`100%`)** vs Foundation **`76/90` (`84.44%`)** (**`+14` pairs**) | [`https://adapter-macro-production.up.railway.app/runnable`](https://adapter-macro-production.up.railway.app/runnable) (Bit-exact x2; `5.476408` vs `-5.933205`, `+11.409613` margin) | [`MACRO_ECONOMIC_INDICATOR.safetensors`](https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/MACRO_ECONOMIC_INDICATOR.safetensors) (`0x63f8821228e1ad31c235fa7247d2ce34211f4951fa3cf5c8286a48ec952725fa`) |
| **`CONTRACT_OBLIGATION_AUDIT`** | `#192` `legal`, `#266` `business-commerce` | **PASS** (700 pairs; len `57.4%`) | **`120/120` (`100%`, margin `10.34`)** vs **`120/120`** (margin `8.71`) | `adapterbuild --score` PASS (`14.415s`, `0xbfbea348` x2); static fallback package hosted | [`CONTRACT_OBLIGATION_AUDIT.safetensors`](https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/CONTRACT_OBLIGATION_AUDIT.safetensors) (`0x831fa2dd86457189a736a38d4588023646373413b55b8641bbcf53852b5c6b07`) |

See [`adapters/README.md`](adapters/README.md) and [`adapters/artifacts/README.md`](adapters/artifacts/README.md) for reproduction commands and `Dockerfile.executor`.

---

## Track 03 — Evaluation Pool Material (`330` Rows + `1` Unblocking `truth_source`)

Raw evaluation pool items stay locally under gitignored [`private_eval_material/`](eval_material/MANIFEST.json) per Telegraph's `CONTRIBUTING.md`. Every batch passes `train_adapter --check-data` cleanly (`100%` unique negatives, `0.0%` holdout leak, balanced length `50.0%–54.5%`), plus [`MALWARE_DETECTION_HASH_circl.yaml`](eval_material/truth_sources/MALWARE_DETECTION_HASH_circl.yaml) (`sha256: 0xe1db769ad2778e67f5515dffe1dfd126821587c2ed1ee093123a956ae7c17ce8`) unblocks `MALWARE_DETECTION_HASH` at `2/3` submitters.

---

## Live Season II Part 2 Verification & Registrations (Ethereum Sepolia)

- **Anjoman Payout / Account Address:** `0x7dA66ca0D44B08f11C03dA324915A3a4316c949b`
- **Sepolia Script Registrar:** `0x18B3EE5bb303b54D1E6e43Ae733E688c3f1A5aA0` (`feeAddress` = `0x7dA66ca0D44B08f11C03dA324915A3a4316c949b`)
- **MCP Usage Evidence:** [`docs/MCP_EVIDENCE.md`](docs/MCP_EVIDENCE.md) (`@telegraphprotocol/telegraph-protocol-mcp` v`2.4.3`, `telegraph_account`, `telegraph_intent`, and live paid `telegraph_ask` queries settled in epoch `220`)

### Registered Miners (Track 01)

| ID | Slug | Intent | Live Worker Endpoint | Sepolia TX |
| --- | --- | --- | --- | --- |
| `6483` | `xyzyr-btc-hashprice` | `MINING_HASHPRICE_VERIFY_GENERAL` | `https://xyzyr-btc-hashprice.justsayit10000.workers.dev/hashprice` | `0xd23fa2b896623dbef2956f555fd40082d1bb42ef9979cf927b41a11dd3dbacce` |
| `6484` | `xyzyr-grid-power` | `GRID_POWER_PRICE_GENERAL` | `https://xyzyr-grid-power.justsayit10000.workers.dev/grid-price` | `0xa7d6f7480f683b0d6116da673f063ae714658621ac74f5eeba3ad027715a0968` |
| `6485` | `xyzyr-route-eta` | `ROUTE_ETA_GENERAL` | `https://xyzyr-route-eta.justsayit10000.workers.dev/eta` | `0x0411b392d6c0def6ba628ec372ebd63e9135cea462999e863df602dd31fae8ad` |
| `6486` | `xyzyr-macro-econ` | `MACRO_ECONOMIC_INDICATOR_GENERAL` | `https://xyzyr-macro-econ.justsayit10000.workers.dev/macro` | `0x07ff3d1b7ae8fcf46df3d38f42892ca1fb5e4c2bff06d07a7397aaa115273441` (`updateMiner`: `0x3a67114dcea37cfaf202c812b3883dc6f3b243cc88b122c6c61e122493f9141c`) |
| `6487` | `xyzyr-eth-validator` | `VALIDATOR_PERFORMANCE_VERIFY_GENERAL` | `https://xyzyr-eth-validator.justsayit10000.workers.dev/validator` | `0xd7162ea79a73bb54a3bf641cd3f80b4b99226f5d3a07c7028a96f92f83d31c77` |
| `6488` | `xyzyr-usgs-sensor` | `SENSOR_TELEMETRY_VERIFY_GENERAL` | `https://xyzyr-usgs-sensor.justsayit10000.workers.dev/sensor` | `0xe9bc9c2eb88f1fb2fcf35808fff2752191a61115df965632994a6614a13301f4` |

### Registered Evaluator Adapters (Track 02)

| ID | Intent | Runnable Endpoint (`POST /runnable`) | Static Package (`wasmUrl`) | Sepolia TX |
| --- | --- | --- | --- | --- |
| `1589` | `CODE_PATCH_VERIFY` | `https://adapter-cpv-production.up.railway.app/runnable` | `https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/CODE_PATCH_VERIFY.safetensors` | `0x3ce9d3bf5279dd8fd25958b146ceeeb7259bdbd8acf4977428153430ac589615` |
| `1590` | `MACRO_ECONOMIC_INDICATOR` | `https://adapter-macro-production.up.railway.app/runnable` | `https://xyzyr-adapter-pkgs.justsayit10000.workers.dev/MACRO_ECONOMIC_INDICATOR.safetensors` | `0x587e630943d1b198380d215d44cf7df19fdf75e5426ae24078ccad14880a0670` |

### Uploaded Evaluation Pool Material (Track 03)

- **Live `devnode` Status (`GET /api/evalpool/submissions/mine`):** `163` `admitted` rows across `7` intents (`55` `CODE_PATCH_VERIFY_GENERAL`, `48` `MACRO_ECONOMIC_INDICATOR_GENERAL`, `36` `TRAVEL_DISRUPTION_GENERAL`, `12` `CARRIER_SERVICEABILITY_GENERAL`, `10` `DELIVERY_WINDOW_VERIFY_GENERAL`, `1` `MINING_HASHPRICE_VERIFY_GENERAL`, `1` `MALWARE_DETECTION_HASH` `truth_source`). Raw pairs remain private/local (zero raw rows published).

---

## Reproducible Verification Commands

```bash
# Install Node dependencies (js-yaml, viem)
npm install

# 1. Offline unit & mocked-handler tests (7/7)
npm test

# 2. Offline + Live upstream API tests across all 6 miners (13/13)
npm run test:live

# 3. Validate all 7 Telegraph V2 YAML manifests & print SHA-256 digests
npm run validate:yamls

# 4. Dry-run EIP-191 eval-pool upload verification (no private key needed)
node eval_material/scripts/upload_evalpool.mjs \
  --intent MINING_HASHPRICE_VERIFY_GENERAL \
  --file private_eval_material/MINING_HASHPRICE_VERIFY_GENERAL.jsonl \
  --dry-run

# 5. Dry-run Sepolia on-chain registration plan (no private key needed)
node scripts/register_all_sepolia.mjs --dry-run

# 6. Compute Keccak-256 + SHA-256 of any exported .safetensors package
node scripts/keccak256.mjs adapters/packages/CODE_PATCH_VERIFY.safetensors
```

## Security & Privacy Notes

- `.gitignore` excludes `.env*`, `*.key`, `*.pem`, `*wallet*.json`, `private_eval_material/`, `*.safetensors`, and `.cache/`.
- No API keys, private keys, or raw evaluation-pool rows are committed to this repository.
- Next steps for deployment, wallet signing, MCP query proof, GitHub `/claim` & `/submit`, video walkthrough, and `anjoman.ai/dashboard/submit` are documented in [`SUBMISSION_CHECKLIST.md`](SUBMISSION_CHECKLIST.md).
