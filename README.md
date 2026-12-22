# Glassbox

**See inside any Open Agentic Website.** Glassbox is a browser-native explorer, Stage 1 conformance checker, Section 3.2/5 security auditor, and multi-agent workbench built for the Open Agentic Web Challenge.

## Live Production Federation (3 Sites)

- **Glassbox (Studio & Auditor):** https://glassbox.kittenlabs.dev/
- **HarborHub (Clean Federated Partner):** https://harbor-hub.kittenlabs.dev/
- **VulnLab (Intentional Red-Team Target):** https://vuln-lab.kittenlabs.dev/

All three sites run on static hosting (Cloudflare Workers Static Assets) with CORS headers enabled on every public agent artifact (`agent-manifest.json`, `links.json`, `*.network.json`, `*.hocon`, `/.well-known/*`, `/bridge/*`).

## Why Glassbox Exists

Open Agentic Web (MVP Profile 0.3) replaces closed agent platforms with public JSON/HOCON definitions, CORS, and client-side execution. Until now, validating a site required a Node CLI and reading raw JSON. Glassbox brings inspection, architecture visualization, Stage 1 checking, and Section 5 security auditing directly into the browser for every developer, visitor, and judge.

## Key Features

| Capability | What It Does |
| --- | --- |
| **4-Column Swimlane Topology Map** | Maps `1. Manifest` -> `2. Agents` -> `3. Tools & Actions` -> `4. Peers` using crisp HTML cards and responsive SVG Bezier connectors with bottom-rail routing for cross-column links. Click any node to inspect its full JSON definition. |
| **Layer 1: Stage 1 Conformance (`S1-F1`)** | Runs all 21 file-level checks mirroring the official `cognizant-ai-labs/agentic-web` validator (`conformance/criteria.mjs`) directly in the browser, including browser-verified cross-origin CORS detection and inline HTTPS MCP endpoints (such as `worldwideagenticweb.org`). |
| **Layer 2: Trust Shield (`T1-T8`)** | Covers the Section 3.2 and Section 5 gaps outside Stage 1: prompt injection / router hijack scanning (`T1`), over-broad `peer_policy` (`T2`), wildcard `sly_data` leakage (`T3`), circular federation links (`T4`), irreversible action safety (`T5`), bridge exposure (`T6`), execution bounds (`T7`), and A2A discovery (`T8`). |
| **Remediation Patches & Snapshot Badge** | Generates copy-ready JSON/header fix snippets plus a one-click unified `.patch` file (`git apply`), computes a Web Crypto SHA-256 content snapshot integrity digest, renders an embeddable SVG badge, and records session attestations. |
| **Live Consent & ActionBridge Replay** | Zero-key behavioral proof tab contrasting Decline (`0` calls, `0` bytes disclosed) against an approved live cross-origin `ActionBridgeClient` `MessageChannel` call to HarborHub (verifying mutations stay withheld) plus a pre-dispatch VulnLab policy gate and sanitized transcript JSON export. |
| **Live `<glassbox-badge>` Web Component** | Ships a zero-dependency ES module widget at `/embed/glassbox-badge.js` so any Open Agentic Website can display a live, self-verifying trust pill with 1 line of HTML linking back to its full Glassbox report (`/?url=...`). |
| **Live Ecosystem Quick-Audit** | One-click presets test Glassbox live against real community sites (`worldwideagenticweb.org`, Harborlight Library, Petri Bench, and FlightRights Desk) without sending any external traffic until clicked. |
| **Side-by-Side Comparison & JSON Export** | Contrasts any two Open Agentic Websites (with free-form URL inputs or the HarborHub `100 A+` vs VulnLab `0 F` preset) in a rule-by-rule diff table, and exports full structured JSON audit reports directly from the browser. |
| **Zero-Key Studio + BYOK Multi-Agent Runtime** | Every visual inspector, topology, audit, patch, badge, and guided demo feature works with zero API key. Adding your own OpenAI-compatible key unlocks Glassbox's 3-agent network (`glassbox_director`, `security_auditor`, `attestation_publisher`), 5 grounded `website_*` actions, custom irreversible confirmation dialog, and consented cross-site calls to HarborHub. |
| **Community Reusability** | Publishes a cross-origin read-only `bridge/bridge-actions.js` (`inspect_site`, `run_conformance_audit`) and an A2A `/.well-known/agent-card.json`. |

## Security & BYOK Guarantee

Glassbox has **zero backend servers and zero API key storage**. When a visitor enters an OpenAI-compatible API key (Otari, OpenRouter, OpenAI, or compatible router) in the runtime settings, requests go **straight from the visitor's browser to the selected provider**, never to Glassbox's hosting.

## Drop-In Trust Badge Widget

Any Open Agentic Website can embed a live, browser-verified Glassbox Trust Badge with zero dependencies:

```html
<script type="module" src="https://glassbox.kittenlabs.dev/embed/glassbox-badge.js"></script>
<glassbox-badge url="https://your-agentic-site.example/"></glassbox-badge>
```

The widget runs the audit directly in the visitor's browser (zero Glassbox backend traffic), supports `theme="light"` or `theme="dark"`, and links straight to the full Glassbox report at `/?url=...`.

## Local Development & Verification

Requires Node.js 22+. No npm packages are required to build, serve, test, or validate the sites.

```bash
# 1. Build for local preview (http://127.0.0.1:8781, 8782, 8783)
node scripts/build-all.mjs --env local

# 2. Run unit tests (conformance engine, VulnLab detections, em-dash hygiene)
node --test tests/conformance-engine.test.mjs

# 3. Serve all 3 sites locally with CORS headers
node scripts/serve-all.mjs

# 4. Build for production (*.kittenlabs.dev)
node scripts/build-all.mjs --env prod
```

## Official Stage 1 Conformance Check

Both Glassbox and HarborHub copy the unmodified reference runtime from `cognizant-ai-labs/agentic-web/skills/agentify-website/runtime/` and compile their networks with `build_network.mjs`:

```bash
node conformance/check_site.mjs https://glassbox.kittenlabs.dev/
node conformance/check_site.mjs https://harbor-hub.kittenlabs.dev/
```

## Architecture

```text
sites/
  glassbox/     # Main DevTools studio, 3-agent auditor, bridge, A2A card
  harbor-hub/   # Clean 2-agent federated partner sharing read-only bridge tools
  vuln-lab/     # Intentional red-team target with 6 planted S1/S5 flaws
scripts/
  build-all.mjs         # Copies unmodified runtime, renders env config, compiles HOCON
  serve-all.mjs         # Zero-dep local multi-site HTTP server with CORS
  cf-asset-manifest.mjs # Direct Cloudflare Workers static asset manifest builder
  cf-upload-buckets.mjs # Direct Cloudflare Workers static asset uploader
  record-demo.mjs       # Real-browser CDP demo video recorder + msedge-tts + ffmpeg
tests/
  conformance-engine.test.mjs
```

## License

MIT License. Copyright (c) 2026 Yefan Tao / KittenLabs.
