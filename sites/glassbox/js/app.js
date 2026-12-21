import { SITE_ENV } from "./env-config.js";
import { SiteInspector, siteBaseUrl } from "./inspector.js";
import { auditInspection, compareAudits } from "./conformance-engine.js";
import { FederationGraph } from "./federation-graph.js";
import { createAttestationReceipt, buildTrustBadgeSvg } from "./badge-generator.js";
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
    this.activeUrl = null;
    this.activeTab = "audit";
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
    this.setStatus(`Inspected ${shortHost(base)} | Trust ${audit.score}/100 (${audit.grade}) | Stage 1: ${audit.stage1Summary.pass}/${audit.stage1Summary.total}`);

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
    const base = this.resolveUrlOrSelf(rawUrl);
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

  async crawlFederation(rawUrl, maxDepth = 2) {
    let base;
    try {
      base = this.resolveUrlOrSelf(rawUrl);
    } catch (error) {
      return { ok: false, reason: error.message };
    }
    const depth = Math.max(1, Math.min(3, Number(maxDepth) || 2));
    const federation = await SiteInspector.crawlFederation(base, {
      maxDepth: depth,
      maxNodes: 6,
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

  switchTab(tabName) {
    this.activeTab = tabName;
    if (typeof document === "undefined") return;
    document.querySelectorAll("[data-tab-btn]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tabBtn === tabName);
    });
    document.querySelectorAll("[data-tab-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.tabPanel !== tabName;
    });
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
    const zoomInBtn = document.querySelector("#zoom-in");
    const zoomOutBtn = document.querySelector("#zoom-out");
    const zoomResetBtn = document.querySelector("#zoom-reset");
    const presetContainer = document.querySelector("#preset-bar");
    const graphEl = document.querySelector("#federation-graph");

    this.graph = new FederationGraph(graphEl, (node) => this.showNodeDrawer(node));

    if (presetContainer) {
      presetContainer.textContent = "";
      for (const preset of SITE_ENV.presets) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `preset-pill ${preset.badge === "vuln" ? "vuln" : "clean"}`;
        btn.textContent = preset.label;
        btn.title = preset.description;
        btn.addEventListener("click", async () => {
          if (urlInput) urlInput.value = preset.url;
          this.setStatus(`Inspecting ${preset.label}...`);
          await this.inspectSite(preset.url);
        });
        presetContainer.append(btn);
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

    if (crawlBtn) {
      crawlBtn.addEventListener("click", async () => {
        const target = urlInput?.value || this.activeUrl || `${window.location.origin}/`;
        this.setStatus("Crawling cross-site federation links...");
        await this.crawlFederation(target, 2);
      });
    }

    if (demoBtn) {
      demoBtn.addEventListener("click", async () => {
        demoBtn.disabled = true;
        try {
          await runGuidedDemo(this, SITE_ENV, (_step, msg) => this.setStatus(msg));
        } finally {
          demoBtn.disabled = false;
        }
      });
    }

    zoomInBtn?.addEventListener("click", () => this.graph?.zoom(1.18));
    zoomOutBtn?.addEventListener("click", () => this.graph?.zoom(0.84));
    zoomResetBtn?.addEventListener("click", () => this.graph?.resetView());

    document.querySelectorAll("[data-tab-btn]").forEach((btn) => {
      btn.addEventListener("click", () => this.switchTab(btn.dataset.tabBtn));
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

    document.querySelector("#run-compare-btn")?.addEventListener("click", async () => {
      await this.compareSites(`${SITE_ENV.harborOrigin}/`, `${SITE_ENV.vulnOrigin}/`);
    });

    // IMPORTANT (P5 page.partner): On initial load, ONLY inspect same-origin!
    const selfUrl = `${window.location.origin}/`;
    if (urlInput) urlInput.value = selfUrl;
    this.inspectSite(selfUrl).catch((err) => {
      this.setStatus(`Startup self-inspection failed: ${err.message}`);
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

    if (this.graph) {
      this.graph.render(inspection, audit, federation);
    }
    this.renderScorecard(inspection, audit);
    this.renderPatchesAndBadge(inspection, audit);
    this.renderCompare();
    this.renderLedger();
    this.switchTab(this.activeTab);
  }

  renderScorecard(inspection, audit) {
    const scoreEl = document.querySelector("#trust-score-val");
    const gradeEl = document.querySelector("#trust-grade-val");
    const ringEl = document.querySelector("#trust-ring-progress");
    const s1El = document.querySelector("#s1-summary-val");
    const threatEl = document.querySelector("#threat-summary-val");
    const latencyEl = document.querySelector("#latency-summary-val");
    const s1List = document.querySelector("#stage1-list");
    const trustList = document.querySelector("#trust-list");

    if (!audit) return;

    const color = audit.score >= 90 ? "#10b981" : audit.score >= 70 ? "#f59e0b" : "#f43f5e";
    if (scoreEl) scoreEl.textContent = String(audit.score);
    if (gradeEl) {
      gradeEl.textContent = audit.grade;
      gradeEl.style.color = color;
    }
    if (ringEl) {
      const circ = 2 * Math.PI * 44;
      ringEl.style.strokeDasharray = String(circ);
      ringEl.style.strokeDashoffset = String(circ * (1 - audit.score / 100));
      ringEl.style.stroke = color;
    }
    if (s1El) s1El.textContent = `${audit.stage1Summary.pass}/${audit.stage1Summary.total} ${audit.stage1Summary.verdict}`;
    if (threatEl) {
      threatEl.textContent = `${audit.trustSummary.criticalThreats} critical/high`;
      threatEl.style.color = audit.trustSummary.criticalThreats > 0 ? "#fb7185" : "#6ee7b7";
    }
    if (latencyEl) latencyEl.textContent = `${inspection?.manifest?.latencyMs ?? 0}ms`;

    const fillList = (container, items) => {
      if (!container) return;
      container.textContent = "";
      for (const item of items) {
        const row = document.createElement("div");
        row.className = `check-row ${item.status}`;
        const badge = document.createElement("span");
        badge.className = `status-pill ${item.status}`;
        badge.textContent = item.status.toUpperCase();
        const body = document.createElement("div");
        body.className = "check-body";
        const head = document.createElement("div");
        head.className = "check-head";
        head.innerHTML = `<span class="check-code">${escapeHtml(item.code)}</span> <strong>${escapeHtml(item.title)}</strong> <span class="check-spec">${escapeHtml(item.spec)}</span>`;
        const desc = document.createElement("p");
        desc.textContent = item.detail;
        body.append(head, desc);
        row.append(badge, body);
        container.append(row);
      }
    };

    fillList(s1List, audit.stage1);
    fillList(trustList, audit.trust);
  }

  async renderPatchesAndBadge(inspection, audit) {
    const patchList = document.querySelector("#patch-list");
    if (patchList && audit) {
      patchList.textContent = "";
      if (!audit.patches.length) {
        const ok = document.createElement("p");
        ok.className = "empty-note";
        ok.textContent = "Zero remediation patches needed. This site passed all Stage 1 and Section 5 security checks.";
        patchList.append(ok);
      } else {
        for (const p of audit.patches) {
          const card = document.createElement("article");
          card.className = "patch-card";
          const title = document.createElement("h4");
          title.textContent = `${p.code}: ${p.title}`;
          const pre = document.createElement("pre");
          pre.textContent = p.snippet;
          card.append(title, pre);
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
    }
  }

  renderCompare() {
    const container = document.querySelector("#compare-output");
    if (!container) return;
    if (!this.lastCompare) {
      container.innerHTML = `<p class="empty-note">Click "Compare HarborHub vs VulnLab" or run the Guided Demo to inspect a side-by-side trust diff.</p>`;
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
      p.textContent = "No attestations published in this session yet. Use the Badge tab or ask the Glassbox assistant to publish one (irreversible confirmation required).";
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
}

export const App = {
  page: new GlassboxPage(),
};

if (typeof document !== "undefined") {
  App.page.mount();
}
