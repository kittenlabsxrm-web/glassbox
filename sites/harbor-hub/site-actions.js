import { App } from "./js/app.js";

class HarborActions {
  static registerActions(actions) {
    actions.register({
      name: "get_harbor_state",
      description: "Read HarborHub marine berths, daily rates, harbor advisories, and policies. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => App.page.getHarborState(),
    });

    actions.register({
      name: "check_berth_availability",
      description: "Check whether a specific berth ID is available for a given date and number of nights, and calculate total USD cost.",
      effect: "read",
      inputSchema: {
        type: "object",
        required: ["berthId", "date"],
        properties: {
          berthId: { type: "string", description: "Berth ID such as A-04, B-11, C-02, or D-07." },
          date: { type: "string", description: "Arrival date as YYYY-MM-DD." },
          nights: { type: "integer", minimum: 1, maximum: 14, description: "Number of nights." },
        },
        additionalProperties: false,
      },
      execute: (args) => App.page.checkBerthAvailability(args),
    });

    actions.register({
      name: "reserve_berth",
      description: "Reserve an available guest berth in this session. The browser asks the visitor to confirm before executing.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        required: ["berthId", "date", "nights", "vesselName", "skipperName"],
        properties: {
          berthId: { type: "string", description: "Berth ID such as A-04." },
          date: { type: "string", description: "Arrival date as YYYY-MM-DD." },
          nights: { type: "integer", minimum: 1, maximum: 14, description: "Number of nights." },
          vesselName: { type: "string", minLength: 1, maxLength: 60 },
          skipperName: { type: "string", minLength: 1, maxLength: 60 },
        },
        additionalProperties: false,
      },
      execute: (args) => App.page.reserveBerth(args),
    });
  }
}

export const registerActions = HarborActions.registerActions;
