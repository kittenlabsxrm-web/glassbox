import { App } from "./js/app.js";

class GlassboxActions {
  static registerActions(actions) {
    actions.register({
      name: "inspect_site",
      description: "Fetch and inspect an Open Agentic Website's agent-manifest.json, resolved network definition, links.json, CORS headers, and peer URLs. Use \"self\" to inspect Glassbox itself.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {
          url: { type: "string", description: "Public http(s) URL of the agentic site, or \"self\"." },
        },
        additionalProperties: false,
      },
      execute: (args) => App.page.inspectSite(args?.url || "self"),
    });

    actions.register({
      name: "run_conformance_audit",
      description: "Run all 21 Stage 1 file checks (S1-F1) and 8 Section 3.2/5 Trust Shield checks (T1-T8) against a target site, returning Trust Score, grade, and failing findings.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {
          url: { type: "string", description: "Public http(s) URL to audit, or \"self\" for the active site." },
        },
        additionalProperties: false,
      },
      execute: (args) => App.page.runConformanceAudit(args?.url || "self"),
    });

    actions.register({
      name: "crawl_federation",
      description: "Crawl peer links across open agentic websites starting from a root URL to map federation nodes, edges, and circular loops.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {
          url: { type: "string", description: "Starting site URL, or \"self\"." },
          maxDepth: { type: "integer", minimum: 1, maximum: 3, description: "Crawl depth limit (default 2)." },
        },
        additionalProperties: false,
      },
      execute: (args) => App.page.crawlFederation(args?.url || "self", args?.maxDepth || 2, { sameOriginOnly: !args?.url }),
    });

    actions.register({
      name: "compare_sites",
      description: "Compare two Open Agentic Websites side-by-side by Trust Score, Stage 1 verdict, critical threats, and differing check codes.",
      effect: "read",
      inputSchema: {
        type: "object",
        required: ["urlA", "urlB"],
        properties: {
          urlA: { type: "string", description: "First site URL." },
          urlB: { type: "string", description: "Second site URL." },
        },
        additionalProperties: false,
      },
      execute: (args) => App.page.compareSites(args.urlA, args.urlB),
    });

    actions.register({
      name: "publish_trust_attestation",
      description: "Compute a SHA-256 Trust Attestation receipt and publish it to the Glassbox session ledger with a copyable SVG badge. The browser asks the visitor to confirm before executing.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        required: ["url"],
        properties: {
          url: { type: "string", description: "Target site URL to attest, or \"self\"." },
          auditorNote: { type: "string", maxLength: 160, description: "Optional short note recorded in the receipt." },
        },
        additionalProperties: false,
      },
      execute: (args) => App.page.publishTrustAttestation(args),
    });
  }
}

export const registerActions = GlassboxActions.registerActions;
