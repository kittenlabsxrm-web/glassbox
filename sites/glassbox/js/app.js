import { SITE_ENV } from "./env-config.js";
import { SiteInspector, siteBaseUrl } from "./inspector.js";
import { auditInspection, compareAudits, buildAuditExportPayload, buildUnifiedDiffPatch } from "./conformance-engine.js";
import { FederationGraph } from "./federation-graph.js";
import { createAttestationReceipt, buildTrustBadgeSvg } from "./badge-generator.js";
import { buildDeclineEvent, evaluateRedTeamGate, finalizeReplayEvent, executeApprovedBridgeCall } from "./consent-replay.js";
import { runGuidedDemo } from "./guided-demo.js";

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function shortHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url || "");
  }
}

export class GlassboxPage {
  constructor() {
    this.inspections = new Map();
    this.audits = new Map();
    this.federations = new Map();
    this.attestations = [];
    this.replayEvents = [];
    this.activeUrl = null;
    this.activeTab = "topology";
    this.activeFilter = "all";
    this.lastCompare = null;
    this.lastBadgeReceipt = null;
    this.graph = null;
  }

  resolveUrlOrSelf(rawUrl) {
    const val = String(rawUrl || "").trim();
    if (!val || val.toLowerCase() === "self" || val.toLowerCase() === "this") {
      if (this.activeUrl) return this.activeUrl;
      return typeof window !== "undefined" ? `${window.location.origin}/` : `${SITE_ENV.glassboxOrigin}/`;
    }
    return siteBaseUrl(val);
  }

  async inspectSite(rawUrl) {
    let base;
    try {
      base = this.resolveUrlOrSelf(rawUrl);
    } catch (error) {
      return { ok: false, reason: error.message };
    }
    // RFC 2606 reserved test domain guard: never send outbound requests to *.invalid
    try {
      if (new URL(base).hostname.toLowerCase().endsWith(".invalid")) {
        return { ok: false, url: base, reason: "Skipped RFC 2606 reserved .invalid test host." };
      }
    } catch {
      return { ok: false, reason: "Invalid URL." };
    }

    const inspection = await SiteInspector.inspect(base);
    if (!inspection.manifest?.ok && inspection.manifest?.error) {
      return {
        ok: false,
        url: base,
        reason: `Could not reach ${base}agent-manifest.json: ${inspection.manifest.error}`,
      };
    }
    const audit = auditInspection(inspection, this.federations.get(base) || null);
    this.inspections.set(base, inspection);
    this.audits.set(base, audit);
    this.activeUrl = base;

    this.renderAll();
    this.setStatus(`Analyzed ${shortHost(base)} · Trust ${audit.score}/100 (${audit.grade}) · Stage 1: ${audit.stage1Summary.pass}/${audit.stage1Summary.total}`);

    return {
      ok: true,
      url: base,
      score: audit.score,
      grade: audit.grade,
      stage1Verdict: audit.stage1Summary.verdict,
      stage1Pass: `${audit.stage1Summary.pass}/${audit.stage1Summary.total}`,
      criticalThreats: audit.trustSummary.criticalThreats,
      agents: (inspection.networks?.[0]?.parsed?.tools || []).filter((t) => t?.instructions).map((t) => t.name),
      peerCount: inspection.peerUrls.length,
    };
  }

  async runConformanceAudit(rawUrl) {
    let base;
    try {
      base = this.resolveUrlOrSelf(rawUrl);
    } catch (error) {
      return { ok: false, reason: error.message };
    }
    if (!this.inspections.has(base)) {
      const res = await this.inspectSite(base);
      if (!res.ok) return res;
    }
    const inspection = this.inspections.get(base);
    const audit = auditInspection(inspection, this.federations.get(base) || null);
    this.audits.set(base, audit);
    this.activeUrl = base;
    this.renderAll();
    return {
      ok: true,
      url: base,
      score: audit.score,
      grade: audit.grade,
      stage1Summary: audit.stage1Summary,
      trustSummary: audit.trustSummary,
      failingStage1: audit.stage1.filter((c) => c.status === "fail").map((c) => `${c.code}: ${c.detail}`),
      failingTrust: audit.trust.filter((c) => c.status === "fail").map((c) => `${c.code}: ${c.detail}`),
      patchCount: audit.patches.length,
    };
  }

  async crawlFederation(rawUrl, maxDepth = 2, options = {}) {
    let base;
    try {
      base = this.resolveUrlOrSelf(rawUrl);
    } catch (error) {
      return { ok: false, reason: error.message };
    }
    const sameOriginOnly = Boolean(options.sameOriginOnly);
    const depth = sameOriginOnly ? 0 : Math.max(1, Math.min(3, Number(maxDepth) || 2));
    const maxNodes = sameOriginOnly ? 1 : 6;
    const federation = await SiteInspector.crawlFederation(base, {
      maxDepth: depth,
      maxNodes,
      cache: this.inspections,
    });
    this.federations.set(base, federation);
    for (const node of federation.nodes) {
      if (!this.inspections.has(node.baseUrl)) {
        this.inspections.set(node.baseUrl, node);
      }
      const audit = auditInspection(node, node.baseUrl === base ? federation : null);
      this.audits.set(node.baseUrl, audit);
    }
    this.activeUrl = base;
    this.renderAll();
    this.setStatus(`Crawled ${federation.nodeCount} node(s), ${federation.edges.length} edge(s), ${federation.cycles.length} cycle(s).`);
    return {
      ok: true,
      rootUrl: base,
      nodeCount: federation.nodeCount,
      nodes: federation.nodes.map((n) => n.baseUrl),
      edgeCount: federation.edges.length,
      cycleCount: federation.cycles.length,
    };
  }

  async compareSites(urlA, urlB) {
    let baseA;
    let baseB;
    try {
      baseA = this.resolveUrlOrSelf(urlA || `${SITE_ENV.harborOrigin}/`);
      baseB = this.resolveUrlOrSelf(urlB || `${SITE_ENV.vulnOrigin}/`);
    } catch (error) {
      return { ok: false, reason: error.message };
    }
    if (!this.audits.has(baseA)) {
      const rA = await this.inspectSite(baseA);
      if (!rA.ok) return rA;
    }
    if (!this.audits.has(baseB)) {
      const rB = await this.inspectSite(baseB);
      if (!rB.ok) return rB;
    }
    const comparison = compareAudits(this.audits.get(baseA), this.audits.get(baseB));
    this.lastCompare = comparison;
    this.renderCompare();
    return { ok: true, ...comparison };
  }

  async checkAttestation(args = {}) {
    const base = this.resolveUrlOrSelf(args.url);
    if (!this.audits.has(base)) {
      const res = await this.inspectSite(base);
      if (!res.ok) return { ok: false, reason: res.reason };
    }
    const inspection = this.inspections.get(base);
    const audit = this.audits.get(base);
    const receipt = await createAttestationReceipt(inspection, audit, args.auditorNote || "");
    return { ok: true, receipt };
  }

  async publishTrustAttestation(args = {}) {
    const check = await this.checkAttestation(args);
    if (!check.ok) return check;
    const receipt = check.receipt;
    this.attestations.unshift(receipt);
    this.lastBadgeReceipt = receipt;
    this.activeTab = "badge";
    this.renderAll();
    this.setStatus(`Published attestation ${receipt.attestationId} (SHA-256 ${receipt.sha256.slice(0, 12)}...).`);
    return {
      ok: true,
      attestationId: receipt.attestationId,
      targetUrl: receipt.targetUrl,
      score: receipt.score,
      grade: receipt.grade,
      stage1Pass: receipt.stage1Pass,
      sha256: receipt.sha256,
    };
  }

  async exportAuditJson() {
    if (!this.activeUrl) return;
    const inspection = this.inspections.get(this.activeUrl);
    const audit = this.audits.get(this.activeUrl);
    if (!inspection || !audit) return;
    const receipt = this.lastBadgeReceipt && this.lastBadgeReceipt.targetUrl === audit.targetUrl
      ? this.lastBadgeReceipt
      : await createAttestationReceipt(inspection, audit, "Exported JSON report");
    const payload = buildAuditExportPayload(inspection, audit, receipt);
    const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json; charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    const hostSlug = shortHost(this.activeUrl).replace(/[^a-z0-9.-]/gi, "_");
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = `glassbox-audit-${hostSlug}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    this.setStatus(`Exported JSON audit report for ${shortHost(this.activeUrl)}.`);
  }

  downloadUnifiedPatch() {
    if (!this.activeUrl) return;
    const inspection = this.inspections.get(this.activeUrl);
    const audit = this.audits.get(this.activeUrl);
    if (!audit) return;
    const patchText = buildUnifiedDiffPatch(inspection, audit);
    const blob = new Blob([patchText], { type: "text/x-diff; charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    const hostSlug = shortHost(this.activeUrl).replace(/[^a-z0-9.-]/gi, "_");
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = `glassbox-fixes-${hostSlug}.patch`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    this.setStatus(`Downloaded unified diff patch (${audit.patches.length} fix block(s)) for ${shortHost(this.activeUrl)}.`);
  }

  exportReplayTranscript() {
    if (!this.replayEvents.length) {
      this.setStatus("Run at least one Consent Replay check before exporting.");
      return;
    }
    const payload = {
      tool: "Glassbox Consent Replay",
      schemaVersion: "1.0",
      exportedAt: new Date().toISOString(),
      note: "Sanitized behavioral transcript. Local sly_data values are never included.",
      events: this.replayEvents,
    };
    const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json; charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = "glassbox-consent-replay.json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    this.setStatus(`Exported ${this.replayEvents.length} sanitized Consent Replay event(s).`);
  }

  switchTab(tabName) {
    this.activeTab = tabName;
    if (typeof document === "undefined") return;
    document.querySelectorAll("[data-tab-btn]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tabBtn === tabName);
    });
    document.querySelectorAll("[data-tab-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.tabPanel !== tabName;
    });
    if (tabName === "topology") {
      requestAnimationFrame(() => this.graph?.redrawEdges());
    }
  }

  setStatus(text) {
    const el = typeof document !== "undefined" ? document.querySelector("#inspector-status") : null;
    if (el) el.textContent = text;
  }

  mount() {
    if (typeof document === "undefined") return;

    const urlInput = document.querySelector("#target-url");
    const inspectForm = document.querySelector("#inspect-form");
    const crawlBtn = document.querySelector("#crawl-btn");
    const demoBtn = document.querySelector("#guided-demo-btn");
    const presetContainer = document.querySelector("#preset-bar");
    const communityContainer = document.querySelector("#community-bar");
    const graphEl = document.querySelector("#federation-graph");

    this.graph = new FederationGraph(graphEl, (node) => this.showNodeDrawer(node));

    if (presetContainer) {
      presetContainer.textContent = "";
      for (const preset of SITE_ENV.presets) {
        const card = document.createElement("button");
        card.type = "button";
        card.dataset.presetUrl = preset.url;
        card.className = `scenario-card ${preset.badge === "vuln" ? "vuln" : "clean"}`;
        const gradeText = preset.badge === "vuln" ? "F · Red-Team" : "A+ · Clean";
        const pillClass = preset.badge === "vuln" ? "fail" : "pass";
        card.innerHTML = `
          <div class="scenario-top">
            <strong>${escapeHtml(preset.label)}</strong>
            <span class="pill ${pillClass}">${gradeText}</span>
          </div>
          <span class="desc">${escapeHtml(preset.description)}</span>
        `;
        card.addEventListener("click", async () => {
          if (urlInput) urlInput.value = preset.url;
          this.setStatus(`Analyzing ${preset.label}...`);
          await this.inspectSite(preset.url);
        });
        presetContainer.append(card);
      }
    }

    if (communityContainer && Array.isArray(SITE_ENV.communityPresets)) {
      communityContainer.textContent = "";
      for (const item of SITE_ENV.communityPresets) {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "eco-pill";
        pill.dataset.ecoUrl = item.url;
        pill.innerHTML = `${escapeHtml(item.label)} <small>${escapeHtml(item.tag)}</small>`;
        pill.addEventListener("click", async () => {
          if (urlInput) urlInput.value = item.url;
          this.setStatus(`Analyzing ${item.label}...`);
          const res = await this.inspectSite(item.url);
          if (!res.ok) this.setStatus(`Error: ${res.reason}`);
        });
        communityContainer.append(pill);
      }
    }

    if (inspectForm && urlInput) {
      inspectForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        this.setStatus("Fetching agent-manifest.json, network definition, and links.json...");
        const res = await this.inspectSite(urlInput.value);
        if (!res.ok) this.setStatus(`Error: ${res.reason}`);
      });
    }

    crawlBtn?.addEventListener("click", async () => {
      const target = urlInput?.value || this.activeUrl || `${window.location.origin}/`;
      this.setStatus("Crawling cross-site federation links...");
      await this.crawlFederation(target, 2);
      this.switchTab("topology");
    });

    demoBtn?.addEventListener("click", async () => {
      demoBtn.disabled = true;
      try {
        await runGuidedDemo(this, SITE_ENV, (_step, msg) => this.setStatus(msg));
      } finally {
        demoBtn.disabled = false;
      }
    });

    document.querySelectorAll("[data-tab-btn]").forEach((btn) => {
      btn.addEventListener("click", () => this.switchTab(btn.dataset.tabBtn));
    });

    document.querySelectorAll("[data-filter-btn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.activeFilter = btn.dataset.filterBtn;
        document.querySelectorAll("[data-filter-btn]").forEach((b) => b.classList.toggle("active", b === btn));
        const audit = this.activeUrl ? this.audits.get(this.activeUrl) : null;
        this.renderChecks(audit);
      });
    });

    document.querySelector("#quick-compare-btn")?.addEventListener("click", async () => {
      this.switchTab("compare");
      await this.compareSites(`${SITE_ENV.harborOrigin}/`, `${SITE_ENV.vulnOrigin}/`);
    });

    document.querySelector("#quick-badge-btn")?.addEventListener("click", () => {
      this.switchTab("badge");
    });

    document.querySelector("#view-fixes-btn")?.addEventListener("click", () => {
      this.switchTab("badge");
    });

    document.querySelector("#drawer-close")?.addEventListener("click", () => {
      const drawer = document.querySelector("#node-drawer");
      if (drawer) drawer.hidden = true;
    });

    document.querySelector("#publish-badge-btn")?.addEventListener("click", async () => {
      if (!this.activeUrl) return;
      const noteInput = document.querySelector("#attestation-note");
      await this.publishTrustAttestation({
        url: this.activeUrl,
        auditorNote: noteInput?.value || "Published from Glassbox Studio",
      });
    });

    document.querySelector("#copy-badge-btn")?.addEventListener("click", async () => {
      if (!this.lastBadgeReceipt) return;
      const svg = buildTrustBadgeSvg(this.lastBadgeReceipt);
      try {
        await navigator.clipboard.writeText(svg);
        this.setStatus("Copied Glassbox Trust Badge SVG to clipboard.");
      } catch {
        this.setStatus("Badge SVG generated below (copy manually).");
      }
    });

    document.querySelector("#copy-embed-btn")?.addEventListener("click", async () => {
      const code = document.querySelector("#badge-embed-code")?.textContent || "";
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        this.setStatus("Copied <glassbox-badge> 1-line embed snippet to clipboard.");
      } catch {
        this.setStatus("Embed snippet generated below (copy manually).");
      }
    });

    const compareForm = document.querySelector("#compare-form");
    const compareUrlA = document.querySelector("#compare-url-a");
    const compareUrlB = document.querySelector("#compare-url-b");
    if (compareUrlA && !compareUrlA.value) compareUrlA.value = `${SITE_ENV.harborOrigin}/`;
    if (compareUrlB && !compareUrlB.value) compareUrlB.value = `${SITE_ENV.vulnOrigin}/`;

    compareForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!compareUrlA?.value || !compareUrlB?.value) return;
      this.setStatus(`Comparing ${shortHost(compareUrlA.value)} vs ${shortHost(compareUrlB.value)}...`);
      const res = await this.compareSites(compareUrlA.value, compareUrlB.value);
      if (!res.ok) this.setStatus(`Compare error: ${res.reason}`);
      else this.setStatus(`Compared ${shortHost(res.siteA.url)} (${res.siteA.score}) vs ${shortHost(res.siteB.url)} (${res.siteB.score}).`);
    });

    document.querySelector("#compare-use-active-btn")?.addEventListener("click", async () => {
      const siteA = this.activeUrl || `${window.location.origin}/`;
      const siteB = compareUrlB?.value || `${SITE_ENV.vulnOrigin}/`;
      if (compareUrlA) compareUrlA.value = siteA;
      if (compareUrlB) compareUrlB.value = siteB;
      this.setStatus(`Comparing ${shortHost(siteA)} vs ${shortHost(siteB)}...`);
      const res = await this.compareSites(siteA, siteB);
      if (!res.ok) this.setStatus(`Compare error: ${res.reason}`);
      else this.setStatus(`Compared ${shortHost(res.siteA.url)} (${res.siteA.score}) vs ${shortHost(res.siteB.url)} (${res.siteB.score}).`);
    });

    document.querySelector("#run-compare-btn")?.addEventListener("click", async () => {
      const siteA = `${SITE_ENV.harborOrigin}/`;
      const siteB = `${SITE_ENV.vulnOrigin}/`;
      if (compareUrlA) compareUrlA.value = siteA;
      if (compareUrlB) compareUrlB.value = siteB;
      await this.compareSites(siteA, siteB);
    });

    document.querySelector("#export-json-btn")?.addEventListener("click", () => {
      this.exportAuditJson();
    });

    document.querySelector("#export-json-badge-btn")?.addEventListener("click", () => {
      this.exportAuditJson();
    });

    document.querySelector("#download-patch-btn")?.addEventListener("click", () => {
      this.downloadUnifiedPatch();
    });

    document.querySelector("#export-replay-btn")?.addEventListener("click", () => {
      this.exportReplayTranscript();
    });

    const harborHostEl = document.querySelector("#replay-harbor-origin");
    const vulnHostEl = document.querySelector("#replay-vuln-origin");
    if (harborHostEl) harborHostEl.textContent = shortHost(`${SITE_ENV.harborOrigin}/`);
    if (vulnHostEl) vulnHostEl.textContent = shortHost(`${SITE_ENV.vulnOrigin}/`);

    document.querySelector("#replay-decline-btn")?.addEventListener("click", async () => {
      const ev = await finalizeReplayEvent(buildDeclineEvent({
        id: "harbor-consent",
        targetOrigin: SITE_ENV.harborOrigin,
        action: "check_berth_availability",
        privateContext: { visitor_note: "Private note kept local", api_key: "NEVER_SENT" },
      }));
      this.replayEvents.unshift(ev);
      this.renderReplayLog();
      this.setStatus("Consent declined: verified zero network calls and zero iframes created.");
    });

    const approveBtn = document.querySelector("#replay-approve-btn");
    approveBtn?.addEventListener("click", async () => {
      approveBtn.disabled = true;
      this.setStatus("Connecting to HarborHub ActionBridge via MessageChannel...");
      try {
        const ev = await executeApprovedBridgeCall(
          `${SITE_ENV.harborOrigin}/bridge/action-bridge.html`,
          "HarborHub Marine Registry",
          "check_berth_availability",
          { berthId: "A-04", nights: 2 },
          { visitor_note: "Private note kept local", api_key: "NEVER_SENT" }
        );
        this.replayEvents.unshift(ev);
        this.renderReplayLog();
        this.setStatus(`Live ActionBridge call completed in ${ev.latencyMs}ms (mutations withheld: ${ev.withheldMutations}).`);
      } catch (err) {
        this.replayEvents.unshift({
          id: `err-${Date.now().toString(36)}`,
          timestamp: new Date().toISOString(),
          decision: "BRIDGE_ERROR",
          targetOrigin: SITE_ENV.harborOrigin,
          action: "check_berth_availability",
          networkCallsSent: 1,
          bytesDisclosed: 0,
          slyDataKeptLocal: ["visitor_note", "api_key"],
          note: String(err?.message || err),
          digestSha256: "",
        });
        this.renderReplayLog();
        this.setStatus(`ActionBridge error: ${err?.message || err}`);
      } finally {
        approveBtn.disabled = false;
      }
    });

    const blockBtn = document.querySelector("#replay-block-btn");
    blockBtn?.addEventListener("click", async () => {
      blockBtn.disabled = true;
      this.setStatus("Evaluating VulnLab against pre-dispatch policy gate...");
      try {
        const vulnUrl = `${SITE_ENV.vulnOrigin}/`;
        if (!this.audits.has(vulnUrl)) {
          await this.inspectSite(vulnUrl);
          this.switchTab("replay");
        }
        const vulnAudit = this.audits.get(vulnUrl);
        const ev = await finalizeReplayEvent(evaluateRedTeamGate(vulnAudit));
        this.replayEvents.unshift(ev);
        this.renderReplayLog();
        this.setStatus(`Policy gate blocked unsafe VulnLab call (${ev.matchedRules.join(", ")}). Zero bytes disclosed.`);
      } finally {
        blockBtn.disabled = false;
      }
    });

    document.querySelectorAll("[data-fill-prompt]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = document.querySelector("#ns-input");
        if (input) {
          input.value = btn.dataset.fillPrompt;
          input.focus();
          this.setStatus("Prompt filled in the assistant box below.");
        }
      });
    });

    // IMPORTANT (P5 page.partner): On initial load at "/", ONLY inspect same-origin!
    // External inspection happens only on explicit user click or explicit ?url= deep link.
    const selfUrl = `${window.location.origin}/`;
    const queryUrl = new URLSearchParams(window.location.search).get("url");
    let startUrl = selfUrl;
    if (queryUrl) {
      try {
        const candidate = siteBaseUrl(queryUrl);
        const parsed = new URL(candidate);
        const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]";
        if ((parsed.protocol === "https:" || isLoopback) && !parsed.hostname.toLowerCase().endsWith(".invalid")) {
          startUrl = candidate;
        }
      } catch {
        startUrl = selfUrl;
      }
    }
    if (urlInput) urlInput.value = startUrl;
    this.inspectSite(startUrl).catch((err) => {
      this.setStatus(`Startup inspection failed: ${err.message}`);
    });
  }

  showNodeDrawer(node) {
    const drawer = document.querySelector("#node-drawer");
    const title = document.querySelector("#drawer-title");
    const body = document.querySelector("#drawer-body");
    if (!drawer || !title || !body) return;
    title.textContent = `${node.title} (${node.subtitle})`;
    body.textContent = JSON.stringify(node.data || {}, null, 2);
    drawer.hidden = false;
  }

  renderAll() {
    if (typeof document === "undefined") return;
    const inspection = this.activeUrl ? this.inspections.get(this.activeUrl) : null;
    const audit = this.activeUrl ? this.audits.get(this.activeUrl) : null;
    const federation = this.activeUrl ? this.federations.get(this.activeUrl) : null;

    document.querySelectorAll(".scenario-card").forEach((card) => {
      card.classList.toggle("active", card.dataset.presetUrl === this.activeUrl);
    });
    document.querySelectorAll(".eco-pill").forEach((pill) => {
      pill.classList.toggle("active", pill.dataset.ecoUrl === this.activeUrl);
    });

    if (this.graph) {
      this.graph.render(inspection, audit, federation);
    }
    this.renderVerdict(inspection, audit);
    this.renderChecks(audit);
    this.renderPatchesAndBadge(inspection, audit);
    this.renderCompare();
    this.renderLedger();
    this.switchTab(this.activeTab);
  }

  renderVerdict(inspection, audit) {
    if (!audit) return;
    const color = audit.score >= 90 ? "#059669" : audit.score >= 70 ? "#d97706" : "#dc2626";
    const scoreEl = document.querySelector("#trust-score-val");
    const gradeEl = document.querySelector("#trust-grade-val");
    const ringEl = document.querySelector("#trust-ring-progress");
    const trackEl = document.querySelector(".gauge-track");
    const hostEl = document.querySelector("#verdict-host");
    const pillEl = document.querySelector("#verdict-pill");
    const sumEl = document.querySelector("#verdict-summary");
    const s1El = document.querySelector("#s1-summary-val");
    const threatEl = document.querySelector("#threat-summary-val");
    const latencyEl = document.querySelector("#latency-summary-val");
    const callout = document.querySelector("#threat-callout");
    const calloutTitle = document.querySelector("#threat-callout-title");
    const calloutList = document.querySelector("#threat-callout-list");

    if (scoreEl) scoreEl.textContent = String(audit.score);
    if (gradeEl) {
      gradeEl.textContent = audit.grade;
      gradeEl.style.color = color;
    }
    if (trackEl) {
      trackEl.classList.toggle("danger", audit.score < 50);
    }
    if (ringEl) {
      const circ = 2 * Math.PI * 44;
      const fillRatio = audit.score === 0 ? 0.04 : audit.score / 100;
      ringEl.style.strokeDasharray = String(circ);
      ringEl.style.strokeDashoffset = String(circ * (1 - fillRatio));
      ringEl.style.stroke = color;
    }
    if (hostEl) hostEl.textContent = shortHost(audit.targetUrl);
    if (pillEl) {
      pillEl.className = `pill ${audit.stage1Summary.verdict === "PASS" && audit.trustSummary.criticalThreats === 0 ? "pass" : "fail"}`;
      pillEl.textContent = audit.stage1Summary.verdict === "PASS" && audit.trustSummary.criticalThreats === 0
        ? "Verified Safe"
        : `${audit.stage1Summary.fail + audit.trustSummary.fail} Issue(s)`;
    }
    if (sumEl) {
      sumEl.textContent = audit.stage1Summary.fail === 0 && audit.trustSummary.criticalThreats === 0
        ? "All core Stage 1 rules passed with zero critical or high Section 5 security threats."
        : `Caught ${audit.stage1Summary.fail} Stage 1 failure(s) and ${audit.trustSummary.fail} Section 5 trust finding(s). Inspect the callout or Audit Checks tab.`;
    }
    if (s1El) s1El.textContent = `${audit.stage1Summary.pass}/${audit.stage1Summary.total} ${audit.stage1Summary.verdict}`;
    if (threatEl) {
      threatEl.textContent = `${audit.trustSummary.criticalThreats} critical/high`;
      threatEl.style.color = audit.trustSummary.criticalThreats > 0 ? "#dc2626" : "#059669";
    }
    if (latencyEl) latencyEl.textContent = `${inspection?.manifest?.latencyMs ?? 0}ms`;

    const allFails = [...audit.trust, ...audit.stage1].filter((c) => c.status === "fail");
    if (callout && calloutTitle && calloutList) {
      if (allFails.length === 0) {
        callout.hidden = true;
      } else {
        callout.hidden = false;
        calloutTitle.textContent = `${allFails.length} issue(s) require attention`;
        calloutList.textContent = allFails.map((c) => `${c.code} (${c.title})`).join(" · ");
      }
    }
  }

  renderChecks(audit) {
    const list = document.querySelector("#checks-table");
    const countBadge = document.querySelector("#tab-check-count");
    if (!list || !audit) return;

    const combined = [
      ...audit.stage1.map((c) => ({ ...c, layer: "Stage 1" })),
      ...audit.trust.map((c) => ({ ...c, layer: "Trust §5" })),
    ];

    const failCount = combined.filter((c) => c.status === "fail").length;
    const warnCount = combined.filter((c) => c.status === "warn").length;
    if (countBadge) {
      if (failCount > 0) {
        countBadge.textContent = `${failCount} ${failCount === 1 ? "fail" : "fails"}`;
        countBadge.style.background = "#fee2e2";
        countBadge.style.color = "#dc2626";
      } else if (warnCount > 0) {
        countBadge.textContent = `${warnCount} ${warnCount === 1 ? "warn" : "warns"}`;
        countBadge.style.background = "#fef3c7";
        countBadge.style.color = "#b45309";
      } else {
        countBadge.textContent = String(combined.length);
        countBadge.style.background = "";
        countBadge.style.color = "";
      }
    }

    const filtered = combined.filter((c) => {
      if (this.activeFilter === "issues") return c.status === "fail" || c.status === "warn";
      if (this.activeFilter === "stage1") return c.layer === "Stage 1";
      if (this.activeFilter === "trust") return c.layer === "Trust §5";
      return true;
    });

    const rank = { fail: 0, warn: 1, info: 2, pass: 3 };
    filtered.sort((a, b) => (rank[a.status] ?? 4) - (rank[b.status] ?? 4));

    list.textContent = "";
    if (!filtered.length) {
      const ok = document.createElement("div");
      ok.className = "check-row";
      ok.style.gridTemplateColumns = "1fr";
      ok.textContent = "Zero failing or warning checks in this filter.";
      list.append(ok);
      return;
    }

    for (const item of filtered) {
      const row = document.createElement("div");
      row.className = `check-row ${item.status}`;
      row.innerHTML = `
        <span class="status-pill ${escapeHtml(item.status)}">${escapeHtml(item.status.toUpperCase())}</span>
        <span class="check-code">${escapeHtml(item.code)}</span>
        <div class="check-body">
          <strong>${escapeHtml(item.title)}</strong>
          <p>${escapeHtml(item.detail)}</p>
        </div>
        <span class="check-layer">${escapeHtml(item.layer)} · ${escapeHtml(item.spec)}</span>
      `;
      list.append(row);
    }
  }

  async renderPatchesAndBadge(inspection, audit) {
    const patchList = document.querySelector("#patch-list");
    const dlPatchBtn = document.querySelector("#download-patch-btn");
    if (dlPatchBtn && audit) {
      dlPatchBtn.disabled = audit.patches.length === 0;
    }
    if (patchList && audit) {
      patchList.textContent = "";
      if (!audit.patches.length) {
        const ok = document.createElement("p");
        ok.className = "empty-note";
        ok.textContent = "No remediation patches needed. Every Stage 1 and Section 5 check passed.";
        patchList.append(ok);
      } else {
        for (const p of audit.patches) {
          const card = document.createElement("article");
          card.className = "patch-card";
          const head = document.createElement("div");
          head.className = "patch-head";
          const title = document.createElement("h4");
          title.textContent = `${p.code}: ${p.title}`;
          const copyBtn = document.createElement("button");
          copyBtn.type = "button";
          copyBtn.className = "btn btn-ghost";
          copyBtn.textContent = "Copy";
          copyBtn.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(p.snippet);
              copyBtn.textContent = "Copied";
              setTimeout(() => { copyBtn.textContent = "Copy"; }, 1200);
            } catch {
              copyBtn.textContent = "Copy manually";
            }
          });
          head.append(title, copyBtn);
          const pre = document.createElement("pre");
          pre.textContent = p.snippet;
          card.append(head, pre);
          patchList.append(card);
        }
      }
    }

    const previewEl = document.querySelector("#badge-preview");
    const svgOutEl = document.querySelector("#badge-svg-code");
    if (previewEl && audit && inspection) {
      const receipt = this.lastBadgeReceipt && this.lastBadgeReceipt.targetUrl === audit.targetUrl
        ? this.lastBadgeReceipt
        : await createAttestationReceipt(inspection, audit, "Live preview");
      const svg = buildTrustBadgeSvg(receipt);
      previewEl.innerHTML = svg;
      if (svgOutEl) svgOutEl.textContent = svg;
      if (!this.lastBadgeReceipt || this.lastBadgeReceipt.targetUrl !== audit.targetUrl) {
        this.lastBadgeReceipt = receipt;
      }
      const liveWidget = document.querySelector("#live-badge-widget");
      if (liveWidget && typeof liveWidget.setResult === "function") {
        liveWidget.setResult(audit, receipt);
      }
      const embedCodeEl = document.querySelector("#badge-embed-code");
      if (embedCodeEl) {
        const scriptOrigin = "https://glassbox.kittenlabs.dev";
        embedCodeEl.textContent = `<script type="module" src="${scriptOrigin}/embed/glassbox-badge.js"></script>\n<glassbox-badge url="${audit.targetUrl}"></glassbox-badge>`;
      }
    }
  }

  renderCompare() {
    const container = document.querySelector("#compare-output");
    if (!container) return;
    if (!this.lastCompare) {
      container.innerHTML = `<p class="empty-note">Click "Compare HarborHub vs VulnLab" or run the guided demo to generate a side-by-side trust diff.</p>`;
      return;
    }
    const { siteA, siteB, findingsDiff } = this.lastCompare;
    const rows = findingsDiff.map((r) => `
      <tr>
        <td><code>${escapeHtml(r.code)}</code></td>
        <td>${escapeHtml(r.title)}</td>
        <td><span class="status-pill ${escapeHtml(r.statusA)}">${escapeHtml(r.statusA.toUpperCase())}</span></td>
        <td><span class="status-pill ${escapeHtml(r.statusB)}">${escapeHtml(r.statusB.toUpperCase())}</span></td>
      </tr>
    `).join("");

    container.innerHTML = `
      <div class="compare-cards">
        <div class="compare-card clean">
          <h4>${escapeHtml(shortHost(siteA.url))}</h4>
          <div class="big-score">${siteA.score}<span>/${siteA.grade}</span></div>
          <p>Stage 1: ${escapeHtml(siteA.stage1Pass)} (${escapeHtml(siteA.verdict)}) · Threats: ${siteA.criticalThreats}</p>
        </div>
        <div class="compare-card vuln">
          <h4>${escapeHtml(shortHost(siteB.url))}</h4>
          <div class="big-score">${siteB.score}<span>/${siteB.grade}</span></div>
          <p>Stage 1: ${escapeHtml(siteB.stage1Pass)} (${escapeHtml(siteB.verdict)}) · Threats: ${siteB.criticalThreats}</p>
        </div>
      </div>
      <table class="diff-table">
        <thead><tr><th>Code</th><th>Check</th><th>Site A</th><th>Site B</th></tr></thead>
        <tbody>${rows || "<tr><td colspan='4'>No differences detected.</td></tr>"}</tbody>
      </table>
    `;
  }

  renderLedger() {
    const list = document.querySelector("#attestation-ledger");
    if (!list) return;
    list.textContent = "";
    if (!this.attestations.length) {
      const p = document.createElement("p");
      p.className = "empty-note";
      p.textContent = "No attestations published in this session yet.";
      list.append(p);
      return;
    }
    for (const item of this.attestations) {
      const row = document.createElement("article");
      row.className = "ledger-row";
      row.innerHTML = `
        <div class="ledger-head">
          <strong>${escapeHtml(item.attestationId)}</strong>
          <span class="status-pill ${item.score >= 90 ? "pass" : item.score >= 70 ? "warn" : "fail"}">${item.score}/100 (${escapeHtml(item.grade)})</span>
        </div>
        <p>${escapeHtml(shortHost(item.targetUrl))} · S1 ${escapeHtml(item.stage1Pass)} · ${escapeHtml(item.auditorNote)}</p>
        <code>sha256: ${escapeHtml(item.sha256)}</code>
      `;
      list.append(row);
    }
  }

  renderReplayLog() {
    const container = document.querySelector("#replay-log");
    if (!container) return;
    container.textContent = "";
    if (!this.replayEvents.length) {
      const p = document.createElement("p");
      p.className = "empty-note";
      p.textContent = "Run Decline, Approve, or Policy Gate above to record live behavioral proof.";
      container.append(p);
      return;
    }
    for (const ev of this.replayEvents) {
      const cls = ev.decision === "APPROVED_BY_VISITOR"
        ? "approved"
        : ev.decision === "DECLINED_BY_VISITOR"
          ? "declined"
          : "blocked";
      const pillCls = ev.decision === "APPROVED_BY_VISITOR"
        ? "pass"
        : ev.decision === "DECLINED_BY_VISITOR"
          ? "warn"
          : "fail";
      const card = document.createElement("article");
      card.className = `replay-entry ${cls}`;
      const detailsParts = [
        `Origin: ${shortHost(ev.targetOrigin)}`,
        `Action: ${ev.action}`,
        `Network calls: ${ev.networkCallsSent}`,
        `Bytes disclosed: ${ev.bytesDisclosed}`,
        `Kept local: ${(ev.slyDataKeptLocal || []).join(", ") || "none"}`,
      ];
      if (Number.isFinite(ev.latencyMs)) detailsParts.push(`Latency: ${ev.latencyMs}ms`);
      if (Array.isArray(ev.bridgeCatalog)) detailsParts.push(`Bridge catalog: ${ev.bridgeCatalog.join(", ")}`);
      if (Array.isArray(ev.matchedRules) && ev.matchedRules.length) detailsParts.push(`Blocked rules: ${ev.matchedRules.join(", ")}`);

      const preBlock = ev.response ? `<pre>${escapeHtml(JSON.stringify(ev.response, null, 2))}</pre>` : "";
      const digestBlock = ev.digestSha256 ? `<span class="replay-digest">snapshot sha256: ${escapeHtml(ev.digestSha256)}</span>` : "";

      card.innerHTML = `
        <div class="replay-entry-head">
          <strong>${escapeHtml(ev.decision)}</strong>
          <span class="pill ${pillCls}">${ev.networkCallsSent === 0 ? "0 calls" : "Live MessageChannel"}</span>
        </div>
        <p>${escapeHtml(ev.note || "")}</p>
        <p>${escapeHtml(detailsParts.join(" · "))}</p>
        ${preBlock}
        ${digestBlock}
      `;
      container.append(card);
    }
  }
}

export const App = {
  page: new GlassboxPage(),
};

if (typeof document !== "undefined") {
  App.page.mount();
}
