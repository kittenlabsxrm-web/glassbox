import { HarborData } from "../js/harbor-data.js";

class BridgeActions {
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register({
      name: "get_harbor_state",
      description: "Read HarborHub public marine berths, daily rates, harbor advisories, and policies. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => ({
        harborName: HarborData.harborName,
        location: HarborData.location,
        vhfChannel: HarborData.vhfChannel,
        policies: HarborData.policies,
        advisories: HarborData.advisories,
        berths: HarborData.berths,
      }),
    });

    actions.register({
      name: "check_berth_availability",
      description: "Check whether a public berth ID is listed as available and compute the estimated USD cost.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        required: ["berthId"],
        properties: {
          berthId: { type: "string" },
          date: { type: "string" },
          nights: { type: "integer", minimum: 1, maximum: 14 },
        },
        additionalProperties: false,
      },
      execute: (args) => {
        const berth = HarborData.berths.find((b) => b.id === args.berthId);
        if (!berth) {
          return { ok: false, reason: `Unknown berth "${args.berthId}".` };
        }
        const nights = Number(args.nights || 1);
        return {
          ok: true,
          available: berth.status === "available",
          berthId: berth.id,
          berthName: berth.name,
          date: args.date || "flexible",
          nights,
          dailyRateUsd: berth.dailyRateUsd,
          totalUsd: berth.dailyRateUsd * nights,
        };
      },
    });
  }
}

export const registerActions = BridgeActions.registerActions;
