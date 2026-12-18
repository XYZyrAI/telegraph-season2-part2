# Adapter Verification Artifacts & Local Packages

All three exported `lora-v2` packages (`*.safetensors`, `~3.16 MB` each) are built for the released **512-token MiniCheck-DeBERTa-v3-Large Foundation**:

- **Foundation Identity (`foundation_hash`):** `ec915083f2861de46875bfafee1a9c93070d81d71a91cb22689a4adb4705b726`
- **Tokenizer Hash (`tokenizer_hash`):** `8bfb874b90f3b3ea9481289bf351eef77462f0935f526ea107f53789708cc5d4`
- **WASM Engine Hash (`engine_hash`):** `7927d9c857e575ac21b3f2a7b6d5b2fa0d1af8f2c8dd68ef75078ff56ef9a5e8`

> Binary `.safetensors` files are staged locally under `adapters/packages/` (gitignored via `*.safetensors` in `.gitignore`) so public commits remain small; host them on Cloudflare R2, Hugging Face, or GitHub Releases when registering `wasmUrl` on Sepolia.

## Verified Matrix

| Intent | Status vs `devnode` | Unseen Eval vs Foundation | Live `adapterexec` (`POST /runnable`) | `adapterbuild lora --score` | Keccak-256 (`wasm_hash`) |
| --- | --- | --- | --- | --- | --- |
| `CODE_PATCH_VERIFY` | `NO_CHAMP` | **120/120 (100%) vs 89/120 (74.17%)** (`+31` pairs) | Bit-exact, `+10.32` margin (`3.75` vs `-6.57`) | Runtime works via `adapterexec`; `adapterbuild` static catalog omits new S2 intents | `0x1c6e437b4f67d191f9faa6a6b720d918b29a1c4bca37f8088dd5009fec4fda0e` |
| `MACRO_ECONOMIC_INDICATOR` | `NO_CHAMP` | **90/90 (100%) vs 76/90 (84.44%)** (`+14` pairs) | Bit-exact, `+11.41` margin (`5.48` vs `-5.93`) | Runtime works via `adapterexec`; `adapterbuild` static catalog omits new S2 intents | `0x63f8821228e1ad31c235fa7247d2ce34211f4951fa3cf5c8286a48ec952725fa` |
| `CONTRACT_OBLIGATION_AUDIT` | `NO_CHAMP` | **120/120 (100%) vs 120/120 (100%)** (`+1.63` logit margin) | Bit-exact, `+10.41` margin (`3.74` vs `-6.67`) | **PASS** (`14.415s`, score `0xbfbea348` x2) | `0x831fa2dd86457189a736a38d4588023646373413b55b8641bbcf53852b5c6b07` |

## Files in This Directory

- `result_CODE_PATCH_VERIFY.json` / `adapterexec_CODE_PATCH_VERIFY.json`
- `result_MACRO_ECONOMIC_INDICATOR.json` / `adapterexec_MACRO_ECONOMIC_INDICATOR.json`
- `result_CONTRACT_OBLIGATION_AUDIT.json` / `CONTRACT_OBLIGATION_AUDIT.safetensors.manifest.json` / `adapterexec_CONTRACT_OBLIGATION_AUDIT.json`
