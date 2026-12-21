// Zero-dependency <glassbox-badge> Web Component for Open Agentic Websites.
// Runs Glassbox's Stage 1 + Section 5 audit straight from the visitor's browser
// and links back to the full interactive report on Glassbox.

import { SiteInspector, siteBaseUrl } from "../js/inspector.js";
import { auditInspection } from "../js/conformance-engine.js";
import { createAttestationReceipt } from "../js/badge-generator.js";

const BaseElement = typeof HTMLElement === "function" ? HTMLElement : class {};

function resolveGlassboxOrigin() {
  try {
    return new URL("../", import.meta.url).origin;
  } catch {
    return "https://glassbox.kittenlabs.dev";
  }
}

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function dotColor(score) {
  if (score >= 90) return "#10b981";
  if (score >= 70) return "#f59e0b";
  return "#f43f5e";
}

function badgeStyles(theme) {
  const isDark = theme === "dark";
  return `
    :host {
      display: inline-block;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
      line-height: 1;
    }
    .gb-pill {
      display: inline-flex;
      align-items: center;
      border-radius: 7px;
      overflow: hidden;
      text-decoration: none;
      font-size: 12px;
      border: 1px solid ${isDark ? "#334155" : "#cbd5e1"};
      background: ${isDark ? "#0f172a" : "#ffffff"};
      color: ${isDark ? "#e2e8f0" : "#0f172a"};
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
      transition: transform 0.12s ease, border-color 0.12s ease;
    }
    .gb-pill:hover {
      border-color: #2563eb;
      transform: translateY(-1px);
    }
    .gb-brand {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 9px;
      background: #0284c7;
      color: #ffffff;
      font-weight: 700;
      letter-spacing: -0.01em;
    }
    .gb-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .gb-meta {
      padding: 6px 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 600;
      white-space: nowrap;
    }
    .gb-err {
      color: ${isDark ? "#fca5a5" : "#dc2626"};
    }
  `;
}

export class GlassboxBadge extends BaseElement {
  static get observedAttributes() {
    return ["url", "theme", "manual"];
  }

  constructor() {
    super();
    this._glassboxOrigin = resolveGlassboxOrigin();
    this._shadow = typeof this.attachShadow === "function" ? this.attachShadow({ mode: "open" }) : null;
  }

  connectedCallback() {
    if (this.hasAttribute && this.hasAttribute("manual")) {
      if (!this._rendered) {
        this._renderMessage("Ready", "#94a3b8", this._targetUrl());
      }
      return;
    }
    this.refresh(this.getAttribute("url") || undefined);
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "theme" && this._lastAudit && this._lastReceipt) {
      this.setResult(this._lastAudit, this._lastReceipt);
      return;
    }
    if (name === "url" && !(this.hasAttribute && this.hasAttribute("manual"))) {
      this.refresh(newValue || undefined);
    }
  }

  _targetUrl(explicitUrl) {
    const raw = explicitUrl || (this.getAttribute && this.getAttribute("url")) || "";
    if (raw && String(raw).trim()) return String(raw).trim();
    if (typeof window !== "undefined" && window.location?.origin) {
      return `${window.location.origin}/`;
    }
    return `${this._glassboxOrigin}/`;
  }

  _reportHref(targetUrl) {
    return `${this._glassboxOrigin}/?url=${encodeURIComponent(targetUrl)}`;
  }

  _theme() {
    return this.getAttribute && this.getAttribute("theme") === "dark" ? "dark" : "light";
  }

  _renderMessage(text, color, targetUrl, isError = false) {
    if (!this._shadow) return;
    const href = this._reportHref(targetUrl);
    this._shadow.innerHTML = `
      <style>${badgeStyles(this._theme())}</style>
      <a class="gb-pill" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" title="Inspect on Glassbox">
        <span class="gb-brand"><span class="gb-dot" style="background:${escapeHtml(color)}"></span>Glassbox</span>
        <span class="gb-meta${isError ? " gb-err" : ""}">${escapeHtml(text)}</span>
      </a>
    `;
    this._rendered = true;
  }

  setResult(audit, receipt) {
    if (!audit) return;
    this._lastAudit = audit;
    this._lastReceipt = receipt || null;
    const s1 = audit.stage1Summary ? `${audit.stage1Summary.pass}/${audit.stage1Summary.total}` : (receipt?.stage1Pass || "?");
    const hash = receipt?.sha256 ? ` · #${receipt.sha256.slice(0, 8)}` : "";
    const text = `${audit.score}/100 (${audit.grade}) · S1 ${s1}${hash}`;
    this._renderMessage(text, dotColor(audit.score), audit.targetUrl || this._targetUrl());
  }

  async refresh(targetUrl) {
    let base;
    try {
      base = siteBaseUrl(this._targetUrl(targetUrl));
      const host = new URL(base).hostname.toLowerCase();
      if (host.endsWith(".invalid")) {
        this._renderMessage("Skipped .invalid host", "#94a3b8", base, true);
        return { ok: false, reason: "RFC 2606 .invalid host skipped." };
      }
    } catch (error) {
      this._renderMessage("Invalid URL", "#f43f5e", this._glassboxOrigin, true);
      return { ok: false, reason: error.message };
    }

    this._renderMessage("Auditing...", "#38bdf8", base);
    try {
      const inspection = await SiteInspector.inspect(base);
      if (!inspection.manifest?.ok) {
        this._renderMessage("Manifest unreachable", "#f43f5e", base, true);
        return { ok: false, reason: inspection.manifest?.error || `HTTP ${inspection.manifest?.status}` };
      }
      const audit = auditInspection(inspection);
      const receipt = await createAttestationReceipt(inspection, audit, "Live widget");
      this.setResult(audit, receipt);
      return { ok: true, audit, receipt };
    } catch (error) {
      this._renderMessage("CORS / network error", "#f43f5e", base, true);
      return { ok: false, reason: String(error?.message || error) };
    }
  }
}

if (typeof customElements !== "undefined" && !customElements.get("glassbox-badge")) {
  customElements.define("glassbox-badge", GlassboxBadge);
}
