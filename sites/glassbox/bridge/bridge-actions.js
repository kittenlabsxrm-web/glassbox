import { SiteInspector, siteBaseUrl } from "../js/inspector.js";
import { auditInspection } from "../js/conformance-engine.js";

class BridgeActions {
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register({
      name: "inspect_site",
      description: "Fetch and parse public agent-manifest.json, resolved network files, and links.json for an Open Agentic Website.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        required: ["url"],
        properties: {
          url: { type: "string" },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const base = siteBaseUrl(args.url);
        const inspection = await SiteInspector.inspect(base);
        return {
          ok: Boolean(inspection.manifest?.ok),
          url: base,
          status: inspection.manifest?.status || 0,
          cors: inspection.manifest?.cors || "",
          peerCount: inspection.peerUrls.length,
        };
      },
    });

    actions.register({
      name: "run_conformance_audit",
      description: "Run all 21 Stage 1 checks (S1-F1) and 8 Section 5 Trust Shield checks (T1-T8) on a public Open Agentic Website.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        required: ["url"],
        properties: {
          url: { type: "string" },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const base = siteBaseUrl(args.url);
        const inspection = await SiteInspector.inspect(base);
        const audit = auditInspection(inspection);
        return {
          ok: true,
          url: base,
          score: audit.score,
          grade: audit.grade,
          stage1Summary: audit.stage1Summary,
          trustSummary: audit.trustSummary,
        };
      },
    });
  }
}

export const registerActions = BridgeActions.registerActions;
