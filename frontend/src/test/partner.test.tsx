import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SlideToConfirm } from "../components/SlideToConfirm";
import { estimateOrderTotals } from "../utils/eta";
import {
  customerStageIndex,
  formatElapsed,
  formatKotData,
  getRiderMissionStep,
  googleMapsDirectionsUrl,
  isSameLocalDay,
  prepProgressPct,
  shortOrderCode,
} from "../utils/partner";
import { extractLocality } from "../utils/timeOfDay";

describe("Partner utilities", () => {
  it("computes live elapsed time and 3m/5m SLA thresholds", () => {
    const now = Date.parse("2026-12-22T12:10:00Z");

    const ok = formatElapsed("2026-12-22T12:08:30Z", now);
    expect(ok.label).toBe("1m 30s");
    expect(ok.sla).toBe("ok");

    const warn = formatElapsed("2026-12-22T12:07:00Z", now);
    expect(warn.label).toBe("3m 00s");
    expect(warn.sla).toBe("warn");

    const danger = formatElapsed("2026-12-22T12:04:55Z", now);
    expect(danger.label).toBe("5m 05s");
    expect(danger.sla).toBe("danger");
  });

  it("formats KOT print data and short order code cleanly", () => {
    expect(shortOrderCode("ord_55g4k3z2")).toBe("#G4K3Z2");

    const kot = formatKotData(
      {
        order_id: "ord_55g4k3z2",
        restaurant_id: "rst_1",
        customer_name: "Priya",
        status: "PREPARING",
        created_at: "2026-12-22T12:00:00Z",
        free_item: "Cool drink",
        items: [{ item_id: "i1", name: "Chicken Dum Biryani", quantity: 2, unit_price: 280 }],
      },
      "Vaibhav Grand",
    );

    expect(kot.shortCode).toBe("#G4K3Z2");
    expect(kot.restaurantName).toBe("Vaibhav Grand");
    expect(kot.items).toEqual([{ name: "Chicken Dum Biryani", quantity: 2 }]);
    expect(kot.notes).toContain("Cool drink");
  });

  it("computes prep progress percentage and rider mission steps", () => {
    const now = Date.parse("2026-12-22T12:10:00Z");
    expect(prepProgressPct("2026-12-22T12:00:00Z", 20, now)).toBe(50);

    const step1 = getRiderMissionStep({
      status: "RIDER_ASSIGNED",
      restaurant_name: "Royal Kings",
    });
    expect(step1.step).toBe(1);
    expect(step1.destinationType).toBe("kitchen");
    expect(step1.slideLabel).toBe("Slide to Confirm Pickup");

    const step2 = getRiderMissionStep({
      status: "PICKED_UP",
      restaurant_name: "Royal Kings",
    });
    expect(step2.step).toBe(2);
    expect(step2.destinationType).toBe("customer");
    expect(step2.slideLabel).toBe("Slide to Complete Delivery");

    expect(googleMapsDirectionsUrl(13.6333, 79.5167)).toContain(
      "https://www.google.com/maps/dir/?api=1&destination=",
    );
  });

  it("maps backend FSM statuses to 4-stage customer tracker", () => {
    expect(customerStageIndex("PLACED")).toBe(0);
    expect(customerStageIndex("CONFIRMED")).toBe(0);
    expect(customerStageIndex("PREPARING")).toBe(1);
    expect(customerStageIndex("READY_FOR_PICKUP")).toBe(1);
    expect(customerStageIndex("RIDER_ASSIGNED")).toBe(2);
    expect(customerStageIndex("PICKED_UP")).toBe(2);
    expect(customerStageIndex("DELIVERED")).toBe(3);
    expect(customerStageIndex("CANCELLED")).toBe(-1);
  });

  it("extracts real Tirupati & Renigunta neighborhoods accurately", () => {
    expect(
      extractLocality(
        "Plot 157, Near Ramana Vilas Circle, Srikalahasthi Road, Renigunta, Tirupati-517520, Andhra Pradesh",
      ),
    ).toBe("Renigunta");
    expect(
      extractLocality("Door No 6/1/70/B, Near Anna Rao Circle, KT Road, Tirupati-517507, Andhra Pradesh"),
    ).toBe("KT Road");
    expect(
      extractLocality("19-3-39, Renigunta Road, Tata Nagar, Tirupati-517501, Andhra Pradesh"),
    ).toBe("Tata Nagar");
    expect(
      extractLocality("D.No: 13-7-936/6/1, Opp DSN One Mall, Korlagunta, TUDA Office Rd, Tirupati-517501"),
    ).toBe("Korlagunta");
    expect(
      extractLocality("D.No: 10-128/6-9, Near Shilparamam, Tiruchanur Flyover Bridge, Tiruchanoor Road, Tirupati-517503"),
    ).toBe("Tiruchanoor Rd");
    expect(
      extractLocality("Mangalam Road, Tirupati-517507, Andhra Pradesh"),
    ).toBe("Mangalam");
  });

  it("enforces IST (UTC+05:30) calendar day boundaries and pricing totals", () => {
    // 2026-12-22 18:29 UTC is 23:59 IST on Dec 22; 18:35 UTC is 00:05 IST on Dec 23.
    const dec22LateIst = Date.parse("2026-12-22T18:29:00Z");
    const dec22MidIst = Date.parse("2026-12-22T10:00:00Z");
    const dec23EarlyIst = Date.parse("2026-12-22T18:35:00Z");
    expect(isSameLocalDay("2026-12-22T10:00:00Z", dec22LateIst)).toBe(true);
    expect(isSameLocalDay("2026-12-22T18:35:00Z", dec22MidIst)).toBe(false);
    expect(isSameLocalDay("2026-12-23T01:00:00Z", dec23EarlyIst)).toBe(true);

    const est = estimateOrderTotals(
      {
        location: { address: "Renigunta", lat: 13.6333, lng: 79.5167 },
        delivery_radius_km: 5,
        packing_fee: 5,
        free_delivery_within_km: 5,
        free_item_threshold: 499,
        free_item_name: "Cool drink",
      },
      550,
      13.6333,
      79.5167,
    );
    expect(est.outOfRadius).toBe(false);
    expect(est.deliveryFee).toBe(0);
    expect(est.packingFee).toBe(5);
    expect(est.freeItemName).toBe("Cool drink");
    expect(est.total).toBe(555);
  });
});

describe("SlideToConfirm", () => {
  it("invokes onConfirm via accessible fallback button and keyboard", () => {
    const onConfirm = vi.fn();
    render(
      <SlideToConfirm
        label="Slide to Confirm Pickup"
        fallbackLabel="Or click to confirm pickup"
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Or click to confirm pickup" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByRole("button", { name: "Slide to Confirm Pickup" }), {
      key: "Enter",
    });
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });
});
