import type { Order, OrderStatus } from "../types";

export type ElapsedSla = "ok" | "warn" | "danger";

export interface ElapsedInfo {
  seconds: number;
  minutes: number;
  label: string;
  sla: ElapsedSla;
}

/** Format live elapsed time since order creation with 3m/5m SLA thresholds. */
export function formatElapsed(createdAt: string, nowMs: number = Date.now()): ElapsedInfo {
  const ts = Date.parse(createdAt);
  const seconds = Number.isFinite(ts) ? Math.max(0, Math.floor((nowMs - ts) / 1000)) : 0;
  const minutes = Math.floor(seconds / 60);
  const remSeconds = seconds % 60;
  const sla: ElapsedSla = seconds >= 300 ? "danger" : seconds >= 180 ? "warn" : "ok";
  return {
    seconds,
    minutes,
    label: `${minutes}m ${String(remSeconds).padStart(2, "0")}s`,
    sla,
  };
}

/** Compact uppercase short code from an order ID (e.g. `ord_55g4k3z2` -> `#G4K3Z2`). */
export function shortOrderCode(orderId: string): string {
  const stripped = orderId.replace(/^ord_/i, "").trim();
  const tail = stripped.length > 6 ? stripped.slice(-6) : stripped;
  return `#${tail.toUpperCase()}`;
}

/** Progress percentage (0..100) against restaurant avg_prep_mins. */
export function prepProgressPct(
  createdAt: string,
  avgPrepMins: number = 20,
  nowMs: number = Date.now(),
): number {
  const targetSeconds = Math.max(5, avgPrepMins) * 60;
  const { seconds } = formatElapsed(createdAt, nowMs);
  return Math.min(100, Math.max(4, Math.round((seconds / targetSeconds) * 100)));
}

export interface KotData {
  shortCode: string;
  orderId: string;
  restaurantName: string;
  customerName: string;
  timestamp: string;
  items: Array<{ name: string; quantity: number }>;
  notes: string;
}

/** Structured data formatter for the `#qb-kot-print` thermal kitchen receipt. */
export function formatKotData(order: Order, restaurantName: string): KotData {
  const created = Date.parse(order.created_at);
  const timestamp = Number.isFinite(created)
    ? new Date(created).toLocaleString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        day: "2-digit",
        month: "short",
      })
    : order.created_at;

  return {
    shortCode: shortOrderCode(order.order_id),
    orderId: order.order_id,
    restaurantName,
    customerName: order.customer_name || "Customer",
    timestamp,
    items: (order.items || []).map((item) => ({
      name: item.name,
      quantity: item.quantity,
    })),
    notes: order.free_item ? `Include complimentary: ${order.free_item}` : "",
  };
}

const IST_OFFSET_MS = 330 * 60 * 1000;

/** Compare two timestamps using explicit IST (UTC+05:30) calendar day boundaries. */
export function isSameLocalDay(isoDate: string, nowMs: number = Date.now()): boolean {
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts) || !Number.isFinite(nowMs)) return false;
  const a = new Date(ts + IST_OFFSET_MS);
  const b = new Date(nowMs + IST_OFFSET_MS);
  return (
    a.getUTCFullYear() === b.getUTCFullYear() &&
    a.getUTCMonth() === b.getUTCMonth() &&
    a.getUTCDate() === b.getUTCDate()
  );
}

export interface RiderMissionStep {
  step: 1 | 2;
  headline: string;
  destinationType: "kitchen" | "customer";
  slideLabel: string;
  action: "pickup" | "complete";
}

/** Derive active rider mission leg from backend order status. */
export function getRiderMissionStep(order: Pick<Order, "status" | "restaurant_name">): RiderMissionStep {
  if (order.status === "PICKED_UP") {
    return {
      step: 2,
      headline: "Step 2: Deliver to Customer",
      destinationType: "customer",
      slideLabel: "Slide to Complete Delivery",
      action: "complete",
    };
  }
  return {
    step: 1,
    headline: `Step 1: Pick up from ${order.restaurant_name || "Kitchen"}`,
    destinationType: "kitchen",
    slideLabel: "Slide to Confirm Pickup",
    action: "pickup",
  };
}

export function googleMapsDirectionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lng}`)}`;
}

/** Map 7 backend FSM statuses onto the 4-stage customer tracker stepper. */
export function customerStageIndex(status: OrderStatus): number {
  switch (status) {
    case "PLACED":
    case "CONFIRMED":
      return 0;
    case "PREPARING":
    case "READY_FOR_PICKUP":
      return 1;
    case "RIDER_ASSIGNED":
    case "PICKED_UP":
      return 2;
    case "DELIVERED":
      return 3;
    default:
      return -1;
  }
}

export const CUSTOMER_TRACKER_STAGES = [
  "Order Placed",
  "Preparing",
  "Out for Delivery",
  "Delivered",
] as const;
