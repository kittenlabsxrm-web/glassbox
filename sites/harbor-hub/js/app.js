import { HarborData } from "./harbor-data.js";

export class HarborPage {
  constructor() {
    this.reservations = [];
  }

  getHarborState() {
    return {
      harborName: HarborData.harborName,
      location: HarborData.location,
      vhfChannel: HarborData.vhfChannel,
      policies: HarborData.policies,
      advisories: HarborData.advisories,
      berths: HarborData.berths,
      activeReservationCount: this.reservations.length,
    };
  }

  checkBerthAvailability({ berthId, date, nights = 1 }) {
    const berth = HarborData.berths.find((b) => b.id === berthId);
    if (!berth) {
      return { ok: false, reason: `Unknown berth "${berthId}". Available IDs: ${HarborData.berths.map((b) => b.id).join(", ")}.` };
    }
    const stayNights = Number(nights);
    if (!Number.isInteger(stayNights) || stayNights < 1 || stayNights > HarborData.policies.maxStayNights) {
      return { ok: false, reason: `Stay length must be between 1 and ${HarborData.policies.maxStayNights} nights.` };
    }
    if (berth.status !== "available") {
      return { ok: true, available: false, berthId: berth.id, reason: `${berth.name} is currently reserved.` };
    }
    const conflict = this.reservations.find((r) => r.berthId === berth.id && r.date === date);
    if (conflict) {
      return { ok: true, available: false, berthId: berth.id, reason: `${berth.name} is already reserved on ${date}.` };
    }
    return {
      ok: true,
      available: true,
      berthId: berth.id,
      berthName: berth.name,
      date: date || "flexible",
      nights: stayNights,
      dailyRateUsd: berth.dailyRateUsd,
      totalUsd: berth.dailyRateUsd * stayNights,
    };
  }

  checkReservation(args) {
    if (!args || !args.berthId || !args.date || !args.vesselName || !args.skipperName) {
      return { ok: false, reason: "Missing berthId, date, vesselName, or skipperName." };
    }
    const check = this.checkBerthAvailability(args);
    if (!check.ok) {
      return check;
    }
    if (!check.available) {
      return { ok: false, reason: check.reason };
    }
    return {
      ok: true,
      summary: {
        berth: check.berthName,
        berthId: check.berthId,
        date: args.date,
        nights: check.nights,
        total: `$${check.totalUsd} USD`,
        vessel: String(args.vesselName).trim(),
        skipper: String(args.skipperName).trim(),
      },
    };
  }

  reserveBerth(args) {
    const check = this.checkReservation(args);
    if (!check.ok) {
      return check;
    }
    const code = `HB-${String(1000 + this.reservations.length * 17 + 42)}`;
    const record = {
      code,
      ...check.summary,
      createdAt: new Date().toISOString(),
    };
    this.reservations.push(record);
    this.renderReservations();
    return { ok: true, reservation: record };
  }

  render() {
    const advisoryList = document.querySelector("#advisory-list");
    if (advisoryList) {
      advisoryList.textContent = "";
      for (const adv of HarborData.advisories) {
        const card = document.createElement("article");
        card.className = "card";
        const title = document.createElement("h3");
        title.textContent = adv.title;
        const detail = document.createElement("p");
        detail.textContent = adv.detail;
        card.append(title, detail);
        advisoryList.append(card);
      }
    }

    const berthList = document.querySelector("#berth-list");
    const select = document.querySelector("#reserve-berthId");
    if (berthList) {
      berthList.textContent = "";
      if (select) select.textContent = "";
      for (const berth of HarborData.berths) {
        const card = document.createElement("article");
        card.className = "card";
        const title = document.createElement("h3");
        title.textContent = `${berth.name} (${berth.id})`;
        const status = document.createElement("span");
        status.className = `tag ${berth.status === "available" ? "open" : "reserved"}`;
        status.textContent = berth.status;
        const specs = document.createElement("p");
        specs.textContent = `Max ${berth.maxLengthFeet} ft · Depth ${berth.depthFeet} ft · ${berth.amenities.join(", ")}`;
        const rate = document.createElement("div");
        rate.className = "rate";
        rate.textContent = `$${berth.dailyRateUsd} / night`;
        card.append(title, status, specs, rate);
        berthList.append(card);

        if (select) {
          const opt = document.createElement("option");
          opt.value = berth.id;
          opt.textContent = `${berth.name} ($${berth.dailyRateUsd}/night)`;
          select.append(opt);
        }
      }
    }

    const dateInput = document.querySelector("#reserve-date");
    if (dateInput && !dateInput.value) {
      dateInput.value = "2027-01-15";
    }

    const form = document.querySelector("#reserve-form");
    if (form) {
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const feedback = document.querySelector("#reserve-feedback");
        const result = this.reserveBerth({
          berthId: document.querySelector("#reserve-berthId").value,
          date: document.querySelector("#reserve-date").value,
          nights: Number(document.querySelector("#reserve-nights").value),
          vesselName: document.querySelector("#reserve-vessel").value,
          skipperName: document.querySelector("#reserve-skipper").value,
        });
        if (feedback) {
          feedback.textContent = result.ok
            ? `Reserved ${result.reservation.berth} (${result.reservation.code}). Total ${result.reservation.total}.`
            : `Could not reserve: ${result.reason}`;
        }
      });
    }

    this.renderReservations();
  }

  renderReservations() {
    const list = document.querySelector("#reservation-list");
    if (!list) return;
    list.textContent = "";
    if (!this.reservations.length) {
      const empty = document.createElement("li");
      empty.textContent = "No reservations in this session yet.";
      list.append(empty);
      return;
    }
    for (const r of this.reservations) {
      const li = document.createElement("li");
      li.textContent = `${r.code}: ${r.berth} on ${r.date} (${r.nights} nights) for ${r.vessel} (${r.skipper}) | ${r.total}`;
      list.append(li);
    }
  }
}

export const App = {
  page: new HarborPage(),
};

if (typeof document !== "undefined") {
  App.page.render();
}
