// Interactive zero-dependency SVG Federation Topology Graph renderer.

const SVG_NS = "http://www.w3.org/2000/svg";

function el(tag, attrs = {}, parent = null) {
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
    return String(url || "").slice(0, 22);
  }
}

function truncate(text, max = 20) {
  const s = String(text || "");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export class FederationGraph {
  constructor(container, onSelect) {
    this.container = container;
    this.onSelect = onSelect;
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
    this.lastModel = null;
  }

  zoom(factor) {
    this.scale = Math.max(0.55, Math.min(1.9, this.scale * factor));
    if (this.viewport) {
      this.viewport.setAttribute("transform", `translate(${this.tx} ${this.ty}) scale(${this.scale})`);
    }
  }

  resetView() {
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
    if (this.viewport) {
      this.viewport.setAttribute("transform", `translate(0 0) scale(1)`);
    }
  }

  render(inspection, audit, federation = null) {
    this.lastModel = { inspection, audit, federation };
    this.container.textContent = "";

    const width = 820;
    const height = 430;
    const svg = el("svg", {
      viewBox: `0 0 ${width} ${height}`,
      class: "graph-svg",
      role: "img",
      "aria-label": "Interactive Open Agentic Web federation topology graph",
    }, this.container);

    const defs = el("defs", {}, svg);
    const addMarker = (id, color) => {
      const m = el("marker", {
        id,
        viewBox: "0 0 10 10",
        refX: "8",
        refY: "5",
        markerWidth: "6",
        markerHeight: "6",
        orient: "auto-start-reverse",
      }, defs);
      el("path", { d: "M 0 1 L 10 5 L 0 9 z", fill: color }, m);
    };
    addMarker("arrow-cyan", "#38bdf8");
    addMarker("arrow-emerald", "#10b981");
    addMarker("arrow-amber", "#f59e0b");
    addMarker("arrow-danger", "#f43f5e");

    // Subtle grid dots pattern
    const pat = el("pattern", { id: "grid-dots", width: "26", height: "26", patternUnits: "userSpaceOnUse" }, defs);
    el("circle", { cx: "2", cy: "2", r: "1", fill: "rgba(148,163,184,0.16)" }, pat);
    el("rect", { width, height, fill: "url(#grid-dots)" }, svg);

    const viewport = el("g", { transform: `translate(${this.tx} ${this.ty}) scale(${this.scale})` }, svg);
    this.viewport = viewport;

    if (!inspection) {
      const t = el("text", { x: width / 2, y: height / 2, fill: "#94a3b8", "text-anchor": "middle", "font-size": "15" }, viewport);
      t.textContent = "Enter a URL or click a preset above to render its agent federation topology.";
      return;
    }

    const net = inspection.networks?.[0]?.parsed || null;
    const tools = Array.isArray(net?.tools) ? net.tools : [];
    const agents = tools.filter((t) => typeof t?.instructions === "string");
    const toolboxes = tools.filter((t) => !t?.instructions);
    const frontName = inspection.manifest?.parsed?.networks?.[0]?.front_man;
    const peers = inspection.peerUrls || [];

    const hasInjection = audit?.trust?.some((c) => c.code === "T1" && c.status === "fail");
    const hasCycle = audit?.trust?.some((c) => c.code === "T4" && c.status === "fail");
    const hasOpenPolicy = audit?.trust?.some((c) => c.code === "T2" && c.status === "fail");

    // Node layout
    const positions = new Map();
    const manifestNode = { x: 112, y: 120, kind: "manifest", title: "agent-manifest.json", subtitle: shortHost(inspection.baseUrl), data: inspection.manifest?.parsed };
    positions.set("manifest", manifestNode);

    const agentCount = Math.max(agents.length, 1);
    const agentStartY = agentCount === 1 ? 215 : 135;
    const agentStepY = agentCount === 1 ? 0 : Math.min(115, 220 / Math.max(agentCount - 1, 1));
    agents.forEach((agent, idx) => {
      const isFront = agent.name === frontName;
      positions.set(agent.name, {
        x: isFront ? 330 : 540,
        y: isFront ? 215 : agentStartY + idx * agentStepY,
        kind: isFront ? "front" : "specialist",
        title: agent.name,
        subtitle: isFront ? "Front Agent" : "Specialist",
        threat: isFront && hasInjection,
        data: agent,
      });
    });

    // Declared website actions / toolbox nodes
    const actionNames = Array.isArray(inspection.manifest?.parsed?.actions?.agentTools)
      ? inspection.manifest.parsed.actions.agentTools
      : [];
    const uniqueTools = new Set([
      ...actionNames.map((n) => `website_${n}`),
      ...toolboxes.map((t) => t.name),
    ]);
    // Include dangling refs flagged in N8
    for (const agent of agents) {
      for (const ref of Array.isArray(agent.tools) ? agent.tools : []) {
        if (typeof ref === "string" && !/^https?:\/\//i.test(ref) && !positions.has(ref)) {
          uniqueTools.add(ref);
        }
      }
    }

    const toolList = Array.from(uniqueTools).slice(0, 7);
    const toolSpacing = toolList.length > 1 ? Math.min(54, 300 / (toolList.length - 1)) : 0;
    const toolStartY = 215 - ((toolList.length - 1) * toolSpacing) / 2;
    toolList.forEach((tName, idx) => {
      const isDangling = tName !== "render_cruse" && !actionNames.includes(tName.replace(/^website_/, "")) && !toolboxes.some((tb) => tb.name === tName);
      const isIrreversible = /publish|reserve|charge|delete|cancel|book/i.test(tName);
      positions.set(tName, {
        x: 700,
        y: Math.max(58, Math.min(370, toolStartY + idx * toolSpacing)),
        kind: isDangling ? "dangling" : isIrreversible ? "irreversible" : "tool",
        title: tName.replace(/^website_/, ""),
        subtitle: isDangling ? "Unresolved (N8)" : isIrreversible ? "Irreversible" : "Grounded Tool",
        data: { tool: tName, unresolved: isDangling, irreversible: isIrreversible },
      });
    });

    // Peer nodes
    peers.slice(0, 3).forEach((peer, idx) => {
      const insecure = /^http:\/\//i.test(peer.url) && !/^http:\/\/(127\.0\.0\.1|localhost)/i.test(peer.url);
      let isCyclePeer = false;
      try {
        isCyclePeer = new URL(peer.url).origin === inspection.origin;
      } catch {
        isCyclePeer = false;
      }
      positions.set(`peer:${peer.url}`, {
        x: 135 + idx * 145,
        y: 356,
        kind: insecure || isCyclePeer ? "threat-peer" : "peer",
        title: truncate(peer.label || shortHost(peer.url), 18),
        subtitle: isCyclePeer ? "CYCLE (T4)" : insecure ? "HTTP (N9)" : "Federated Peer",
        threat: insecure || isCyclePeer,
        data: peer,
      });
    });

    // Site container halo
    const boxStroke = hasInjection || hasOpenPolicy ? "rgba(244,63,94,0.45)" : "rgba(56,189,248,0.28)";
    el("rect", {
      x: 24,
      y: 26,
      width: 772,
      height: 278,
      rx: 18,
      fill: "rgba(15, 23, 42, 0.42)",
      stroke: boxStroke,
      "stroke-dasharray": "6 5",
    }, viewport);
    const siteTag = el("text", { x: 40, y: 48, fill: hasInjection || hasOpenPolicy ? "#fb7185" : "#7dd3fc", "font-size": "12", "font-weight": "700" }, viewport);
    siteTag.textContent = `${shortHost(inspection.baseUrl)}  |  Trust ${audit?.score ?? "--"} (${audit?.grade ?? "--"})`;

    // Helper for curved edges
    const drawEdge = (fromNode, toNode, opts = {}) => {
      if (!fromNode || !toNode) return;
      const stroke = opts.color || "#38bdf8";
      const marker = opts.marker || "arrow-cyan";
      const mx = (fromNode.x + toNode.x) / 2;
      const my = (fromNode.y + toNode.y) / 2 - (opts.curve || 0);
      el("path", {
        d: `M ${fromNode.x} ${fromNode.y} Q ${mx} ${my} ${toNode.x} ${toNode.y}`,
        fill: "none",
        stroke,
        "stroke-width": opts.width || 2,
        "stroke-dasharray": opts.dashed ? "6 5" : "",
        class: opts.animated ? "edge-flow" : "",
        "marker-end": `url(#${marker})`,
      }, viewport);
    };

    // Manifest -> front agent
    if (frontName && positions.has(frontName)) {
      drawEdge(manifestNode, positions.get(frontName), { color: "#10b981", marker: "arrow-emerald", width: 2.2 });
    }

    // Agent -> Agent & Agent -> Tool edges
    for (const agent of agents) {
      const from = positions.get(agent.name);
      for (const ref of Array.isArray(agent.tools) ? agent.tools : []) {
        if (typeof ref !== "string") continue;
        if (/^https?:\/\//i.test(ref)) {
          const peerNode = positions.get(`peer:${ref}`);
          if (peerNode) {
            drawEdge(from, peerNode, {
              color: peerNode.threat ? "#f43f5e" : "#38bdf8",
              marker: peerNode.threat ? "arrow-danger" : "arrow-cyan",
              dashed: true,
              animated: true,
              curve: -14,
            });
          }
          continue;
        }
        const target = positions.get(ref);
        if (!target) continue;
        const isDangling = target.kind === "dangling";
        const isIrrev = target.kind === "irreversible";
        drawEdge(from, target, {
          color: isDangling ? "#f43f5e" : isIrrev ? "#f59e0b" : target.kind === "specialist" ? "#38bdf8" : "#10b981",
          marker: isDangling ? "arrow-danger" : isIrrev ? "arrow-amber" : target.kind === "specialist" ? "arrow-cyan" : "arrow-emerald",
          dashed: isDangling,
          width: target.kind === "specialist" ? 2.2 : 1.7,
        });
      }
    }

    // links.json -> Peer edges
    for (const peer of peers.slice(0, 3)) {
      if (peer.source.startsWith("links.json")) {
        const peerNode = positions.get(`peer:${peer.url}`);
        if (peerNode) {
          drawEdge(manifestNode, peerNode, {
            color: peerNode.threat ? "#f43f5e" : "#38bdf8",
            marker: peerNode.threat ? "arrow-danger" : "arrow-cyan",
            dashed: true,
            animated: true,
            curve: 18,
          });
        }
      }
    }

    // Self-cycle visual indicator
    if (hasCycle) {
      const badge = el("text", { x: width - 38, y: 48, fill: "#fb7185", "font-size": "11", "font-weight": "700", "text-anchor": "end" }, viewport);
      badge.textContent = "CYCLE DETECTED (T4)";
    }

    // Draw nodes on top of edges
    const styleByKind = {
      manifest: { w: 150, h: 52, fill: "#0f172a", stroke: "#38bdf8", titleFill: "#e0f2fe" },
      front: { w: 154, h: 60, fill: "#082f49", stroke: "#38bdf8", titleFill: "#f0f9ff" },
      specialist: { w: 150, h: 54, fill: "#0c2438", stroke: "#10b981", titleFill: "#ecfdf5" },
      tool: { w: 132, h: 38, fill: "#0a1f1c", stroke: "#10b981", titleFill: "#d1fae5" },
      irreversible: { w: 132, h: 38, fill: "#291c07", stroke: "#f59e0b", titleFill: "#fef3c7" },
      dangling: { w: 132, h: 38, fill: "#2c0b15", stroke: "#f43f5e", titleFill: "#ffe4e6" },
      peer: { w: 134, h: 48, fill: "#0b2234", stroke: "#38bdf8", titleFill: "#e0f2fe" },
      "threat-peer": { w: 134, h: 48, fill: "#2b0b14", stroke: "#f43f5e", titleFill: "#ffe4e6" },
    };

    for (const [key, node] of positions.entries()) {
      const st = styleByKind[node.kind] || styleByKind.tool;
      const g = el("g", { class: "graph-node", tabindex: "0" }, viewport);
      const rx = node.x - st.w / 2;
      const ry = node.y - st.h / 2;
      el("rect", {
        x: rx,
        y: ry,
        width: st.w,
        height: st.h,
        rx: 10,
        fill: st.fill,
        stroke: node.threat ? "#f43f5e" : st.stroke,
        "stroke-width": node.threat ? 2.5 : 1.6,
      }, g);

      const t1 = el("text", {
        x: node.x,
        y: node.y - (st.h > 44 ? 4 : -1),
        fill: st.titleFill,
        "font-size": st.h > 44 ? "12" : "11",
        "font-weight": "700",
        "text-anchor": "middle",
      }, g);
      t1.textContent = truncate(node.title, 19);

      if (st.h > 44) {
        const t2 = el("text", {
          x: node.x,
          y: node.y + 13,
          fill: node.threat ? "#fda4af" : "#94a3b8",
          "font-size": "10",
          "text-anchor": "middle",
        }, g);
        t2.textContent = node.subtitle;
      }

      const handleClick = () => {
        if (this.onSelect) {
          this.onSelect({ key, ...node });
        }
      };
      g.addEventListener("click", handleClick);
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleClick();
        }
      });
    }
  }
}
