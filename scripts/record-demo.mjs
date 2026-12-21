// Records a genuine real-browser demo video (< 2 min, 1440x900 H.264/AAC MP4)
// of live https://glassbox.kittenlabs.dev/ using Edge CDP screenshots,
// msedge-tts voiceover (en-US-AvaMultilingualNeural), and ffmpeg.
// Zero AI-generated video imagery: every frame is real browser footage.

import { spawn, execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP_DIR = path.join(ROOT, "demo", "tmp");
const OUT_MP4 = path.join(ROOT, "demo", "glassbox-demo.mp4");
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const FFMPEG_PATH = "C:\\Users\\yefan\\.gemini\\antigravity\\scratch\\.tools\\ffmpeg\\node_modules\\ffmpeg-static\\ffmpeg.exe";
const TTS_ENTRY = "C:\\Users\\yefan\\.gemini\\antigravity\\scratch\\.tools\\tts\\node_modules\\msedge-tts\\dist\\index.js";
const TARGET_URL = "https://glassbox.kittenlabs.dev/";
const CDP_PORT = 9233;
const VIEW_W = 1440;
const VIEW_H = 900;

const SCENES = [
  {
    id: "01_intro",
    text: "Meet Glassbox: browser-native DevTools for the Open Agentic Web. Opening the live site runs a real self-audit straight over HTTPS and CORS, scoring 100 out of 100 with all 21 Stage 1 checks passing and zero security threats.",
  },
  {
    id: "02_topology",
    text: "Below the verdict, Glassbox renders a four-column architecture map from manifest to agents, grounded tools, and remote peers. Click any card to inspect its raw JSON definition, including irreversible actions marked as asking the visitor first.",
  },
  {
    id: "03_vulnlab",
    text: "Next, let us scan VulnLab, our live red-team benchmark hosted on its own domain. Glassbox instantly drops the score to zero F, flags all nine failing rules, and routes risky cross-column peer links along a clean bottom rail. Switching to Audit Checks pins prompt injection, open peer policy, wildcard sly data leaks, circular links, and a synthetic secret right at the top.",
  },
  {
    id: "04_fixes_compare",
    text: "In Fixes and Badge, every violation gets a copy-ready JSON patch plus a SHA-256 backed SVG Trust Badge you can publish to the session ledger. Switching to Compare puts HarborHub and VulnLab side by side: 100 A plus versus 0 F, with a clear rule-by-rule diff.",
  },
  {
    id: "05_partner_runtime",
    text: "HarborHub, our clean federated partner, passes Stage 1 and shares read-only tools across origins. Below the visual studio, Glassbox embeds the unmodified reference runtime with three agents and five grounded actions. Visitors keep full control, sending API keys straight from the browser to their chosen provider.",
  },
  {
    id: "06_wrap",
    text: "Everything runs client-side on static hosting with zero server keys. Both Glassbox and HarborHub pass the official Stage 1 conformance validator on live HTTPS URLs. Try Glassbox at glassbox dot kittenlabs dot dev.",
  },
];

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getAudioDuration(mp3Path) {
  try {
    await execFileAsync(FFMPEG_PATH, ["-i", mp3Path]);
  } catch (err) {
    const out = String(err.stderr || "");
    const match = out.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (match) {
      return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    }
  }
  throw new Error(`Could not determine duration for ${mp3Path}`);
}

async function synthesizeScenes() {
  const { MsEdgeTTS, OUTPUT_FORMAT } = await import(pathToFileURL(TTS_ENTRY).href);
  const results = [];
  for (const scene of SCENES) {
    const sceneDir = path.join(TMP_DIR, "audio", scene.id);
    await mkdir(sceneDir, { recursive: true });
    const tts = new MsEdgeTTS();
    await tts.setMetadata("en-US-AvaMultilingualNeural", OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    const { audioFilePath } = await tts.toFile(sceneDir, scene.text);
    const duration = await getAudioDuration(audioFilePath);
    results.push({ ...scene, audioPath: audioFilePath, duration: duration + 0.35 });
    console.log(`[tts] ${scene.id}: ${duration.toFixed(2)}s`);
  }
  const total = results.reduce((sum, s) => sum + s.duration, 0);
  console.log(`[tts] Total planned duration: ${total.toFixed(2)}s`);
  return results;
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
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

  async screenshot(outPath) {
    const res = await this.send("Page.captureScreenshot", { format: "png" });
    await writeFile(outPath, Buffer.from(res.data, "base64"));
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

async function encodeTimedFrames(sceneDir, frameSpecs, audioPath, totalDuration, outPath) {
  // frameSpecs: [{ filePath, weight }]
  const totalWeight = frameSpecs.reduce((s, f) => s + f.weight, 0);
  const concatLines = [];
  for (const spec of frameSpecs) {
    const dur = (totalDuration * spec.weight) / totalWeight;
    concatLines.push(`file '${spec.filePath.replace(/\\/g, "/")}'`);
    concatLines.push(`duration ${dur.toFixed(3)}`);
  }
  // ffmpeg concat demuxer requires repeating the final image path
  const last = frameSpecs[frameSpecs.length - 1];
  concatLines.push(`file '${last.filePath.replace(/\\/g, "/")}'`);

  const listPath = path.join(sceneDir, "frames.txt");
  await writeFile(listPath, `${concatLines.join("\n")}\n`, "utf8");

  await execFileAsync(FFMPEG_PATH, [
    "-y",
    "-f", "concat",
    "-safe", "0",
    "-i", listPath,
    "-i", audioPath,
    "-vf", `scale=${VIEW_W}:${VIEW_H}:flags=lanczos,format=yuv420p`,
    "-c:v", "libx264",
    "-preset", "medium",
    "-crf", "20",
    "-r", "30",
    "-c:a", "aac",
    "-b:a", "128k",
    "-ar", "44100",
    "-t", totalDuration.toFixed(3),
    "-movflags", "+faststart",
    outPath,
  ]);
}

async function run() {
  await rm(TMP_DIR, { recursive: true, force: true });
  await mkdir(path.join(TMP_DIR, "frames"), { recursive: true });
  await mkdir(path.join(TMP_DIR, "clips"), { recursive: true });
  await mkdir(path.dirname(OUT_MP4), { recursive: true });

  const scenes = await synthesizeScenes();
  const profileDir = path.join(os.tmpdir(), `glassbox-demo-edge-${Date.now()}`);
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

  const clipPaths = [];
  let cdp = null;

  try {
    const wsUrl = await waitForCdpTarget();
    cdp = new CdpClient(wsUrl);
    await cdp.open();
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: VIEW_W,
      height: VIEW_H,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const capture = async (name) => {
      const p = path.join(TMP_DIR, "frames", `${name}.png`);
      await cdp.screenshot(p);
      console.log(`[cdp] captured ${name}.png`);
      return p;
    };

    // Navigate to live production Glassbox
    await cdp.send("Page.navigate", { url: TARGET_URL });
    await sleep(3200);
    await cdp.eval(`window.scrollTo(0, 0)`);
    await sleep(400);

    // Scene 1: Intro & 100 A+ Self-Audit
    const s1a = await capture("s1_hero_verdict");
    await cdp.eval(`window.scrollTo(0, 120)`);
    await sleep(300);
    const s1b = await capture("s1_verdict_focus");
    const c1 = path.join(TMP_DIR, "clips", "01.mp4");
    await encodeTimedFrames(path.join(TMP_DIR, "clips"), [
      { filePath: s1a, weight: 0.65 },
      { filePath: s1b, weight: 0.35 },
    ], scenes[0].audioPath, scenes[0].duration, c1);
    clipPaths.push(c1);

    // Scene 2: 4-Column Swimlane Topology & Node Inspector
    await cdp.eval(`document.querySelector('#workspace').scrollIntoView({ behavior: 'instant', block: 'start' })`);
    await sleep(500);
    const s2a = await capture("s2_topology");
    await cdp.eval(`document.querySelector('[data-node-id="agent:glassbox_director"]')?.click()`);
    await sleep(350);
    await cdp.eval(`window.scrollBy(0, 220)`);
    await sleep(300);
    const s2b = await capture("s2_drawer_director");
    await cdp.eval(`document.querySelector('[data-node-id="tool:website_publish_trust_attestation"]')?.click()`);
    await sleep(350);
    const s2c = await capture("s2_drawer_irreversible");
    const c2 = path.join(TMP_DIR, "clips", "02.mp4");
    await encodeTimedFrames(path.join(TMP_DIR, "clips"), [
      { filePath: s2a, weight: 0.42 },
      { filePath: s2b, weight: 0.29 },
      { filePath: s2c, weight: 0.29 },
    ], scenes[1].audioPath, scenes[1].duration, c2);
    clipPaths.push(c2);

    // Scene 3: VulnLab Red-Team Scan
    await cdp.eval(`document.querySelector('#drawer-close')?.click(); window.scrollTo(0, 0);`);
    await sleep(300);
    await cdp.eval(`document.querySelector('.scenario-card.vuln')?.click()`);
    await sleep(2200);
    await cdp.eval(`document.querySelector('#verdict').scrollIntoView({ behavior: 'instant', block: 'start' })`);
    await sleep(400);
    const s3a = await capture("s3_vuln_verdict");
    await cdp.eval(`document.querySelector('#workspace').scrollIntoView({ behavior: 'instant', block: 'start' })`);
    await sleep(400);
    const s3b = await capture("s3_vuln_topology");
    await cdp.eval(`document.querySelector('[data-tab-btn="audit"]')?.click(); document.querySelector('#workspace').scrollIntoView({ behavior: 'instant', block: 'start' });`);
    await sleep(400);
    const s3c = await capture("s3_vuln_checks");
    const c3 = path.join(TMP_DIR, "clips", "03.mp4");
    await encodeTimedFrames(path.join(TMP_DIR, "clips"), [
      { filePath: s3a, weight: 0.34 },
      { filePath: s3b, weight: 0.33 },
      { filePath: s3c, weight: 0.33 },
    ], scenes[2].audioPath, scenes[2].duration, c3);
    clipPaths.push(c3);

    // Scene 4: Fixes, SHA-256 Badge & Side-by-Side Compare
    await cdp.eval(`document.querySelector('[data-tab-btn="badge"]')?.click(); document.querySelector('#workspace').scrollIntoView({ behavior: 'instant', block: 'start' });`);
    await sleep(500);
    const s4a = await capture("s4_fixes_badge");
    await cdp.eval(`document.querySelector('#publish-badge-btn')?.click()`);
    await sleep(500);
    const s4b = await capture("s4_published_attestation");
    await cdp.eval(`document.querySelector('#quick-compare-btn')?.click()`);
    await sleep(1800);
    await cdp.eval(`document.querySelector('#workspace').scrollIntoView({ behavior: 'instant', block: 'start' })`);
    await sleep(400);
    const s4c = await capture("s4_compare");
    const c4 = path.join(TMP_DIR, "clips", "04.mp4");
    await encodeTimedFrames(path.join(TMP_DIR, "clips"), [
      { filePath: s4a, weight: 0.32 },
      { filePath: s4b, weight: 0.28 },
      { filePath: s4c, weight: 0.40 },
    ], scenes[3].audioPath, scenes[3].duration, c4);
    clipPaths.push(c4);

    // Scene 5: Clean Partner HarborHub & BYOK Runtime
    await cdp.eval(`document.querySelectorAll('.scenario-card')[1]?.click();`);
    await sleep(1600);
    await cdp.eval(`document.querySelector('#verdict').scrollIntoView({ behavior: 'instant', block: 'start' })`);
    await sleep(300);
    const s5a = await capture("s5_harbor_verdict");
    await cdp.eval(`document.querySelector('#assistant').scrollIntoView({ behavior: 'instant', block: 'start' })`);
    await sleep(500);
    const s5b = await capture("s5_runtime_top");
    await cdp.eval(`document.querySelector('[data-ns-slot="settings"]')?.scrollIntoView({ behavior: 'instant', block: 'center' })`);
    await sleep(400);
    const s5c = await capture("s5_runtime_chat");
    const c5 = path.join(TMP_DIR, "clips", "05.mp4");
    await encodeTimedFrames(path.join(TMP_DIR, "clips"), [
      { filePath: s5a, weight: 0.34 },
      { filePath: s5b, weight: 0.36 },
      { filePath: s5c, weight: 0.30 },
    ], scenes[4].audioPath, scenes[4].duration, c5);
    clipPaths.push(c5);

    // Scene 6: Back to Glassbox 100 A+ Wrap
    await cdp.eval(`document.querySelectorAll('.scenario-card')[0]?.click(); document.querySelector('[data-tab-btn="topology"]')?.click(); window.scrollTo(0, 0);`);
    await sleep(1400);
    const s6a = await capture("s6_wrap");
    const c6 = path.join(TMP_DIR, "clips", "06.mp4");
    await encodeTimedFrames(path.join(TMP_DIR, "clips"), [
      { filePath: s6a, weight: 1 },
    ], scenes[5].audioPath, scenes[5].duration, c6);
    clipPaths.push(c6);

    // Concatenate all 6 clips
    const concatListPath = path.join(TMP_DIR, "clips.txt");
    await writeFile(
      concatListPath,
      `${clipPaths.map((p) => `file '${p.replace(/\\/g, "/")}'`).join("\n")}\n`,
      "utf8"
    );
    await execFileAsync(FFMPEG_PATH, [
      "-y",
      "-f", "concat",
      "-safe", "0",
      "-i", concatListPath,
      "-c", "copy",
      "-movflags", "+faststart",
      OUT_MP4,
    ]);

    const finalDur = await getAudioDuration(OUT_MP4);
    console.log(`\n[done] Wrote ${OUT_MP4} (duration: ${finalDur.toFixed(2)}s)`);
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
