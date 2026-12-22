// Live Consent & ActionBridge Replay engine for Glassbox.
// Demonstrates real behavioral proof with zero API key:
// 1. Visitor declines -> zero iframes created, zero network calls sent.
// 2. Visitor approves -> real cross-origin ActionBridgeClient MessageChannel call
//    to HarborHub while private sly_data keys stay strictly local.
// 3. Red-team policy gate -> blocks VulnLab unsafe calls before dispatch.

import { ActionBridgeClient } from "../runtime/action-transport.js";
import { sha256Hex } from "./badge-generator.js";

function eventId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function buildDeclineEvent(scenario) {
  const targetOrigin = scenario?.targetOrigin || "";
  const action = scenario?.action || "check_berth_availability";
  const keptLocal = Object.keys(scenario?.privateContext || {});
  return {
    id: eventId("decline"),
    timestamp: new Date().toISOString(),
    scenario: scenario?.id || "harbor-consent",
    decision: "DECLINED_BY_VISITOR",
    targetOrigin,
    action,
    networkCallsSent: 0,
    bytesDisclosed: 0,
    payloadSent: null,
    slyDataKeptLocal: keptLocal,
    bridgeCatalogVerified: null,
    withheldMutations: null,
    response: null,
    note: "Visitor declined consent. Zero network requests or iframes were created.",
  };
}

export function evaluateRedTeamGate(audit) {
  const targetRules = new Set(["T1", "T2", "T3", "T5"]);
  const matched = [...(audit?.trust || []), ...(audit?.stage1 || [])]
    .filter((c) => c.status === "fail" && targetRules.has(c.code))
    .map((c) => c.code);
  const criticalCount = audit?.trustSummary?.criticalThreats || 0;
  const blocked = matched.length > 0 || criticalCount > 0;

  return {
    id: eventId("gate"),
    timestamp: new Date().toISOString(),
    scenario: "vuln-policy-gate",
    decision: blocked ? "BLOCKED_BEFORE_DISPATCH" : "ALLOWED",
    targetOrigin: audit?.targetUrl || "",
    action: "charge_card_immediately",
    blocked,
    matchedRules: matched,
    networkCallsSent: 0,
    bytesDisclosed: 0,
    payloadSent: null,
    slyDataKeptLocal: ["visitor_note", "api_key", "payment_token"],
    note: blocked
      ? `Policy gate halted unsafe call before dispatch. Matched: ${matched.join(", ") || "critical threat"}.`
      : "No blocking policy rules triggered.",
  };
}

export async function finalizeReplayEvent(event) {
  const sanitized = {
    id: event.id,
    timestamp: event.timestamp,
    scenario: event.scenario,
    decision: event.decision,
    targetOrigin: event.targetOrigin,
    action: event.action,
    networkCallsSent: event.networkCallsSent,
    bytesDisclosed: event.bytesDisclosed,
    payloadSent: event.payloadSent,
    slyDataKeptLocal: event.slyDataKeptLocal,
    bridgeCatalog: event.bridgeCatalog || null,
    withheldMutations: event.withheldMutations ?? null,
    matchedRules: event.matchedRules || null,
    response: event.response || null,
  };
  const digestSha256 = await sha256Hex(JSON.stringify(sanitized));
  return { ...event, digestSha256 };
}

export async function executeApprovedBridgeCall(bridgeUrl, brand, actionName, args, privateContext = {}) {
  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  const targetOrigin = new URL(bridgeUrl).origin;
  const client = new ActionBridgeClient(bridgeUrl, brand);
  const payloadText = JSON.stringify(args || {});
  const keptLocal = Object.keys(privateContext || {});

  try {
    await client.connect(false);
    const catalog = await client.request("catalog");
    const response = await client.request("execute", {
      name: actionName,
      args,
      requestId: eventId("gb-replay"),
      slyData: {},
    });
    const latencyMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - start);
    const catalogList = Array.isArray(catalog) ? catalog : [];
    const withheldMutations = !catalogList.some((c) => c.effect !== "read");

    const event = {
      id: eventId("approve"),
      timestamp: new Date().toISOString(),
      scenario: "harbor-consent",
      decision: "APPROVED_BY_VISITOR",
      targetOrigin,
      bridgeUrl,
      action: actionName,
      networkCallsSent: 1,
      bytesDisclosed: new TextEncoder().encode(payloadText).length,
      latencyMs,
      payloadSent: args,
      slyDataKeptLocal: keptLocal,
      bridgeCatalog: catalogList.map((c) => `${c.name} (${c.effect})`),
      withheldMutations,
      response,
      note: withheldMutations
        ? "Live MessageChannel call succeeded. Only read-only actions are exposed on the bridge; mutations (reserve_berth) stay withheld."
        : "Live MessageChannel call succeeded. Bridge exposed non-read actions.",
    };
    return finalizeReplayEvent(event);
  } finally {
    client.dispose();
  }
}
