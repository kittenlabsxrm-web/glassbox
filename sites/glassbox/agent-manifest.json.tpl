{
  "brand": "Glassbox Auditor",
  "networks": [
    {
      "name": "glassbox_auditor",
      "front_man": "glassbox_director",
      "hocon": "./glassbox_auditor.network.json",
      "description": "Inspect Open Agentic Websites, run Stage 1 and Section 5 trust audits, crawl federation links, and publish SHA-256 attestations.",
      "tags": [
        "agentified-website",
        "devtools",
        "conformance",
        "security-audit"
      ],
      "sample_queries": [
        "Inspect this site and summarize its agents and Trust Score.",
        "Run a full Stage 1 and Section 5 audit on self.",
        "Crawl the federation links starting from self.",
        "Publish a trust attestation for self with note Ready for judging."
      ]
    }
  ],
  "llm_router": {
    "base_url": "https://api.otari.ai/api/v1",
    "mock": false,
    "byok_router": "https://api.otari.ai/api/v1"
  },
  "allowed_peers": [
    "{{HARBOR_ORIGIN}}"
  ],
  "peer_policy": {
    "mode": "closed",
    "deny_origins": [],
    "note": "Calls only explicitly listed partner origins in allowed_peers after visitor consent."
  },
  "agent_mcp": {
    "protocol": "nsdeploy-agent-mcp/v1",
    "network": "glassbox_auditor",
    "front_man": "glassbox_director",
    "available": false,
    "reason": "This is a static bundle; a public MCP facade requires an application host."
  },
  "theme": {
    "primary": "#0369a1"
  },
  "linking": {
    "protocol": "nsdeploy-link/v1",
    "exports": [
      {
        "network": "glassbox_auditor",
        "front_man": "glassbox_director",
        "aliases": [
          "glassbox_auditor",
          "glassbox_director"
        ],
        "url": "glassbox_auditor"
      }
    ],
    "imports": [],
    "link_updates": {
      "mode": "browser-local"
    }
  },
  "deployment": {
    "mode": "static",
    "self_contained_runtime": true,
    "browser_mock": false,
    "direct_byok": true,
    "direct_mcp_requires_cors": true,
    "public_mcp_facade": false
  },
  "actions": {
    "version": 1,
    "module": "./site-actions.js",
    "bridge": "./bridge/action-bridge.html",
    "agentTools": [
      "inspect_site",
      "run_conformance_audit",
      "crawl_federation",
      "compare_sites",
      "publish_trust_attestation"
    ]
  }
}
