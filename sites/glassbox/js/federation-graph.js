// Interactive 4-column HTML + SVG Swimlane Architecture Map for Open Agentic Websites.
// Adjacent-column edges use smooth cubic Beziers; skip-column edges route cleanly
// along a bottom bus rail so zero lines ever slice behind intermediate cards.

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  if (parent) parent.appendChild(node);
  return node;
}

function shortHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url || "").slice(0, 32);
  }
}

export class FederationGraph {
  constructor(container, onSelect) {
    this.container = container;
    this.onSelect = onSelect;
    this.selectedId = null;
    this.edges = [];
    this.nodeMeta = new Map();
    this.canvasEl = null;
    this.svgEl = null;
    this.nodeEls = new Map();
    this.resizeObserver = null;
    this.rafPending = false;
  }

  zoom() {
    // Swimlane layout adapts responsively; keep method for API compatibility.
  }

  resetView() {
    this.scheduleRedraw();
  }

  scheduleRedraw() {
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      this.redrawEdges();
    });
  }

  render(inspection, audit, federation = null) {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.container.textContent = "";
    this.nodeEls.clear();
    this.nodeMeta.clear();
    this.edges = [];

    if (!inspection) {
      const empty = document.createElement("div");
      empty.className = "swimlane-empty";
      empty.textContent = "Enter an Open Agentic Website URL above or choose a scenario card to map its architecture.";
      this.container.append(empty);
      return;
    }

    const net = inspection.networks?.[0]?.parsed || null;
    const tools = Array.isArray(net?.tools) ? net.tools : [];
    const agents = tools.filter((t) => typeof t?.instructions === "string");
    const toolboxes = tools.filter((t) => !t?.instructions);
    const frontName = inspection.manifest?.parsed?.networks?.[0]?.front_man;
    const actionNames = Array.isArray(inspection.manifest?.parsed?.actions?.agentTools)
      ? inspection.manifest.parsed.actions.agentTools
      : [];
    const peers = inspection.peerUrls || [];

    const hasInjection = Boolean(audit?.trust?.some((c) => c.code === "T1" && c.status === "fail"));
    const hasOpenPolicy = Boolean(audit?.trust?.some((c) => c.code === "T2" && c.status === "fail"));
    const hasSlyLeak = Boolean(audit?.trust?.some((c) => c.code === "T3" && c.status === "fail"));

    const canvas = document.createElement("div");
    canvas.className = "swimlane-canvas";
    this.canvasEl = canvas;

    const svg = svgEl("svg", { class: "swimlane-lines", "aria-hidden": "true" }, canvas);
    this.svgEl = svg;

    const grid = document.createElement("div");
    grid.className = "swimlane-grid";
    canvas.append(grid);

    const makeLane = (title, countText) => {
      const lane = document.createElement("div");
      lane.className = "swimlane-col";
      const head = document.createElement("div");
      head.className = "swimlane-head";
      const h = document.createElement("span");
      h.textContent = title;
      const c = document.createElement("span");
      c.className = "lane-count";
      c.textContent = countText;
      head.append(h, c);
      const list = document.createElement("div");
      list.className = "swimlane-nodes";
      lane.append(head, list);
      grid.append(lane);
      return list;
    };

    const makeCard = (list, col, opts) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = `arch-node ${opts.variant || "default"}${this.selectedId === opts.id ? " selected" : ""}`;
      card.dataset.nodeId = opts.id;
      card.title = opts.title;

      const eyebrow = document.createElement("div");
      eyebrow.className = "arch-node-eyebrow";
      const roleSpan = document.createElement("span");
      roleSpan.className = "arch-node-role";
      roleSpan.textContent = opts.role || "";
      eyebrow.append(roleSpan);

      if (opts.pill) {
        const pill = document.createElement("span");
        pill.className = `node-pill ${opts.pillClass || "neutral"}`;
        pill.textContent = opts.pill;
        eyebrow.append(pill);
      }

      const title = document.createElement("strong");
      title.className = "arch-node-title";
      title.textContent = opts.title;
      title.title = opts.title;

      const sub = document.createElement("span");
      sub.className = "arch-node-sub";
      sub.textContent = opts.subtitle;

      card.append(eyebrow, title, sub);

      if (opts.meta) {
        const meta = document.createElement("span");
        meta.className = "arch-node-meta";
        meta.textContent = opts.meta;
        card.append(meta);
      }

      card.addEventListener("click", () => {
        this.selectedId = opts.id;
        this.container.querySelectorAll(".arch-node.selected").forEach((el) => el.classList.remove("selected"));
        card.classList.add("selected");
        if (this.onSelect) {
          this.onSelect({ key: opts.id, title: opts.title, subtitle: opts.subtitle, data: opts.data });
        }
      });

      list.append(card);
      this.nodeEls.set(opts.id, card);
      this.nodeMeta.set(opts.id, { col });
    };

    // Column 1: Manifest & Discovery
    const hasLinks = Boolean(inspection.links?.ok && inspection.links?.parsed);
    const col1Count = hasLinks ? 2 : 1;
    const colManifest = makeLane("1. Manifest", `${col1Count} file${col1Count === 1 ? "" : "s"}`);
    const corsOk = Boolean(inspection.manifest?.cors || inspection.manifest?.corsVerifiedByBrowser);
    const policyMode = inspection.manifest?.parsed?.peer_policy?.mode || "closed";
    makeCard(colManifest, 0, {
      id: "manifest",
      role: "Entry",
      title: "agent-manifest.json",
      subtitle: shortHost(inspection.baseUrl),
      meta: `CORS: ${corsOk ? "OK" : "Missing"} · policy: ${policyMode}`,
      pill: hasOpenPolicy ? "T2 Open" : corsOk ? "Public" : "No CORS",
      pillClass: hasOpenPolicy || !corsOk ? "fail" : "pass",
      variant: hasOpenPolicy || !corsOk ? "danger" : "manifest",
      data: inspection.manifest?.parsed || {},
    });

    if (hasLinks) {
      makeCard(colManifest, 0, {
        id: "links",
        role: "Peers",
        title: "links.json",
        subtitle: "Cross-site peer index",
        meta: `${peers.filter((p) => p.source.startsWith("links.json")).length} peer link(s)`,
        pill: "Discovery",
        pillClass: "info",
        variant: "manifest",
        data: inspection.links.parsed,
      });
    }

    // Column 2: Agents
    const colAgents = makeLane("2. Agents", `${agents.length} node${agents.length === 1 ? "" : "s"}`);
    if (!agents.length) {
      const note = document.createElement("div");
      note.className = "lane-empty";
      note.textContent = "No agent definitions found.";
      colAgents.append(note);
    } else {
      agents.forEach((agent) => {
        const isFront = agent.name === frontName;
        const flagged = isFront && (hasInjection || hasSlyLeak);
        const pillText = flagged
          ? (hasInjection ? "T1 Injection" : "T3 sly_data")
          : isFront
            ? "Front"
            : "Specialist";
        makeCard(colAgents, 1, {
          id: `agent:${agent.name}`,
          role: isFront ? "Orchestrator" : "Agent",
          title: agent.name,
          subtitle: isFront ? "Entry point" : "Delegated specialist",
          meta: `${(Array.isArray(agent.tools) ? agent.tools : []).length} tool link(s)`,
          pill: pillText,
          pillClass: flagged ? "fail" : isFront ? "info" : "pass",
          variant: flagged ? "danger" : isFront ? "front" : "specialist",
          data: agent,
        });
        if (isFront) {
          this.edges.push({ from: "manifest", to: `agent:${agent.name}`, kind: "ok" });
        }
      });
    }

    // Column 3: Tools & Actions (website actions, toolboxes, inline MCP endpoints)
    const uniqueToolRefs = new Set([
      ...actionNames.map((n) => `website_${n}`),
      ...toolboxes.map((t) => t.name),
    ]);
    const mcpByUrl = new Map();
    for (const agent of agents) {
      for (const ref of Array.isArray(agent.tools) ? agent.tools : []) {
        if (typeof ref === "string" && !/^https?:\/\//i.test(ref) && !agents.some((a) => a.name === ref)) {
          uniqueToolRefs.add(ref);
        } else if (typeof ref === "object" && ref !== null && typeof ref.url === "string" && ref.url.trim()) {
          const mcpUrl = ref.url.trim();
          const prev = mcpByUrl.get(mcpUrl);
          const refTools = Array.isArray(ref.tools) ? ref.tools : [];
          if (!prev) {
            mcpByUrl.set(mcpUrl, { url: mcpUrl, tools: Array.from(new Set(refTools)) });
          } else {
            for (const tn of refTools) {
              if (!prev.tools.includes(tn)) prev.tools.push(tn);
            }
          }
        }
      }
    }
    const toolArray = Array.from(uniqueToolRefs);
    const mcpArray = Array.from(mcpByUrl.values());
    const col3Count = toolArray.length + mcpArray.length;
    const colTools = makeLane("3. Tools & Actions", `${col3Count} item${col3Count === 1 ? "" : "s"}`);
    if (!col3Count) {
      const note = document.createElement("div");
      note.className = "lane-empty";
      note.textContent = "No grounded tools declared.";
      colTools.append(note);
    } else {
      toolArray.forEach((tName) => {
        const cleanName = tName.replace(/^website_/, "");
        const isDangling = tName !== "render_cruse"
          && !actionNames.includes(cleanName)
          && !toolboxes.some((tb) => tb.name === tName);
        const isIrreversible = /publish|reserve|charge|delete|cancel|book/i.test(tName);
        makeCard(colTools, 2, {
          id: `tool:${tName}`,
          role: isDangling ? "Error" : "Action",
          title: cleanName,
          subtitle: isDangling ? "Unresolved reference" : isIrreversible ? "Irreversible action" : "Read-only action",
          pill: isDangling ? "N8 Missing" : isIrreversible ? "Asks first" : "Read",
          pillClass: isDangling ? "fail" : isIrreversible ? "warn" : "pass",
          variant: isDangling ? "danger" : isIrreversible ? "warn" : "tool",
          data: { name: tName, action: cleanName, unresolved: isDangling, irreversible: isIrreversible },
        });
      });
      mcpArray.forEach((mcp) => {
        const insecure = /^http:\/\//i.test(mcp.url) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(mcp.url);
        let pathname = "/";
        try {
          pathname = new URL(mcp.url).pathname || "/";
        } catch {
          pathname = mcp.url;
        }
        makeCard(colTools, 2, {
          id: `mcp:${mcp.url}`,
          role: "MCP",
          title: mcp.tools.length ? mcp.tools.join(", ") : shortHost(mcp.url),
          subtitle: `${shortHost(mcp.url)} (MCP endpoint)`,
          meta: pathname,
          pill: insecure ? "N9 HTTP" : "MCP",
          pillClass: insecure ? "fail" : "info",
          variant: insecure ? "danger" : "tool",
          data: { url: mcp.url, tools: mcp.tools },
        });
      });
    }

    // Column 4: Federated Peers
    const colPeers = makeLane("4. Peers", `${peers.length} link${peers.length === 1 ? "" : "s"}`);
    if (!peers.length) {
      const note = document.createElement("div");
      note.className = "lane-empty";
      note.textContent = "No outbound peer links (isolated node).";
      colPeers.append(note);
    } else {
      peers.forEach((peer) => {
        const insecure = /^http:\/\//i.test(peer.url) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(peer.url);
        let isCycle = false;
        try {
          isCycle = new URL(peer.url).origin === inspection.origin;
        } catch {
          isCycle = false;
        }
        makeCard(colPeers, 3, {
          id: `peer:${peer.url}`,
          role: "Remote",
          title: peer.label && peer.label !== peer.url ? peer.label : shortHost(peer.url),
          subtitle: shortHost(peer.url),
          meta: peer.source,
          pill: isCycle ? "T4 Cycle" : insecure ? "N9 HTTP" : "HTTPS",
          pillClass: isCycle || insecure ? "fail" : "info",
          variant: isCycle || insecure ? "danger" : "peer",
          data: peer,
        });
      });
    }

    // Wire edges from agents -> specialists, tools, MCP endpoints, peers
    for (const agent of agents) {
      const fromId = `agent:${agent.name}`;
      for (const ref of Array.isArray(agent.tools) ? agent.tools : []) {
        if (typeof ref === "object" && ref !== null && typeof ref.url === "string" && ref.url.trim()) {
          const mcpUrl = ref.url.trim();
          const insecure = /^http:\/\//i.test(mcpUrl) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(mcpUrl);
          this.edges.push({ from: fromId, to: `mcp:${mcpUrl}`, kind: insecure ? "danger" : "ok", dashed: false });
          continue;
        }
        if (typeof ref !== "string") continue;
        if (/^https?:\/\//i.test(ref)) {
          const insecure = /^http:\/\//i.test(ref) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(ref);
          let isCycle = false;
          try {
            isCycle = new URL(ref).origin === inspection.origin;
          } catch {
            isCycle = false;
          }
          this.edges.push({ from: fromId, to: `peer:${ref}`, kind: insecure || isCycle ? "danger" : "peer", dashed: true });
        } else if (agents.some((a) => a.name === ref)) {
          this.edges.push({ from: fromId, to: `agent:${ref}`, kind: "agent" });
        } else {
          const cleanName = ref.replace(/^website_/, "");
          const isDangling = !actionNames.includes(cleanName) && !toolboxes.some((tb) => tb.name === ref);
          const isIrrev = /publish|reserve|charge|delete|cancel|book/i.test(ref);
          this.edges.push({
            from: fromId,
            to: `tool:${ref}`,
            kind: isDangling ? "danger" : isIrrev ? "warn" : "ok",
            dashed: isDangling,
          });
        }
      }
    }

    // Wire links.json -> peers declared in links.json
    if (this.nodeEls.has("links")) {
      for (const peer of peers) {
        if (peer.source.startsWith("links.json")) {
          const insecure = /^http:\/\//i.test(peer.url) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(peer.url);
          let isCycle = false;
          try {
            isCycle = new URL(peer.url).origin === inspection.origin;
          } catch {
            isCycle = false;
          }
          this.edges.push({ from: "links", to: `peer:${peer.url}`, kind: insecure || isCycle ? "danger" : "peer", dashed: true });
        }
      }
    }

    this.container.append(canvas);
    this.scheduleRedraw();

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.scheduleRedraw());
      this.resizeObserver.observe(canvas);
    }
  }

  redrawEdges() {
    if (!this.canvasEl || !this.svgEl) return;
    const box = this.canvasEl.getBoundingClientRect();
    if (box.width < 10 || box.height < 10) return;

    this.svgEl.textContent = "";
    this.svgEl.setAttribute("viewBox", `0 0 ${Math.round(box.width)} ${Math.round(box.height)}`);
    this.svgEl.setAttribute("width", String(Math.round(box.width)));
    this.svgEl.setAttribute("height", String(Math.round(box.height)));

    const defs = svgEl("defs", {}, this.svgEl);
    const colors = {
      ok: "#10b981",
      agent: "#2563eb",
      peer: "#0284c7",
      warn: "#d97706",
      danger: "#dc2626",
    };

    for (const [key, color] of Object.entries(colors)) {
      const marker = svgEl("marker", {
        id: `sw-arrow-${key}`,
        viewBox: "0 0 10 10",
        refX: "8",
        refY: "5",
        markerWidth: "5.5",
        markerHeight: "5.5",
        orient: "auto",
      }, defs);
      svgEl("path", { d: "M 0 1.2 L 10 5 L 0 8.8 z", fill: color }, marker);
    }

    let busIndex = 0;

    for (const edge of this.edges) {
      const fromEl = this.nodeEls.get(edge.from);
      const toEl = this.nodeEls.get(edge.to);
      if (!fromEl || !toEl) continue;

      const fromCol = this.nodeMeta.get(edge.from)?.col ?? 0;
      const toCol = this.nodeMeta.get(edge.to)?.col ?? 0;
      const r1 = fromEl.getBoundingClientRect();
      const r2 = toEl.getBoundingClientRect();

      let d;
      if (fromCol === toCol) {
        // Neat right-side vertical arc for same-column delegation
        const x1 = r1.right - box.left;
        const y1 = r1.top + r1.height / 2 - box.top;
        const x2 = r2.right - box.left;
        const y2 = r2.top + r2.height / 2 - box.top;
        const bulge = Math.max(x1, x2) + 20;
        d = `M ${x1} ${y1} C ${bulge} ${y1}, ${bulge} ${y2}, ${x2} ${y2}`;
      } else if (toCol - fromCol > 1) {
        // Skip-column edge: route cleanly underneath all cards along the bottom bus rail!
        const x1 = r1.left + r1.width / 2 - box.left;
        const y1 = r1.bottom - box.top;
        const x2 = r2.left + r2.width / 2 - box.left;
        const y2 = r2.bottom - box.top;
        const railY = box.height - 10 - (busIndex % 4) * 8;
        busIndex += 1;
        const r = 8;
        d = `M ${x1} ${y1} L ${x1} ${railY - r} Q ${x1} ${railY} ${x1 + r} ${railY} L ${x2 - r} ${railY} Q ${x2} ${railY} ${x2} ${railY - r} L ${x2} ${y2 + 3}`;
      } else {
        // Adjacent column: smooth horizontal cubic Bezier
        const x1 = r1.right - box.left;
        const y1 = r1.top + r1.height / 2 - box.top;
        const x2 = r2.left - box.left;
        const y2 = r2.top + r2.height / 2 - box.top;
        const dx = Math.max(24, Math.abs(x2 - x1) * 0.48);
        d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      }

      const color = colors[edge.kind] || colors.agent;
      svgEl("path", {
        d,
        fill: "none",
        stroke: color,
        "stroke-opacity": edge.kind === "danger" ? "0.85" : "0.55",
        "stroke-width": edge.kind === "danger" ? "2" : "1.6",
        "stroke-dasharray": edge.dashed ? "5 4" : "",
        class: edge.dashed ? "swimlane-edge-flow" : "",
        "marker-end": `url(#sw-arrow-${edge.kind || "agent"})`,
      }, this.svgEl);
    }
  }
}
