// Browser-native Open Agentic Web site inspector and federation crawler.
// Uses standard CORS fetch with credentials omitted (matching the reference runtime).

import { parseHocon } from "../runtime/hocon.js";

function nowMs() {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export function normalizeSiteUrl(raw) {
  let value = String(raw || "").trim();
  if (!value) {
    throw new Error("Please enter a website URL.");
  }
  if (!/^https?:\/\//i.test(value)) {
    value = `https://${value}`;
  }
  const parsed = new URL(value);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol "${parsed.protocol}". Use https:// or http://.`);
  }
  if (!parsed.pathname.endsWith("/") && !parsed.pathname.endsWith(".json") && !parsed.pathname.endsWith(".hocon")) {
    // Preserve direct network URLs only if user passed a file; otherwise treat folder cleanly.
    if (!/\.[a-z0-9]{1,8}$/i.test(parsed.pathname)) {
      parsed.pathname = `${parsed.pathname}/`;
    }
  }
  return parsed.href;
}

export function siteBaseUrl(rawUrl) {
  const normalized = normalizeSiteUrl(rawUrl);
  const parsed = new URL(normalized);
  if (parsed.pathname.endsWith("agent-manifest.json")) {
    return new URL("./", parsed).href;
  }
  if (/\.(html?|json|hocon)$/i.test(parsed.pathname)) {
    return new URL("./", parsed).href;
  }
  return parsed.href.endsWith("/") ? parsed.href : `${parsed.href}/`;
}

export function networkBaseAndName(networkUrl) {
  try {
    const parsed = new URL(networkUrl);
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (!parts.length) return null;
    const name = decodeURIComponent(parts[parts.length - 1]);
    const folder = parts.length > 1 ? `/${parts.slice(0, -1).join("/")}/` : "/";
    return {
      origin: parsed.origin,
      baseUrl: `${parsed.origin}${folder}`,
      name,
      fullUrl: networkUrl,
    };
  } catch {
    return null;
  }
}

async function fetchArtifact(url, timeoutMs = 12000) {
  const start = nowMs();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      signal: controller.signal,
    });
    const text = await response.text();
    const latencyMs = Math.round(nowMs() - start);
    const headers = {};
    response.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    const isCrossOrigin = typeof window !== "undefined" && (() => {
      try {
        return new URL(url).origin !== window.location.origin;
      } catch {
        return false;
      }
    })();
    const rawCors = headers["access-control-allow-origin"] || "";
    const corsVerifiedByBrowser = Boolean(response.ok && isCrossOrigin && !rawCors);
    return {
      ok: response.ok,
      url,
      finalUrl: response.url || url,
      redirected: Boolean(response.redirected),
      status: response.status,
      statusText: response.statusText,
      latencyMs,
      bytes: text.length,
      cors: rawCors || (corsVerifiedByBrowser ? "* (verified by browser CORS)" : ""),
      corsVerifiedByBrowser,
      contentType: headers["content-type"] || "",
      headers,
      text,
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      url,
      finalUrl: url,
      redirected: false,
      status: 0,
      statusText: "",
      latencyMs: Math.round(nowMs() - start),
      bytes: 0,
      cors: "",
      contentType: "",
      headers: {},
      text: "",
      error: error?.name === "AbortError" ? `Timed out after ${timeoutMs}ms` : String(error?.message || error),
    };
  } finally {
    clearTimeout(timer);
  }
}

function tryParseJson(text) {
  if (typeof text !== "string" || !text.trim()) return { value: null, error: "Empty body" };
  try {
    return { value: JSON.parse(text), error: null };
  } catch (error) {
    return { value: null, error: error.message };
  }
}

export function parseNetworkText(text, url = "") {
  const trimmed = String(text || "").trim();
  if (!trimmed) {
    return { value: null, format: "unknown", error: "Network file is empty." };
  }
  const asJson = tryParseJson(trimmed);
  if (asJson.value && typeof asJson.value === "object" && !Array.isArray(asJson.value)) {
    return { value: asJson.value, format: "json", error: null };
  }
  if (/\.json$/i.test(url) && !trimmed.includes("#") && !trimmed.includes("//")) {
    return { value: null, format: "json", error: asJson.error || "Invalid JSON network file." };
  }
  try {
    const parsed = parseHocon(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { value: parsed, format: "hocon", error: null };
    }
    return { value: null, format: "hocon", error: "Parsed HOCON is not an object." };
  } catch (error) {
    return { value: null, format: "hocon", error: String(error?.message || error) };
  }
}

export function extractPeerUrls(inspection) {
  const peers = [];
  const seen = new Set();
  const addPeer = (rawUrl, source, label = "") => {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) return;
    const key = rawUrl.trim();
    if (seen.has(key)) return;
    seen.add(key);
    peers.push({ url: key, source, label: label || key });
  };

  const links = inspection.links?.parsed;
  if (links && typeof links === "object" && links.networks && typeof links.networks === "object") {
    for (const [netName, mappings] of Object.entries(links.networks)) {
      if (mappings && typeof mappings === "object") {
        for (const [alias, target] of Object.entries(mappings)) {
          if (typeof target === "string") {
            addPeer(target, `links.json (${netName}.${alias})`, alias);
          }
        }
      }
    }
  }

  for (const net of inspection.networks || []) {
    const linkLabels = net.parsed?.link_labels && typeof net.parsed.link_labels === "object"
      ? net.parsed.link_labels
      : {};
    for (const tool of Array.isArray(net.parsed?.tools) ? net.parsed.tools : []) {
      for (const ref of Array.isArray(tool.tools) ? tool.tools : []) {
        if (typeof ref === "string" && /^https?:\/\//i.test(ref)) {
          addPeer(ref, `tool (${tool.name})`, linkLabels[ref] || "");
        }
      }
    }
  }

  return peers;
}

export class SiteInspector {
  static async inspect(rawUrl, options = {}) {
    const timeoutMs = options.timeoutMs || 12000;
    const baseUrl = siteBaseUrl(rawUrl);
    const origin = new URL(baseUrl).origin;
    const manifestUrl = new URL("agent-manifest.json", baseUrl).href;
    const linksUrl = new URL("links.json", baseUrl).href;
    const nsdeployUrl = new URL(".well-known/nsdeploy.json", baseUrl).href;
    const agentCardUrl = new URL(".well-known/agent-card.json", baseUrl).href;
    const bridgeManifestUrl = new URL("bridge/agent-manifest.json", baseUrl).href;

    const [manifestRes, linksRes, nsdeployRes, agentCardRes, bridgeRes] = await Promise.all([
      fetchArtifact(manifestUrl, timeoutMs),
      fetchArtifact(linksUrl, timeoutMs),
      fetchArtifact(nsdeployUrl, timeoutMs),
      fetchArtifact(agentCardUrl, timeoutMs),
      fetchArtifact(bridgeManifestUrl, timeoutMs),
    ]);

    const manifestJson = manifestRes.ok ? tryParseJson(manifestRes.text) : { value: null, error: null };
    const manifest = manifestJson.value && typeof manifestJson.value === "object" && !Array.isArray(manifestJson.value)
      ? manifestJson.value
      : null;

    const linksJson = linksRes.ok ? tryParseJson(linksRes.text) : { value: null, error: null };
    const nsdeployJson = nsdeployRes.ok ? tryParseJson(nsdeployRes.text) : { value: null, error: null };
    const agentCardJson = agentCardRes.ok ? tryParseJson(agentCardRes.text) : { value: null, error: null };
    const bridgeJson = bridgeRes.ok ? tryParseJson(bridgeRes.text) : { value: null, error: null };

    const networks = [];
    if (manifest && Array.isArray(manifest.networks)) {
      const entries = manifest.networks.slice(0, 6);
      const netResults = await Promise.all(entries.map(async (entry) => {
        if (!entry || typeof entry !== "object" || typeof entry.hocon !== "string" || !entry.hocon.trim()) {
          return { entry, resolvedUrl: null, fetch: null, parsed: null, format: "unknown", parseError: "Missing hocon path." };
        }
        let resolvedUrl;
        try {
          resolvedUrl = new URL(entry.hocon, manifestRes.finalUrl || manifestUrl).href;
        } catch (error) {
          return { entry, resolvedUrl: entry.hocon, fetch: null, parsed: null, format: "unknown", parseError: String(error.message) };
        }
        const netRes = await fetchArtifact(resolvedUrl, timeoutMs);
        if (!netRes.ok) {
          return { entry, resolvedUrl, fetch: netRes, parsed: null, format: "unknown", parseError: null };
        }
        const parsedResult = parseNetworkText(netRes.text, resolvedUrl);
        return {
          entry,
          resolvedUrl,
          fetch: netRes,
          parsed: parsedResult.value,
          format: parsedResult.format,
          parseError: parsedResult.error,
        };
      }));
      networks.push(...netResults);
    }

    const inspection = {
      inputUrl: rawUrl,
      baseUrl,
      origin,
      inspectedAt: new Date().toISOString(),
      manifestUrl,
      manifest: {
        ...manifestRes,
        parsed: manifest,
        parseError: manifestJson.error,
      },
      links: {
        ...linksRes,
        parsed: linksJson.value && typeof linksJson.value === "object" ? linksJson.value : null,
        parseError: linksJson.error,
      },
      discovery: {
        nsdeploy: {
          ...nsdeployRes,
          parsed: nsdeployJson.value && typeof nsdeployJson.value === "object" ? nsdeployJson.value : null,
        },
        agentCard: {
          ...agentCardRes,
          parsed: agentCardJson.value && typeof agentCardJson.value === "object" ? agentCardJson.value : null,
        },
        bridgeManifest: {
          ...bridgeRes,
          parsed: bridgeJson.value && typeof bridgeJson.value === "object" ? bridgeJson.value : null,
        },
      },
      networks,
      peerUrls: [],
    };

    inspection.peerUrls = extractPeerUrls(inspection);
    return inspection;
  }

  static async crawlFederation(rootUrl, options = {}) {
    const maxDepth = Number.isInteger(options.maxDepth) ? options.maxDepth : 2;
    const maxNodes = Number.isInteger(options.maxNodes) ? options.maxNodes : 6;
    const timeoutMs = options.timeoutMs || 8000;
    const visited = new Map();
    const edges = [];
    const cycles = [];
    const queue = [{ url: siteBaseUrl(rootUrl), depth: 0, chain: [] }];

    while (queue.length && visited.size < maxNodes) {
      const item = queue.shift();
      const base = item.url;
      if (visited.has(base)) continue;

      let inspection;
      if (options.cache && options.cache.has(base)) {
        inspection = options.cache.get(base);
      } else {
        inspection = await SiteInspector.inspect(base, { timeoutMs });
      }
      visited.set(base, inspection);

      const nextChain = [...item.chain, base];
      for (const peer of inspection.peerUrls) {
        const parsedPeer = networkBaseAndName(peer.url);
        const targetBase = parsedPeer ? parsedPeer.baseUrl : peer.url;
        const isSelf = targetBase === base;
        const isCycle = isSelf || nextChain.includes(targetBase);

        edges.push({
          from: base,
          to: targetBase,
          peerUrl: peer.url,
          label: peer.label || parsedPeer?.name || peer.url,
          source: peer.source,
          insecureHttp: /^http:\/\//i.test(peer.url) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(peer.url),
          cycle: isCycle,
          selfLoop: isSelf,
        });

        if (isCycle) {
          cycles.push({
            from: base,
            to: targetBase,
            path: [...nextChain, targetBase],
            selfLoop: isSelf,
          });
          continue;
        }

        const isLoopback = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(targetBase);
        const isExampleHost = /\.example(?:\/|:|$)/i.test(targetBase);
        if (item.depth < maxDepth && !visited.has(targetBase) && !isExampleHost && (targetBase.startsWith("https://") || isLoopback)) {
          queue.push({ url: targetBase, depth: item.depth + 1, chain: nextChain });
        }
      }
    }

    return {
      rootUrl: siteBaseUrl(rootUrl),
      nodeCount: visited.size,
      nodes: Array.from(visited.values()),
      edges,
      cycles,
    };
  }
}
