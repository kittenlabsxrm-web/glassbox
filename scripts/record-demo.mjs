// Records a true continuous 30fps Stripe/Linear-style product reel (< 2 min, 1440x900 H.264/AAC)
// of live https://glassbox.kittenlabs.dev/ using Edge CDP Page.startScreencast, smooth pointer
// glides, click ripples, smooth scrolling, real typing, and understated lower-left captions.
// Zero static slideshow cuts, zero robotic TTS, zero AI-generated video imagery.

import { spawn, execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP_DIR = path.join(ROOT, "demo", "tmp");
const SC_DIR = path.join(TMP_DIR, "sc");
const OUT_MP4 = path.join(ROOT, "demo", "glassbox-demo.mp4");
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const FFMPEG_PATH = "C:\\Users\\yefan\\.gemini\\antigravity\\scratch\\.tools\\ffmpeg\\node_modules\\ffmpeg-static\\ffmpeg.exe";
const TARGET_URL = "https://glassbox.kittenlabs.dev/";
const CDP_PORT = 9239;
const VIEW_W = 1440;
const VIEW_H = 900;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CdpScreencast {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.frames = [];
    this.frameIndex = 0;
    this.recording = false;
    this.writeChain = Promise.resolve();
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.method === "Page.screencastFrame" && this.recording) {
        const ts = performance.now();
        const { data, sessionId } = msg.params || {};
        this.sendFireAndForget("Page.screencastFrameAck", { sessionId });
        if (data) {
          this.frameIndex += 1;
          const fileName = `f_${String(this.frameIndex).padStart(6, "0")}.png`;
          const filePath = path.join(SC_DIR, fileName);
          this.frames.push({ filePath, ts });
          this.writeChain = this.writeChain.then(() =>
            writeFile(filePath, Buffer.from(data, "base64"))
          );
        }
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  sendFireAndForget(method, params = {}) {
    try {
      this.ws.send(JSON.stringify({ id: this.nextId++, method, params }));
    } catch {}
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval failed: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async startRecording() {
    this.frames = [];
    this.frameIndex = 0;
    this.recording = true;
    await this.send("Page.startScreencast", {
      format: "png",
      maxWidth: VIEW_W,
      maxHeight: VIEW_H,
      everyNthFrame: 1,
    });
  }

  async stopRecording() {
    this.recording = false;
    try {
      await this.send("Page.stopScreencast");
    } catch {}
    await this.writeChain;
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

async function waitForCdpTarget() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const resp = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
      if (resp.ok) {
        const targets = await resp.json();
        const page = targets.find((t) => t.type === "page");
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
    } catch {}
    await sleep(250);
  }
  throw new Error("Edge CDP target did not become ready in time.");
}

const OVERLAY_SCRIPT = `(() => {
  if (window.__gbReel) return;
  const style = document.createElement("style");
  style.textContent = \`
    #gb-reel-cursor {
      position: fixed;
      left: 0;
      top: 0;
      width: 24px;
      height: 24px;
      z-index: 999999;
      pointer-events: none;
      transform: translate3d(720px, 420px, 0);
      filter: drop-shadow(0 2px 5px rgba(15, 23, 42, 0.35));
      will-change: transform;
    }
    .gb-reel-ripple {
      position: fixed;
      width: 26px;
      height: 26px;
      border-radius: 999px;
      border: 2.5px solid #2563eb;
      background: rgba(37, 99, 235, 0.16);
      z-index: 999998;
      pointer-events: none;
      transform: translate(-50%, -50%) scale(0.35);
      opacity: 0.95;
      transition: transform 0.38s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.38s ease;
    }
    #gb-reel-pill {
      position: fixed;
      left: 24px;
      bottom: 24px;
      z-index: 999997;
      pointer-events: none;
      display: inline-flex;
      align-items: center;
      gap: 12px;
      background: rgba(15, 23, 42, 0.92);
      backdrop-filter: blur(8px);
      color: #f8fafc;
      font: 600 20px/1.25 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
      letter-spacing: -0.015em;
      padding: 13px 22px;
      border-radius: 999px;
      box-shadow: 0 10px 28px rgba(15, 23, 42, 0.26);
      border: 1px solid rgba(255, 255, 255, 0.16);
      opacity: 0;
      transform: translateY(6px);
      transition: opacity 0.28s ease, transform 0.28s ease;
    }
    #gb-reel-pill.show {
      opacity: 1;
      transform: translateY(0);
    }
    #gb-reel-pill i {
      width: 11px;
      height: 11px;
      border-radius: 999px;
      background: #38bdf8;
      display: inline-block;
      flex-shrink: 0;
    }
  \`;
  document.head.appendChild(style);

  const cursor = document.createElement("div");
  cursor.id = "gb-reel-cursor";
  cursor.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M5 3L19 11.2L12.4 12.6L9.6 19.5L5 3Z" fill="#0f172a" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  document.body.appendChild(cursor);

  const pill = document.createElement("div");
  pill.id = "gb-reel-pill";
  pill.innerHTML = '<i></i><span id="gb-reel-pill-text"></span>';
  document.body.appendChild(pill);

  let cx = 720;
  let cy = 420;
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  function setCursor(x, y) {
    cx = x;
    cy = y;
    cursor.style.transform = \`translate3d(\${x.toFixed(1)}px, \${y.toFixed(1)}px, 0)\`;
  }

  window.__gbReel = {
    setPill(text) {
      const span = document.getElementById("gb-reel-pill-text");
      if (!text) {
        pill.classList.remove("show");
        return;
      }
      if (span) span.textContent = text;
      pill.classList.add("show");
    },
    async moveToXY(tx, ty, durationMs = 560) {
      const sx = cx;
      const sy = cy;
      const start = performance.now();
      return new Promise((resolve) => {
        const step = (now) => {
          const p = Math.min(1, (now - start) / durationMs);
          const e = ease(p);
          setCursor(sx + (tx - sx) * e, sy + (ty - sy) * e);
          if (p < 1) requestAnimationFrame(step);
          else resolve(true);
        };
        requestAnimationFrame(step);
      });
    },
    async moveTo(selector, durationMs = 580) {
      const el = document.querySelector(selector);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const tx = Math.max(8, Math.min(window.innerWidth - 20, r.left + r.width / 2));
      const ty = Math.max(8, Math.min(window.innerHeight - 20, r.top + r.height / 2));
      await this.moveToXY(tx, ty, durationMs);
      return true;
    },
    async ripple(x = cx, y = cy) {
      const ring = document.createElement("div");
      ring.className = "gb-reel-ripple";
      ring.style.left = \`\${x}px\`;
      ring.style.top = \`\${y}px\`;
      document.body.appendChild(ring);
      requestAnimationFrame(() => {
        ring.style.transform = "translate(-50%, -50%) scale(1.9)";
        ring.style.opacity = "0";
      });
      setTimeout(() => ring.remove(), 420);
    },
    async click(selector, durationMs = 560) {
      const el = document.querySelector(selector);
      if (!el) return false;
      await this.moveTo(selector, durationMs);
      await this.ripple(cx, cy);
      await new Promise((r) => setTimeout(r, 90));
      el.click();
      return true;
    },
    async smoothScrollTo(targetY, durationMs = 760) {
      const sy = window.scrollY;
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const ty = Math.max(0, Math.min(maxScroll, targetY));
      const start = performance.now();
      return new Promise((resolve) => {
        const step = (now) => {
          const p = Math.min(1, (now - start) / durationMs);
          const e = ease(p);
          window.scrollTo(0, sy + (ty - sy) * e);
          if (p < 1) requestAnimationFrame(step);
          else resolve(true);
        };
        requestAnimationFrame(step);
      });
    },
    async smoothScrollToEl(selector, offsetPx = 76, durationMs = 760) {
      const el = document.querySelector(selector);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      await this.smoothScrollTo(window.scrollY + r.top - offsetPx, durationMs);
      return true;
    },
    async typeText(selector, text, charMs = 24) {
      const el = document.querySelector(selector);
      if (!el) return false;
      await this.click(selector, 460);
      el.focus();
      el.value = "";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      for (const ch of text) {
        el.value += ch;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((r) => setTimeout(r, charMs));
      }
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    },
  };
  return true;
})()`;

async function getVideoDuration(mp4Path) {
  try {
    await execFileAsync(FFMPEG_PATH, ["-i", mp4Path]);
  } catch (err) {
    const out = String(err.stderr || "");
    const match = out.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (match) {
      return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    }
  }
  throw new Error(`Could not determine duration for ${mp4Path}`);
}

async function waitForSelectorText(cdp, selector, regexSource, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await cdp.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      return Boolean(el && new RegExp(${JSON.stringify(regexSource)}, "i").test(el.innerText || el.textContent || ""));
    })()`);
    if (ok) return true;
    await sleep(160);
  }
  return false;
}

async function run() {
  await rm(TMP_DIR, { recursive: true, force: true });
  await mkdir(SC_DIR, { recursive: true });
  await mkdir(path.dirname(OUT_MP4), { recursive: true });

  const profileDir = path.join(os.tmpdir(), `glassbox-reel-${Date.now()}`);
  await mkdir(profileDir, { recursive: true });

  const edge = spawn(EDGE_PATH, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    `--remote-debugging-port=${CDP_PORT}`,
    `--window-size=${VIEW_W},${VIEW_H}`,
    "--force-device-scale-factor=1",
    `--user-data-dir=${profileDir}`,
    "about:blank",
  ], { stdio: "ignore" });

  let cdp = null;
  try {
    const wsUrl = await waitForCdpTarget();
    cdp = new CdpScreencast(wsUrl);
    await cdp.open();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: VIEW_W,
      height: VIEW_H,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send("Page.navigate", { url: TARGET_URL });
    await waitForSelectorText(cdp, "#trust-score-val", "100", 12000);
    await sleep(500);
    await cdp.eval(OVERLAY_SCRIPT);

    console.log("[reel] Starting continuous CDP screencast...");
    await cdp.startRecording();
    const t0 = Date.now();

    // Keep compositor breathing smoothly during pauses by nudging nothing heavy
    const setPill = (text) => cdp.eval(`window.__gbReel.setPill(${JSON.stringify(text)})`);
    const moveTo = (sel, ms = 580) => cdp.eval(`window.__gbReel.moveTo(${JSON.stringify(sel)}, ${ms})`);
    const click = (sel, ms = 560) => cdp.eval(`window.__gbReel.click(${JSON.stringify(sel)}, ${ms})`);
    const scrollTo = (y, ms = 780) => cdp.eval(`window.__gbReel.smoothScrollTo(${y}, ${ms})`);
    const scrollEl = (sel, offset = 76, ms = 780) => cdp.eval(`window.__gbReel.smoothScrollToEl(${JSON.stringify(sel)}, ${offset}, ${ms})`);
    const typeText = (sel, text, charMs = 24) => cdp.eval(`window.__gbReel.typeText(${JSON.stringify(sel)}, ${JSON.stringify(text)}, ${charMs})`);

    // Act 1: Live Self-Audit & 4-Column Swimlane Map (~14s)
    await setPill("Live browser self-audit · 100 A+ (21/21 Stage 1)");
    await sleep(2200);
    await moveTo("#trust-score-val", 700);
    await sleep(900);
    await moveTo("#s1-summary-val", 520);
    await sleep(1100);
    await scrollEl("#workspace", 72, 950);
    await sleep(1100);
    await moveTo('[data-node-id="agent:glassbox_director"]', 650);
    await sleep(900);
    await moveTo('[data-node-id="tool:website_publish_trust_attestation"]', 700);
    await sleep(1300);

    // Act 2: Live Ecosystem Check -> worldwideagenticweb.org MCP (~18s)
    await scrollTo(0, 820);
    await setPill("Live ecosystem check: worldwideagenticweb.org (MCP)");
    await sleep(600);
    await click('[data-eco-url="https://worldwideagenticweb.org/"]', 620);
    await waitForSelectorText(cdp, "#verdict-host", "worldwideagenticweb", 12000);
    await sleep(900);
    await scrollEl("#verdict", 72, 760);
    await sleep(1500);
    await scrollEl("#workspace", 72, 700);
    await sleep(600);
    await click('[data-node-id^="mcp:"]', 620);
    await sleep(900);
    await scrollEl("#node-drawer", 220, 680);
    await sleep(2200);
    await click("#drawer-close", 520);
    await sleep(500);

    // Act 3: VulnLab Red-Team -> Audit Checks -> Unified .patch & <glassbox-badge> (~22s)
    await scrollTo(0, 760);
    await setPill("Red-team benchmark: VulnLab (6 planted flaws)");
    await sleep(500);
    await click(".scenario-card.vuln", 600);
    await waitForSelectorText(cdp, "#trust-score-val", "^0$", 10000);
    await sleep(1100);
    await scrollEl("#verdict", 72, 720);
    await sleep(1800);
    await scrollEl("#workspace", 72, 720);
    await sleep(2200);
    await click('[data-tab-btn="audit"]', 560);
    await sleep(2200);
    await setPill("Unified git apply .patch + live <glassbox-badge>");
    await click('[data-tab-btn="badge"]', 560);
    await sleep(900);
    await moveTo("#download-patch-btn", 620);
    await sleep(900);
    await click("#publish-badge-btn", 600);
    await sleep(1300);
    await moveTo("#live-badge-widget", 650);
    await sleep(1400);
    await moveTo("#copy-embed-btn", 500);
    await sleep(800);

    // Act 4: Consent Replay — Decline (0 calls) vs Live ActionBridge Approve vs Policy Gate (~24s)
    await setPill("Consent Replay: Decline vs. live ActionBridge call");
    await scrollEl("#workspace", 72, 680);
    await click('[data-tab-btn="replay"]', 560);
    await sleep(1100);
    await click("#replay-decline-btn", 620);
    await waitForSelectorText(cdp, "#replay-log", "DECLINED_BY_VISITOR", 6000);
    await sleep(2000);
    await setPill("Real cross-origin MessageChannel call to HarborHub");
    await click("#replay-approve-btn", 640);
    await waitForSelectorText(cdp, "#replay-log", "Pier A, Slip 04", 12000);
    await sleep(2000);
    await setPill("Pre-dispatch policy gate blocks unsafe VulnLab call");
    await click("#replay-block-btn", 660);
    await waitForSelectorText(cdp, "#replay-log", "BLOCKED_BEFORE_DISPATCH", 10000);
    await sleep(900);
    await scrollEl("#replay-log", 120, 820);
    await sleep(2800);

    // Act 5: Free-form 2-URL Compare + BYOK Runtime + Clean Wrap (~18s)
    await setPill("Free-form 2-URL Compare & JSON audit export");
    await scrollEl("#workspace", 72, 760);
    await click('[data-tab-btn="compare"]', 560);
    await sleep(700);
    await typeText("#compare-url-a", "https://worldwideagenticweb.org/", 22);
    await sleep(300);
    await click('#compare-form button[type="submit"]', 520);
    await waitForSelectorText(cdp, "#compare-output", "worldwideagenticweb", 10000);
    await sleep(2400);
    await setPill("Direct BYOK runtime · zero keys touch our server");
    await scrollEl("#assistant", 72, 920);
    await sleep(2200);
    await setPill("Glassbox · glassbox.kittenlabs.dev");
    await scrollTo(0, 860);
    await click(".scenario-card", 600);
    await waitForSelectorText(cdp, "#trust-score-val", "100", 8000);
    await sleep(2600);

    const wallSec = (Date.now() - t0) / 1000;
    await cdp.stopRecording();
    console.log(`[reel] Captured ${cdp.frames.length} screencast frames over ${wallSec.toFixed(1)}s`);

    if (cdp.frames.length < 30) {
      throw new Error(`Too few screencast frames captured (${cdp.frames.length}).`);
    }

    // Build variable-duration concat list from real wall-clock timestamps
    const concatLines = [];
    for (let i = 0; i < cdp.frames.length; i += 1) {
      const cur = cdp.frames[i];
      const next = cdp.frames[i + 1];
      const durSec = next
        ? Math.max(0.016, Math.min(8.0, (next.ts - cur.ts) / 1000))
        : 1.4;
      concatLines.push(`file '${cur.filePath.replace(/\\/g, "/")}'`);
      concatLines.push(`duration ${durSec.toFixed(4)}`);
    }
    const last = cdp.frames[cdp.frames.length - 1];
    concatLines.push(`file '${last.filePath.replace(/\\/g, "/")}'`);

    const listPath = path.join(TMP_DIR, "screencast.txt");
    await writeFile(listPath, `${concatLines.join("\n")}\n`, "utf8");

    console.log("[reel] Encoding 1440x900 30fps H.264/AAC MP4 with ffmpeg...");
    await execFileAsync(FFMPEG_PATH, [
      "-y",
      "-f", "concat",
      "-safe", "0",
      "-i", listPath,
      "-f", "lavfi",
      "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
      "-vf", `scale=${VIEW_W}:${VIEW_H}:flags=lanczos,fps=30,format=yuv420p`,
      "-c:v", "libx264",
      "-preset", "medium",
      "-crf", "19",
      "-pix_fmt", "yuv420p",
      "-c:a", "aac",
      "-b:a", "128k",
      "-shortest",
      "-movflags", "+faststart",
      OUT_MP4,
    ], { maxBuffer: 1024 * 1024 * 16 });

    const finalDur = await getVideoDuration(OUT_MP4);
    console.log(`[done] Wrote ${OUT_MP4} (duration: ${finalDur.toFixed(2)}s, frames: ${cdp.frames.length})`);
  } finally {
    if (cdp) cdp.close();
    try { edge.kill(); } catch {}
    await sleep(400);
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }
}

run().catch((err) => {
  console.error(`[record-demo] ERROR: ${err.message}`);
  process.exit(1);
});
