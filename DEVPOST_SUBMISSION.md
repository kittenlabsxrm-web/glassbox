# Devpost Submission Draft: Glassbox

## Project Name
Glassbox

## Tagline (max 200 chars)
Browser-native explorer, Stage 1 conformance checker, and Section 5 security auditor for the Open Agentic Web, complete with a live 3-site federated lab and zero-key interactive studio.

## Try It Out Links
- **Main App (Glassbox):** https://glassbox.kittenlabs.dev/
- **Clean Federated Partner (HarborHub):** https://harbor-hub.kittenlabs.dev/
- **Intentional Red-Team Target (VulnLab):** https://vuln-lab.kittenlabs.dev/
- **Source Code:** https://github.com/kittenlabsxrm-web/glassbox
- **Demo Video:** https://youtu.be/u7sTdC8if9M

## Inspiration
The Open Agentic Web replaces walled-garden AI assistants with portable, data-only multi-agent networks published over plain HTTPS and CORS. Yet right now, inspecting an agentic website still feels like peering into a black box: developers must run CLI validators and manually scan raw JSON or HOCON files to spot broken links, wildcard private-context leaks, or prompt-injection risks hidden in partner instructions.

We asked a simple question: **if the classic Web has Chrome DevTools and Lighthouse, what does the Open Agentic Web need?** Glassbox turns every open agentic website into a transparent, auditable glass box right inside the browser.

## What It Does
Glassbox is both a **shared community developer tool** and a **fully conforming 3-agent Open Agentic Website**:

1. **4-Column Interactive Swimlane Architecture Map:** Paste any Open Agentic Website URL (or pick a built-in scenario) to fetch its `agent-manifest.json`, resolved network definition (`.json` or `.hocon`), `links.json`, and discovery metadata over standard CORS. Glassbox maps `Manifest -> Agents -> Tools & Actions -> Peers` with click-to-inspect JSON drawers and clean bottom-rail routing for cross-column peer links.
2. **Dual-Layer Conformance & Security Engine (29 Checks):**
   - **Layer 1 (`S1-F1`, 21 checks):** Mirrors the official Stage 1 file-level conformance checks inside the browser, including browser-verified cross-origin CORS detection.
   - **Layer 2 (`T1-T8`, 8 checks):** Covers the exact Section 3.2 and Section 5 gaps explicitly listed outside Stage 1: prompt-injection and router-hijack scans (`T1`), over-broad `peer_policy` (`T2`), wildcard `sly_data` leakage (`T3`), circular federation links (`T4`), irreversible action boundaries (`T5`), cross-site bridge exposure (`T6`), execution step limits (`T7`), and A2A discovery interop (`T8`).
3. **Actionable Patches, Snapshot Digest & Side-by-Side Diff:** Generates copy-ready JSON and header patches plus a unified `git apply` `.patch` download for failing checks, computes a Web Crypto SHA-256 content snapshot integrity digest (verifying artifact consistency across audits), renders an embeddable SVG badge, and compares any two sites side-by-side with JSON report export.
4. **Live Consent & ActionBridge Replay (Zero-Key Behavioral Proof):** Demonstrates Decline (`0` network calls, `0` bytes disclosed) versus an approved live cross-origin `ActionBridgeClient` `MessageChannel` call to **HarborHub** (verifying read-only exposure and withheld mutations), plus a pre-dispatch **VulnLab** policy gate and sanitized transcript export.
5. **Drop-In `<glassbox-badge>` Web Component & Live Ecosystem Interop:** Ships a zero-dependency ES module widget (`https://glassbox.kittenlabs.dev/embed/glassbox-badge.js`) that any Open Agentic Website can embed in one line to display a live browser-verified trust pill linking back to `/?url=...`. Supports inline HTTPS MCP endpoints (verified live against `worldwideagenticweb.org`, Harborlight Library, Petri Bench, and FlightRights Desk).
6. **Zero-Key First + Direct BYOK Multi-Agent Runtime:** Judges and visitors can inspect sites, run the 1-click guided demo, run Consent Replay, download `.patch` files, and export Trust Badges with **zero API key**. Adding an OpenAI-compatible key (Otari, OpenRouter, OpenAI, etc.) activates Glassbox's 3-agent network (`glassbox_director`, `security_auditor`, `attestation_publisher`), 5 grounded `website_*` actions (including an irreversible `publish_trust_attestation` confirmation dialog), and consented cross-site calls to **HarborHub**.
7. **Live 3-Domain Federation Lab:**
   - **HarborHub (`harbor-hub.kittenlabs.dev`):** A clean, Stage 1 passing partner site sharing read-only marine berth tools via its cross-origin bridge.
   - **VulnLab (`vuln-lab.kittenlabs.dev`):** A harmless red-team benchmark intentionally planting 6 real flaws (`T1`, `T2`, `T3`, `T4`, `T5`, `N8`, `N9`, `N11`, `F1`) so anyone can see Glassbox catch them live (`0 F` vs `100 A+`).

## How We Built It
- **Zero-dependency vanilla ES modules, HTML, and CSS** hosted on **Cloudflare Workers Static Assets** across three custom HTTPS domains (`*.kittenlabs.dev`) with explicit CORS headers on all agent artifacts.
- **Unmodified reference browser runtime** copied straight from `cognizant-ai-labs/agentic-web/skills/agentify-website/runtime/`, with both Glassbox and HarborHub compiled by the official `build_network.mjs` script.
- **Strict BYOK privacy:** Visitor API keys stay entirely in the browser and go straight to the visitor's chosen LLM router, never to any server we control.
- **Open standards interop:** Includes `bridge/bridge-actions.js` exposing `inspect_site` and `run_conformance_audit` to other agentic websites, an A2A `/.well-known/agent-card.json`, and the reusable `/embed/glassbox-badge.js` Web Component.

## Challenges We Ran Into
- **Browser CORS header visibility:** Browsers hide `Access-Control-Allow-Origin` from JavaScript on cross-origin fetches unless explicitly exposed. Initially, real cross-origin sites (`HarborHub` and `VulnLab`) triggered false `M2`/`N2` failures until we detected browser-verified CORS readability and added `Access-Control-Expose-Headers`.
- **Visualizing multi-column agent graphs without spaghetti lines:** Pure SVG boxes truncated long snake_case tool names and skip-column edges sliced behind intermediate cards. Moving to a 4-column HTML+SVG swimlane layout with single-line card eyebrows and parallel bottom-rail edge routing made even complex networks effortless to scan.
- **Preventing unsolicited pre-consent partner probes:** Making sure `crawl_federation` and initial page load respect strict consent boundaries (`P5 page.partner`) when probing sites automatically.

## Accomplishments That We're Proud Of
- **Both Glassbox and HarborHub pass the official `conformance/check_site.mjs` validator with `Result: PASS` on live HTTPS production URLs.**
- **Zero-to-100 visual clarity:** One click contrasts a clean federated site (`100 A+`, `21/21 PASS`) against an intentionally vulnerable target (`0 F`, 9 failing rules with instant fix snippets).
- **Real reusable ecosystem utility:** Judges and participants can paste any submission URL into Glassbox right now to inspect its topology, conformance, and security posture with zero CLI setup.

## What We Learned
Working closely with MVP Profile 0.3 showed how much mileage plain web standards (HTTPS, CORS, ES modules, Web Crypto, and JSON/HOCON data graphs) deliver when paired with explicit human consent boundaries for irreversible actions and cross-site calls.

## What's Next
- Add live cross-site consent-flow replay tracing and latency flamegraphs inside the Swimlane view.
- Support optional SRI integrity hash verification and signed publisher attestations.
- Add batch URL auditing (CSV import/export) for hackathon organizers and registry maintainers.

## Built With
JavaScript, HTML5, CSS3, SVG, Web Crypto API, Open Agentic Web (MVP Profile 0.3), Neuro SAN HOCON, Cloudflare Workers Static Assets, A2A Agent Card, Node.js (build & tests)
