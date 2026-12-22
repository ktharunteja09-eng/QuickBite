import { DEFAULT_DELIVERY_FEE, type CityPreset } from "../config";
import type { GeoLocation, Restaurant } from "../types";

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const radiusKm = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return radiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface EstimatedTotals {
  distanceKm: number | null;
  radiusKm: number;
  outOfRadius: boolean;
  packingFee: number;
  deliveryFee: number;
  freeItemName: string | null;
  total: number;
}

/**
 * Shared client-side preview matching backend `order_service.create_order` math exactly
 * (subtotal + packing_fee + radius-aware delivery_fee + free item eligibility).
 */
export function estimateOrderTotals(
  restaurant: Pick<
    Restaurant,
    | "location"
    | "delivery_radius_km"
    | "packing_fee"
    | "free_delivery_within_km"
    | "free_item_threshold"
    | "free_item_name"
  > | null,
  subtotal: number,
  destLat?: number,
  destLng?: number,
): EstimatedTotals {
  const loc = restaurant?.location;
  const distanceKm =
    loc &&
    typeof destLat === "number" &&
    typeof destLng === "number" &&
    Number.isFinite(destLat) &&
    Number.isFinite(destLng)
      ? haversineKm(loc.lat, loc.lng, destLat, destLng)
      : null;

  const radiusKm = restaurant?.delivery_radius_km ?? 10;
  const outOfRadius =
    distanceKm !== null && radiusKm > 0 && Number(distanceKm.toFixed(3)) > radiusKm;

  const packingFee = subtotal > 0 ? (restaurant?.packing_fee ?? 0) : 0;
  const freeWithinKm = restaurant?.free_delivery_within_km ?? 0;
  const deliveryFee =
    subtotal <= 0
      ? 0
      : distanceKm !== null &&
          freeWithinKm > 0 &&
          Number(distanceKm.toFixed(3)) <= freeWithinKm
        ? 0
        : DEFAULT_DELIVERY_FEE;

  const freeThreshold = restaurant?.free_item_threshold ?? 0;
  const rawFreeName = restaurant?.free_item_name?.trim() || "";
  const freeItemName =
    rawFreeName && freeThreshold > 0 && subtotal >= freeThreshold ? rawFreeName : null;

  return {
    distanceKm,
    radiusKm,
    outOfRadius,
    packingFee,
    deliveryFee,
    freeItemName,
    total: subtotal + packingFee + deliveryFee,
  };
}

/** Realistic delivery ETA reflecting actual kitchen prep speed without city-wide center inflation. */
export function deriveEtaMinutes(
  avgPrepMins?: number,
  restaurantLocation?: GeoLocation,
  userCity?: Pick<CityPreset, "lat" | "lng">,
): number | null {
  const prep = typeof avgPrepMins === "number" && avgPrepMins > 0 ? avgPrepMins : null;
  if (prep === null) return null;

  if (
    restaurantLocation &&
    userCity &&
    Number.isFinite(restaurantLocation.lat) &&
    Number.isFinite(restaurantLocation.lng)
  ) {
    const km = haversineKm(
      restaurantLocation.lat,
      restaurantLocation.lng,
      userCity.lat,
      userCity.lng,
    );
    // Use realistic ~32 km/h local scooter pace capped within delivery radius (~5-12 min travel).
    if (km <= 15) {
      return prep + Math.min(12, Math.max(4, Math.ceil((km / 32) * 60)));
    }
  }
  return prep + 5;
}

export function deriveEtaRange(
  avgPrepMins?: number,
  restaurantLocation?: GeoLocation,
  userCity?: Pick<CityPreset, "lat" | "lng">,
): { min: number; max: number; label: string } | null {
  const base = deriveEtaMinutes(avgPrepMins, restaurantLocation, userCity);
  if (base === null) return null;
  const min = Math.max(15, base - 5);
  const max = min + 10;
  return { min, max, label: `${min}–${max} mins` };
}
