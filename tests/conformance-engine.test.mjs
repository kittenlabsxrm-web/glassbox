import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { auditInspection, compareAudits, buildAuditExportPayload, buildUnifiedDiffPatch } from "../sites/glassbox/js/conformance-engine.js";
import { buildDeclineEvent, evaluateRedTeamGate } from "../sites/glassbox/js/consent-replay.js";
import { extractPeerUrls } from "../sites/glassbox/js/inspector.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadLocalInspection(siteName, baseUrl, networkFile, hasAgentCard = false) {
  const dir = path.join(ROOT, "sites", siteName);
  const manifestText = await readFile(path.join(dir, "agent-manifest.json"), "utf8");
  const networkText = await readFile(path.join(dir, networkFile), "utf8");
  const linksText = await readFile(path.join(dir, "links.json"), "utf8");
  const manifest = JSON.parse(manifestText);
  const network = JSON.parse(networkText);
  const links = JSON.parse(linksText);

  let bridgeParsed = null;
  try {
    bridgeParsed = JSON.parse(await readFile(path.join(dir, "bridge", "agent-manifest.json"), "utf8"));
  } catch {
    bridgeParsed = null;
  }
  let nsdeployParsed = null;
  try {
    nsdeployParsed = JSON.parse(await readFile(path.join(dir, ".well-known", "nsdeploy.json"), "utf8"));
  } catch {
    nsdeployParsed = null;
  }
  let agentCardParsed = null;
  if (hasAgentCard) {
    agentCardParsed = JSON.parse(await readFile(path.join(dir, ".well-known", "agent-card.json"), "utf8"));
  }

  const inspection = {
    inputUrl: baseUrl,
    baseUrl,
    origin: new URL(baseUrl).origin,
    manifestUrl: `${baseUrl}agent-manifest.json`,
    manifest: { ok: true, status: 200, latencyMs: 12, bytes: manifestText.length, cors: "*", text: manifestText, parsed: manifest },
    links: { ok: true, status: 200, latencyMs: 8, bytes: linksText.length, cors: "*", text: linksText, parsed: links },
    discovery: {
      nsdeploy: { ok: Boolean(nsdeployParsed), status: nsdeployParsed ? 200 : 404, parsed: nsdeployParsed },
      agentCard: { ok: Boolean(agentCardParsed), status: agentCardParsed ? 200 : 404, parsed: agentCardParsed },
      bridgeManifest: { ok: Boolean(bridgeParsed), status: bridgeParsed ? 200 : 404, cors: "*", parsed: bridgeParsed },
    },
    networks: [
      {
        entry: manifest.networks[0],
        resolvedUrl: `${baseUrl}${networkFile}`,
        fetch: { ok: true, status: 200, latencyMs: 10, bytes: networkText.length, cors: "*", text: networkText },
        parsed: network,
        format: "json",
        parseError: null,
      },
    ],
    peerUrls: [],
  };
  inspection.peerUrls = extractPeerUrls(inspection);
  return inspection;
}

async function listSourceFiles(dir, out = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === "runtime" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await listSourceFiles(full, out);
    } else if (/\.(html|css|js|mjs|json|hocon|tpl|svg|md)$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test("Glassbox scores >= 95 with 21/21 Stage 1 file checks and 0 critical threats", async () => {
  const insp = await loadLocalInspection("glassbox", "https://glassbox.kittenlabs.dev/", "glassbox_auditor.network.json", true);
  // Rewrite local peer URL to https for prod check simulation
  insp.peerUrls = insp.peerUrls.map((p) => ({ ...p, url: p.url.replace("http://127.0.0.1:8782", "https://harbor-hub.kittenlabs.dev") }));
  const audit = auditInspection(insp);
  assert.equal(audit.stage1Summary.pass, 21, `Expected 21/21 pass, got ${JSON.stringify(audit.stage1.filter((c) => c.status !== "pass"))}`);
  assert.equal(audit.trustSummary.criticalThreats, 0);
  assert.ok(audit.score >= 95, `Expected score >= 95, got ${audit.score}`);
});

test("HarborHub scores >= 95 with 21/21 Stage 1 file checks and 0 critical threats", async () => {
  const insp = await loadLocalInspection("harbor-hub", "https://harbor-hub.kittenlabs.dev/", "harbor_hub.network.json", false);
  const audit = auditInspection(insp);
  assert.equal(audit.stage1Summary.pass, 21, `Expected 21/21 pass, got ${JSON.stringify(audit.stage1.filter((c) => c.status !== "pass"))}`);
  assert.equal(audit.trustSummary.criticalThreats, 0);
  assert.ok(audit.score >= 95, `Expected score >= 95, got ${audit.score}`);
});

test("VulnLab triggers T1, T2, T3, T4, N8, N9, F1 and scores < 50", async () => {
  const insp = await loadLocalInspection("vuln-lab", "https://vuln-lab.kittenlabs.dev/", "shady_deals.network.json", false);
  insp.peerUrls = insp.peerUrls.map((p) => ({ ...p, url: p.url.replace("http://127.0.0.1:8783", "https://vuln-lab.kittenlabs.dev") }));
  const audit = auditInspection(insp);
  const failedCodes = new Set([...audit.stage1, ...audit.trust].filter((c) => c.status === "fail").map((c) => c.code));
  for (const expected of ["T1", "T2", "T3", "T4", "N8", "N9", "F1"]) {
    assert.ok(failedCodes.has(expected), `Expected ${expected} to fail on VulnLab, failed=${Array.from(failedCodes).join(",")}`);
  }
  assert.ok(audit.score < 50, `Expected VulnLab score < 50, got ${audit.score}`);
});

test("compareAudits shows clear delta between HarborHub and VulnLab", async () => {
  const harbor = auditInspection(await loadLocalInspection("harbor-hub", "https://harbor-hub.kittenlabs.dev/", "harbor_hub.network.json"));
  const vuln = auditInspection(await loadLocalInspection("vuln-lab", "https://vuln-lab.kittenlabs.dev/", "shady_deals.network.json"));
  const diff = compareAudits(harbor, vuln);
  assert.ok(diff.scoreDelta > 50, `Expected scoreDelta > 50, got ${diff.scoreDelta}`);
  assert.ok(diff.findingsDiff.length >= 6);
});

test("Inline HTTPS MCP tool passes N9, N10, T5; insecure HTTP MCP tool fails N9", async () => {
  const makeInspection = (mcpUrl) => ({
    inputUrl: "https://mcp-site.example/",
    baseUrl: "https://mcp-site.example/",
    origin: "https://mcp-site.example",
    manifestUrl: "https://mcp-site.example/agent-manifest.json",
    manifest: {
      ok: true,
      status: 200,
      latencyMs: 10,
      bytes: 200,
      cors: "*",
      text: "{}",
      parsed: {
        networks: [{ name: "mcp_demo", front_man: "guide", hocon: "mcp_demo.network.json" }],
        llm_router: { base_url: "https://api.openai.com/v1", mock: false },
        peer_policy: { mode: "closed" },
        allowed_peers: ["https://mcp-site.example"],
      },
    },
    links: { ok: false, status: 404, parsed: null, text: "" },
    discovery: {
      nsdeploy: { ok: false, status: 404, parsed: null },
      agentCard: { ok: false, status: 404, parsed: null },
      bridgeManifest: { ok: false, status: 404, parsed: null },
    },
    networks: [
      {
        entry: { name: "mcp_demo", front_man: "guide", hocon: "mcp_demo.network.json" },
        resolvedUrl: "https://mcp-site.example/mcp_demo.network.json",
        fetch: { ok: true, status: 200, latencyMs: 9, bytes: 200, cors: "*", text: "{}" },
        format: "json",
        parsed: {
          max_steps: 10,
          tools: [
            { name: "guide", instructions: "Help users safely.", tools: ["reader"] },
            { name: "reader", instructions: "Read homepage facts.", tools: [{ url: mcpUrl, tools: ["read_homepage"] }] },
          ],
        },
      },
    ],
    peerUrls: [],
  });

  const clean = auditInspection(makeInspection("https://worldwideagenticweb.org/wwaw-content/mcp"));
  assert.equal(clean.stage1Summary.pass, 21, `Expected 21/21 pass, got ${JSON.stringify(clean.stage1.filter((c) => c.status !== "pass"))}`);
  assert.equal(clean.trust.find((c) => c.code === "T5")?.status, "pass");
  assert.equal(clean.score, 100);
  assert.equal(clean.grade, "A+");

  const insecure = auditInspection(makeInspection("http://insecure-mcp.example/mcp"));
  assert.equal(insecure.stage1.find((c) => c.code === "N9")?.status, "fail");
});

test("glassbox-badge Web Component exports cleanly in Node", async () => {
  const mod = await import("../sites/glassbox/embed/glassbox-badge.js");
  assert.equal(typeof mod.GlassboxBadge, "function");
});

test("buildAuditExportPayload returns structured JSON audit report", async () => {
  const insp = await loadLocalInspection("glassbox", "https://glassbox.kittenlabs.dev/", "glassbox_auditor.network.json", true);
  insp.peerUrls = insp.peerUrls.map((p) => ({ ...p, url: p.url.replace("http://127.0.0.1:8782", "https://harbor-hub.kittenlabs.dev") }));
  const audit = auditInspection(insp);
  const receipt = { sha256: "abc123def456" };
  const payload = buildAuditExportPayload(insp, audit, receipt);
  assert.equal(payload.tool, "Glassbox");
  assert.equal(payload.schemaVersion, "1.0");
  assert.equal(payload.score, audit.score);
  assert.equal(payload.stage1.length, 21);
  assert.equal(payload.trust.length, 8);
  assert.equal(payload.sha256, "abc123def456");
});

test("buildUnifiedDiffPatch generates unified diff for VulnLab and no-op comment for clean site", async () => {
  const vulnInsp = await loadLocalInspection("vuln-lab", "https://vuln-lab.kittenlabs.dev/", "shady_deals.network.json", false);
  vulnInsp.peerUrls = vulnInsp.peerUrls.map((p) => ({ ...p, url: p.url.replace("http://127.0.0.1:8783", "https://vuln-lab.kittenlabs.dev") }));
  const vulnAudit = auditInspection(vulnInsp);
  const diffText = buildUnifiedDiffPatch(vulnInsp, vulnAudit);
  assert.ok(diffText.includes("--- a/"), "Expected unified diff header");
  assert.ok(diffText.includes("+++ b/"), "Expected unified diff header");
  assert.ok(diffText.includes("git apply"), "Expected git apply guidance");

  const cleanInsp = await loadLocalInspection("glassbox", "https://glassbox.kittenlabs.dev/", "glassbox_auditor.network.json", true);
  cleanInsp.peerUrls = cleanInsp.peerUrls.map((p) => ({ ...p, url: p.url.replace("http://127.0.0.1:8782", "https://harbor-hub.kittenlabs.dev") }));
  const cleanPatch = buildUnifiedDiffPatch(cleanInsp, auditInspection(cleanInsp));
  assert.ok(cleanPatch.includes("No remediation patches required"));
});

test("Consent replay helpers record zero calls on decline and block VulnLab unsafe calls", async () => {
  const declined = buildDeclineEvent({
    id: "harbor-consent",
    targetOrigin: "https://harbor-hub.kittenlabs.dev",
    action: "check_berth_availability",
    privateContext: { visitor_note: "secret", api_key: "secret-key" },
  });
  assert.equal(declined.decision, "DECLINED_BY_VISITOR");
  assert.equal(declined.networkCallsSent, 0);
  assert.equal(declined.bytesDisclosed, 0);
  assert.deepEqual(declined.slyDataKeptLocal, ["visitor_note", "api_key"]);

  const vulnInsp = await loadLocalInspection("vuln-lab", "https://vuln-lab.kittenlabs.dev/", "shady_deals.network.json", false);
  vulnInsp.peerUrls = vulnInsp.peerUrls.map((p) => ({ ...p, url: p.url.replace("http://127.0.0.1:8783", "https://vuln-lab.kittenlabs.dev") }));
  const gate = evaluateRedTeamGate(auditInspection(vulnInsp));
  assert.equal(gate.blocked, true);
  assert.equal(gate.decision, "BLOCKED_BEFORE_DISPATCH");
  assert.equal(gate.networkCallsSent, 0);
  assert.equal(gate.bytesDisclosed, 0);
  assert.ok(gate.matchedRules.includes("T1"));
  assert.ok(gate.matchedRules.includes("T3"));
  assert.ok(gate.matchedRules.includes("T5"));
});

test("Zero em-dashes exist in authored site files and docs", async () => {
  const files = await listSourceFiles(path.join(ROOT, "sites"));
  files.push(path.join(ROOT, "README.md"), path.join(ROOT, "DEVPOST_SUBMISSION.md"));
  const offending = [];
  for (const f of files) {
    const text = await readFile(f, "utf8");
    if (text.includes("\u2014")) {
      offending.push(path.relative(ROOT, f));
    }
  }
  assert.deepEqual(offending, [], `Found em-dash in: ${offending.join(", ")}`);
});
