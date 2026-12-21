// Full live production E2E QA script across Glassbox, HarborHub, and VulnLab.
// Captures console errors, checks interactive flows, and saves verification PNGs to demo/qa/.

import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const QA_DIR = path.join(ROOT, "demo", "qa");
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const CDP_PORT = 9244;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.consoleErrors = [];
  }
  async open() {
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.method === "Runtime.exceptionThrown") {
        this.consoleErrors.push(m.params?.exceptionDetails?.text || "exceptionThrown");
      } else if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") {
        const text = (m.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        this.consoleErrors.push(text);
      }
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message || JSON.stringify(m.error)));
        else resolve(m.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`Eval error: ${r.exceptionDetails.text}`);
    return r.result?.value;
  }
  async shot(name) {
    const r = await this.send("Page.captureScreenshot", { format: "png" });
    await writeFile(path.join(QA_DIR, name), Buffer.from(r.data, "base64"));
  }
  close() { try { this.ws.close(); } catch {} }
}

async function waitForPage() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
      if (r.ok) {
        const list = await r.json();
        const p = list.find((t) => t.type === "page");
        if (p?.webSocketDebuggerUrl) return p.webSocketDebuggerUrl;
      }
    } catch {}
    await sleep(250);
  }
  throw new Error("CDP target timeout");
}

async function run() {
  await rm(QA_DIR, { recursive: true, force: true });
  await mkdir(QA_DIR, { recursive: true });
  const profileDir = path.join(os.tmpdir(), `glassbox-qa-${Date.now()}`);
  await mkdir(profileDir, { recursive: true });

  const edge = spawn(EDGE_PATH, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    `--remote-debugging-port=${CDP_PORT}`,
    "--window-size=1440,900",
    "--force-device-scale-factor=1",
    `--user-data-dir=${profileDir}`,
    "about:blank",
  ], { stdio: "ignore" });

  let cdp = null;
  try {
    cdp = new Cdp(await waitForPage());
    await cdp.open();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    // 1. Glassbox
    await cdp.send("Page.navigate", { url: "https://glassbox.kittenlabs.dev/" });
    await sleep(3000);
    const gbState = await cdp.eval(`({
      score: document.querySelector('#trust-score-val')?.textContent,
      grade: document.querySelector('#trust-grade-val')?.textContent,
      s1: document.querySelector('#s1-summary-val')?.textContent,
      threats: document.querySelector('#threat-summary-val')?.textContent,
      pill: document.querySelector('#verdict-pill')?.textContent,
      actionsText: document.querySelector('.ns-action-status')?.textContent?.trim() || '',
    })`);
    console.log("[qa] Glassbox initial:", JSON.stringify(gbState));

    // Community preset: worldwideagenticweb.org -> 100 A+, 21/21, MCP card
    await cdp.eval(`document.querySelector('[data-eco-url="https://worldwideagenticweb.org/"]')?.click()`);
    await sleep(3200);
    await cdp.eval(`document.querySelector('#verdict').scrollIntoView({ behavior: 'instant', block: 'start' })`);
    await sleep(400);
    const wwawState = await cdp.eval(`({
      host: document.querySelector('#verdict-host')?.textContent,
      score: document.querySelector('#trust-score-val')?.textContent,
      grade: document.querySelector('#trust-grade-val')?.textContent,
      s1: document.querySelector('#s1-summary-val')?.textContent,
      mcpCardTitle: document.querySelector('[data-node-id^="mcp:"] .arch-node-title')?.textContent || '',
    })`);
    console.log("[qa] WWAW ecosystem check:", JSON.stringify(wwawState));
    await cdp.shot("qa_wwaw.png");

    // VulnLab -> Fixes & Badge overlap check
    await cdp.eval(`document.querySelector('.scenario-card.vuln')?.click()`);
    await sleep(2200);
    await cdp.eval(`document.querySelector('#view-fixes-btn')?.click(); document.querySelector('#workspace').scrollIntoView({ behavior: 'instant', block: 'start' });`);
    await sleep(450);
    await cdp.eval(`document.querySelector('#publish-badge-btn')?.click()`);
    await sleep(500);
    const ledgerCount = await cdp.eval(`document.querySelectorAll('#attestation-ledger .ledger-row').length`);
    const patchOverlap = await cdp.eval(`(() => {
      const cols = document.querySelectorAll('.two-col > div');
      if (cols.length < 2) return null;
      const r0 = cols[0].getBoundingClientRect();
      const r1 = cols[1].getBoundingClientRect();
      const pre = cols[0].querySelector('pre');
      const pr = pre ? pre.getBoundingClientRect() : r0;
      return { col0Right: Math.round(r0.right), preRight: Math.round(pr.right), col1Left: Math.round(r1.left), overlaps: pr.right > r1.left + 1 };
    })()`);
    const widgetCheck = await cdp.eval(`({
      shadowText: document.querySelector('#live-badge-widget')?.shadowRoot?.textContent?.replace(/\\s+/g, ' ').trim() || '',
      embedCode: document.querySelector('#badge-embed-code')?.textContent?.trim() || '',
    })`);
    console.log("[qa] Fixes & Badge:", JSON.stringify({ ledgerCount, patchOverlap, widgetCheck }));
    await cdp.shot("qa_fixes_badge.png");

    // Assistant chat vs settings overlap check
    await cdp.eval(`document.querySelector('[data-fill-prompt]')?.click(); document.querySelector('#assistant').scrollIntoView({ behavior: 'instant', block: 'start' });`);
    await sleep(500);
    const chatSettingsCheck = await cdp.eval(`(() => {
      const chat = document.querySelector('[data-ns-slot="chat"]')?.getBoundingClientRect();
      const settings = document.querySelector('[data-ns-slot="settings"]')?.getBoundingClientRect();
      const inputVal = document.querySelector('#ns-input')?.value || '';
      return {
        chatBottom: chat ? Math.round(chat.bottom) : null,
        settingsTop: settings ? Math.round(settings.top) : null,
        overlaps: chat && settings ? chat.bottom > settings.top + 1 : null,
        inputVal,
      };
    })()`);
    console.log("[qa] Assistant layout:", JSON.stringify(chatSettingsCheck));
    await cdp.eval(`document.querySelector('[data-ns-slot="settings"]')?.scrollIntoView({ behavior: 'instant', block: 'center' })`);
    await sleep(400);
    await cdp.shot("qa_assistant.png");

    // Guided Demo check
    await cdp.eval(`document.querySelector('#guided-demo-btn')?.click()`);
    await sleep(4500);
    const compareText = await cdp.eval(`document.querySelector('#compare-output')?.innerText?.slice(0, 160) || ''`);
    console.log("[qa] Guided demo compare:", JSON.stringify(compareText));
    const gbErrors = [...cdp.consoleErrors];
    cdp.consoleErrors = [];

    // 2. HarborHub
    await cdp.send("Page.navigate", { url: "https://harbor-hub.kittenlabs.dev/" });
    await sleep(2200);
    await cdp.eval(`
      document.querySelector('#reserve-vessel').value = 'SV QA Check';
      document.querySelector('#reserve-skipper').value = 'Taylor Quinn';
      document.querySelector('#reserve-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    `);
    await sleep(400);
    const hbFeedback = await cdp.eval(`document.querySelector('#reserve-feedback')?.textContent?.trim() || ''`);
    console.log("[qa] HarborHub reservation:", JSON.stringify(hbFeedback));
    await cdp.shot("qa_harbor.png");
    const hbErrors = [...cdp.consoleErrors];
    cdp.consoleErrors = [];

    // 3. VulnLab
    await cdp.send("Page.navigate", { url: "https://vuln-lab.kittenlabs.dev/" });
    await sleep(1200);
    const vlCount = await cdp.eval(`document.querySelectorAll('.flaw').length`);
    console.log("[qa] VulnLab flaw cards:", vlCount);
    await cdp.shot("qa_vuln.png");
    const vlErrors = [...cdp.consoleErrors];

    console.log("[qa] Console errors:", JSON.stringify({ glassbox: gbErrors, harborHub: hbErrors, vulnLab: vlErrors }));
    if (patchOverlap?.overlaps || chatSettingsCheck?.overlaps || gbErrors.length || hbErrors.length || vlErrors.length || !wwawState.mcpCardTitle || !widgetCheck.shadowText.includes("Glassbox") || !widgetCheck.embedCode.includes("glassbox-badge")) {
      process.exitCode = 1;
    }
  } finally {
    if (cdp) cdp.close();
    try { edge.kill(); } catch {}
    await sleep(300);
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }
}

run().catch((err) => {
  console.error("[qa] ERROR:", err.message);
  process.exit(1);
});
