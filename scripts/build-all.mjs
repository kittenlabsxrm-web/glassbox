// Builds the Glassbox 3-site monorepo (Glassbox, HarborHub, VulnLab) for local or prod.
// Copies the unmodified upstream reference runtime into Glassbox and HarborHub,
// renders env-specific manifests/HOCON/links templates, compiles networks with
// build_network.mjs, and writes _headers and A2A agent-card.json discovery files.

import { execFile } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UPSTREAM_RUNTIME = path.join(ROOT, ".upstream", "agentic-web", "skills", "agentify-website", "runtime");
const BUILD_NETWORK = path.join(ROOT, ".upstream", "agentic-web", "skills", "agentify-website", "scripts", "build_network.mjs");

const ENVS = {
  local: {
    GLASSBOX_ORIGIN: "http://127.0.0.1:8781",
    HARBOR_ORIGIN: "http://127.0.0.1:8782",
    VULN_ORIGIN: "http://127.0.0.1:8783",
  },
  prod: {
    GLASSBOX_ORIGIN: "https://glassbox.kittenlabs.dev",
    HARBOR_ORIGIN: "https://harbor-hub.kittenlabs.dev",
    VULN_ORIGIN: "https://vuln-lab.kittenlabs.dev",
  },
};

function parseEnvArg(argv) {
  const idx = argv.indexOf("--env");
  const envName = idx >= 0 && argv[idx + 1] ? argv[idx + 1] : "local";
  if (!Object.hasOwn(ENVS, envName)) {
    throw new Error(`Unknown --env "${envName}". Use "local" or "prod".`);
  }
  return envName;
}

function renderTemplate(content, vars) {
  let out = content;
  for (const [key, value] of Object.entries(vars)) {
    out = out.replaceAll(`{{${key}}}`, value);
  }
  return out;
}

async function renderFile(srcPath, destPath, vars) {
  const raw = await readFile(srcPath, "utf8");
  const rendered = renderTemplate(raw, vars);
  await mkdir(path.dirname(destPath), { recursive: true });
  await writeFile(destPath, rendered, "utf8");
}

async function copyRuntimeUnchanged(siteDir) {
  const dest = path.join(siteDir, "runtime");
  await rm(dest, { recursive: true, force: true });
  await cp(UPSTREAM_RUNTIME, dest, { recursive: true });
}

function corsHeadersText() {
  return [
    "/agent-manifest.json",
    "  Access-Control-Allow-Origin: *",
    "  Access-Control-Allow-Methods: GET, HEAD, OPTIONS",
    "  Access-Control-Allow-Headers: Content-Type, Authorization",
    "  Cache-Control: public, max-age=60",
    "",
    "/links.json",
    "  Access-Control-Allow-Origin: *",
    "  Access-Control-Allow-Methods: GET, HEAD, OPTIONS",
    "  Access-Control-Allow-Headers: Content-Type, Authorization",
    "  Cache-Control: public, max-age=60",
    "",
    "/agent-mcp.json",
    "  Access-Control-Allow-Origin: *",
    "  Access-Control-Allow-Methods: GET, HEAD, OPTIONS",
    "  Access-Control-Allow-Headers: Content-Type, Authorization",
    "",
    "/*.network.json",
    "  Access-Control-Allow-Origin: *",
    "  Access-Control-Allow-Methods: GET, HEAD, OPTIONS",
    "  Access-Control-Allow-Headers: Content-Type, Authorization",
    "  Content-Type: application/json; charset=utf-8",
    "",
    "/*.hocon",
    "  Access-Control-Allow-Origin: *",
    "  Access-Control-Allow-Methods: GET, HEAD, OPTIONS",
    "  Access-Control-Allow-Headers: Content-Type, Authorization",
    "  Content-Type: text/plain; charset=utf-8",
    "",
    "/.well-known/*",
    "  Access-Control-Allow-Origin: *",
    "  Access-Control-Allow-Methods: GET, HEAD, OPTIONS",
    "  Access-Control-Allow-Headers: Content-Type, Authorization",
    "",
    "/bridge/*",
    "  Access-Control-Allow-Origin: *",
    "  Access-Control-Allow-Methods: GET, HEAD, OPTIONS",
    "  Access-Control-Allow-Headers: Content-Type, Authorization",
    "",
    "/embed/*",
    "  Access-Control-Allow-Origin: *",
    "  Access-Control-Allow-Methods: GET, HEAD, OPTIONS",
    "  Access-Control-Allow-Headers: Content-Type, Authorization",
    "  Content-Type: application/javascript; charset=utf-8",
    "",
  ].join("\n");
}

async function runBuildNetwork(siteDir, hoconName) {
  const hoconPath = path.join(siteDir, hoconName);
  const manifestPath = path.join(siteDir, "agent-manifest.json");
  console.log(`\n[build-all] Compiling ${path.relative(ROOT, hoconPath)} ...`);
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [
      BUILD_NETWORK,
      hoconPath,
      "--manifest",
      manifestPath,
    ], { cwd: siteDir });
    if (stdout) process.stdout.write(stdout);
    if (stderr) process.stderr.write(stderr);
  } catch (error) {
    if (error.stdout) process.stdout.write(error.stdout);
    if (error.stderr) process.stderr.write(error.stderr);
    throw new Error(`build_network.mjs failed for ${hoconName} (exit ${error.code ?? 1})`);
  }
}

async function writeAgentCard(siteDir, vars) {
  const wellKnownDir = path.join(siteDir, ".well-known");
  await mkdir(wellKnownDir, { recursive: true });
  const card = {
    name: "Glassbox",
    description: "Open Agentic Web explorer, Stage 1 conformance checker, and Section 5 trust auditor with live federation graphing.",
    url: `${vars.GLASSBOX_ORIGIN}/`,
    version: "1.0.0",
    provider: {
      organization: "KittenLabs",
      url: "https://kittenlabs.dev",
    },
    capabilities: {
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: false,
    },
    defaultInputModes: ["text"],
    defaultOutputModes: ["text", "application/json"],
    skills: [
      {
        id: "inspect_site",
        name: "Inspect Agentic Website",
        description: "Fetch and parse agent-manifest.json, resolved network definitions, links.json, CORS headers, and discovery metadata.",
        tags: ["discovery", "manifest", "cors"],
      },
      {
        id: "run_conformance_audit",
        name: "Conformance and Trust Shield Audit",
        description: "Run all 21 Stage 1 file checks (S1-F1) plus 8 Section 3.2/5 trust checks (T1-T8) and generate a 0-100 Trust Score and remediation patches.",
        tags: ["conformance", "security", "trust"],
      },
      {
        id: "crawl_federation",
        name: "Federation Topology Crawl",
        description: "Crawl peer links across open agentic websites, detect cycles, and map multi-site collaboration graphs.",
        tags: ["federation", "graph", "cycles"],
      },
    ],
  };
  await writeFile(path.join(wellKnownDir, "agent-card.json"), `${JSON.stringify(card, null, 2)}\n`, "utf8");
}

async function writeSiteEnvConfig(siteDir, envName, vars) {
  const jsDir = path.join(siteDir, "js");
  await mkdir(jsDir, { recursive: true });
  const content = [
    "// Generated by scripts/build-all.mjs. Do not edit by hand.",
    `export const SITE_ENV = ${JSON.stringify({
      env: envName,
      glassboxOrigin: vars.GLASSBOX_ORIGIN,
      harborOrigin: vars.HARBOR_ORIGIN,
      vulnOrigin: vars.VULN_ORIGIN,
      presets: [
        {
          id: "glassbox",
          label: "Glassbox (Self)",
          badge: "clean",
          url: `${vars.GLASSBOX_ORIGIN}/`,
          description: "This studio itself: 3 agents, 5 grounded actions, partner link, and A2A agent card.",
        },
        {
          id: "harbor-hub",
          label: "HarborHub (Partner)",
          badge: "clean",
          url: `${vars.HARBOR_ORIGIN}/`,
          description: "Clean federated partner site sharing read-only marine berth tools via bridge.",
        },
        {
          id: "vuln-lab",
          label: "VulnLab (Red-Team)",
          badge: "vuln",
          url: `${vars.VULN_ORIGIN}/`,
          description: "Intentional security benchmark exposing 6 Stage 1 and Section 5 vulnerabilities.",
        },
      ],
      communityPresets: [
        {
          id: "wwaw",
          label: "worldwideagenticweb.org",
          tag: "Official · MCP",
          url: "https://worldwideagenticweb.org/",
        },
        {
          id: "harborlight",
          label: "Harborlight Library",
          tag: "Federated",
          url: "https://harborlight-2nu.pages.dev/",
        },
        {
          id: "petri",
          label: "Petri Bench",
          tag: "Auditor",
          url: "https://petri-agents.vercel.app/",
        },
        {
          id: "flightrights",
          label: "FlightRights Desk",
          tag: "Federated",
          url: "https://flightrights-desk.bedir-ai.workers.dev/",
        },
      ],
    }, null, 2)};`,
    "",
  ].join("\n");
  await writeFile(path.join(jsDir, "env-config.js"), content, "utf8");
}

async function main() {
  const envName = parseEnvArg(process.argv.slice(2));
  const vars = {
    ...ENVS[envName],
    HARBOR_NETWORK_URL: `${ENVS[envName].HARBOR_ORIGIN}/harbor_hub`,
    GLASSBOX_NETWORK_URL: `${ENVS[envName].GLASSBOX_ORIGIN}/glassbox_auditor`,
    VULN_NETWORK_URL: `${ENVS[envName].VULN_ORIGIN}/shady_deals`,
  };

  console.log(`[build-all] Building for env="${envName}"`);

  // 1. HarborHub
  const harborDir = path.join(ROOT, "sites", "harbor-hub");
  await copyRuntimeUnchanged(harborDir);
  await renderFile(path.join(harborDir, "agent-manifest.json.tpl"), path.join(harborDir, "agent-manifest.json"), vars);
  await renderFile(path.join(harborDir, "links.json.tpl"), path.join(harborDir, "links.json"), vars);
  await renderFile(path.join(harborDir, "harbor_hub.hocon.tpl"), path.join(harborDir, "harbor_hub.hocon"), vars);
  await writeFile(path.join(harborDir, "_headers"), corsHeadersText(), "utf8");
  await runBuildNetwork(harborDir, "harbor_hub.hocon");

  // 2. VulnLab (intentional security benchmark; does NOT use runtime or build_network.mjs)
  const vulnDir = path.join(ROOT, "sites", "vuln-lab");
  await renderFile(path.join(vulnDir, "links.json.tpl"), path.join(vulnDir, "links.json"), vars);
  await writeFile(path.join(vulnDir, "_headers"), corsHeadersText(), "utf8");

  // 3. Glassbox
  const glassboxDir = path.join(ROOT, "sites", "glassbox");
  await copyRuntimeUnchanged(glassboxDir);
  await renderFile(path.join(glassboxDir, "agent-manifest.json.tpl"), path.join(glassboxDir, "agent-manifest.json"), vars);
  await renderFile(path.join(glassboxDir, "links.json.tpl"), path.join(glassboxDir, "links.json"), vars);
  await renderFile(path.join(glassboxDir, "glassbox_auditor.hocon.tpl"), path.join(glassboxDir, "glassbox_auditor.hocon"), vars);
  await writeSiteEnvConfig(glassboxDir, envName, vars);
  await writeAgentCard(glassboxDir, vars);
  await writeFile(path.join(glassboxDir, "_headers"), corsHeadersText(), "utf8");
  await runBuildNetwork(glassboxDir, "glassbox_auditor.hocon");

  console.log(`\n[build-all] Done (${envName}).`);
}

main().catch((error) => {
  console.error(`[build-all] ERROR: ${error.message}`);
  process.exit(1);
});
