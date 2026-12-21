{
  "brand": "HarborHub Assistant",
  "networks": [
    {
      "name": "harbor_hub",
      "front_man": "harbor_desk",
      "hocon": "./harbor_hub.network.json",
      "description": "Ask about guest marine berths, daily rates, harbor advisories, availability, or reserve a slip.",
      "tags": [
        "agentified-website",
        "maritime",
        "federated-partner"
      ],
      "sample_queries": [
        "What harbor advisories are active today?",
        "Is berth B-11 free on 2027-01-20 for 3 nights and what does it cost?",
        "Reserve berth A-04 on 2027-01-18 for 2 nights for SV Horizon, skipper Alex Rivera.",
        "Can you process a credit card refund for fuel?"
      ]
    }
  ],
  "llm_router": {
    "base_url": "https://api.otari.ai/api/v1",
    "mock": false,
    "byok_router": "https://api.otari.ai/api/v1"
  },
  "allowed_peers": [],
  "peer_policy": {
    "mode": "closed",
    "deny_origins": [],
    "note": "HarborHub only serves local marine registry actions and shares read-only actions via its bridge."
  },
  "agent_mcp": {
    "protocol": "nsdeploy-agent-mcp/v1",
    "network": "harbor_hub",
    "front_man": "harbor_desk",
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
        "network": "harbor_hub",
        "front_man": "harbor_desk",
        "aliases": [
          "harbor_hub",
          "harbor_desk"
        ],
        "url": "harbor_hub"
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
      "get_harbor_state",
      "check_berth_availability",
      "reserve_berth"
    ]
  }
}
