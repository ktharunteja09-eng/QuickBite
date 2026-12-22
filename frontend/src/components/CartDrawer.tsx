import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import confetti from "canvas-confetti";
import { Drawer } from "vaul";
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  LocateFixed,
  MapPin,
  Minus,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "../api/client";
import { orderApi, restaurantApi } from "../api/endpoints";
import { CITY_PRESETS } from "../config";
import { useAuth } from "../context/AuthContext";
import { useStorefront } from "../context/StorefrontContext";
import { useCart } from "../stores/cartStore";
import type { Restaurant } from "../types";
import { estimateOrderTotals } from "../utils/eta";
import { BrandArt } from "./BrandArt";
import { FreebieProgressBar } from "./FreebieProgressBar";
import { LiveMap } from "./LiveMap";

function generateUuid(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(min-width: 640px)").matches
      : true,
  );
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 640px)");
    const listener = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);
  return isDesktop;
}

export function CartDrawer() {
  const { cart, isOpen, setOpen, totalItems, subtotal, updateQuantity, clearCart } = useCart();
  const { user } = useAuth();
  const { selectedCity, refreshOrders } = useStorefront();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();

  const [street, setStreet] = useState<string>(selectedCity.street);
  const [lat, setLat] = useState<number>(selectedCity.lat);
  const [lng, setLng] = useState<number>(selectedCity.lng);
  const [showMap, setShowMap] = useState(false);
  const [locating, setLocating] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateUuid());
  const [placedOrderId, setPlacedOrderId] = useState<string | null>(null);
  const [rstMeta, setRstMeta] = useState<Restaurant | null>(null);
  const [metaWarning, setMetaWarning] = useState<string | null>(null);

  useEffect(() => {
    setStreet(selectedCity.street);
    setLat(selectedCity.lat);
    setLng(selectedCity.lng);
  }, [selectedCity]);

  // Fetch authoritative restaurant META (packing fee, radius, free delivery/item thresholds)
  useEffect(() => {
    if (!isOpen || !cart.restaurant?.restaurant_id) return;
    let cancelled = false;
    setMetaWarning(null);
    restaurantApi
      .detail(cart.restaurant.restaurant_id)
      .then((res) => {
        if (!cancelled) setRstMeta(res.restaurant);
      })
      .catch(() => {
        if (!cancelled) {
          setRstMeta(null);
          setMetaWarning("Could not refresh kitchen delivery rules; server verifies final fees on checkout.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, cart.restaurant?.restaurant_id]);

  useEffect(() => {
    if (!placedOrderId) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!prefersReduced && typeof window !== "undefined") {
      try {
        const styles = getComputedStyle(document.documentElement);
        const colors = [
          styles.getPropertyValue("--brand-primary").trim(),
          styles.getPropertyValue("--gold-decorative").trim(),
          styles.getPropertyValue("--accent-festive").trim(),
          styles.getPropertyValue("--veg").trim(),
        ].filter(Boolean);
        void confetti({
          particleCount: 55,
          spread: 65,
          origin: { y: 0.65 },
          colors: colors.length > 0 ? colors : undefined,
        });
      } catch {
        // Ignore confetti failures in headless/test environments.
      }
    }
    const timer = window.setTimeout(() => {
      const target = placedOrderId;
      setPlacedOrderId(null);
      setOpen(false);
      navigate(`/orders?selected=${encodeURIComponent(target)}`);
    }, 1150);
    return () => window.clearTimeout(timer);
  }, [placedOrderId, navigate, setOpen]);

  const {
    distanceKm,
    radiusKm,
    outOfRadius,
    packingFee,
    deliveryFee,
    total,
  } = useMemo(
    () => estimateOrderTotals(rstMeta || cart.restaurant, cart.items.length === 0 ? 0 : subtotal, lat, lng),
    [rstMeta, cart.restaurant, cart.items.length, subtotal, lat, lng],
  );

  const freeItemThreshold = (rstMeta || cart.restaurant)?.free_item_threshold ?? 0;
  const freeItemName = (rstMeta || cart.restaurant)?.free_item_name?.trim() || "";

  const handleClose = () => {
    setPlacedOrderId(null);
    setError(null);
    setOpen(false);
  };

  const handleUseMyLocation = () => {
    setGeoNotice(null);
    if (!navigator.geolocation) {
      setGeoNotice("Geolocation is not supported by this browser.");
      return;
    }
    if (
      !window.isSecureContext &&
      window.location.hostname !== "localhost" &&
      window.location.hostname !== "127.0.0.1"
    ) {
      setGeoNotice("Location access requires HTTPS (or localhost). Pick a pin on the map.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(Number(pos.coords.latitude.toFixed(6)));
        setLng(Number(pos.coords.longitude.toFixed(6)));
        setShowMap(true);
        setLocating(false);
        setGeoNotice("Pin updated from your current location.");
      },
      () => {
        setLocating(false);
        setGeoNotice("Location permission denied. Pick a pin on the map.");
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const handleCheckout = async () => {
    setError(null);
    if (!user) {
      setOpen(false);
      navigate("/login", { state: { from: window.location.pathname } });
      return;
    }
    if (user.role !== "CUSTOMER") {
      const msg = "Only CUSTOMER accounts can place orders.";
      setError(msg);
      toast.error(msg);
      return;
    }
    if (!cart.restaurant || cart.items.length === 0) return;

    setSubmitting(true);
    try {
      const result = await orderApi.create(
        {
          restaurant_id: cart.restaurant.restaurant_id,
          payment_method: "COD",
          delivery_address: { street: street.trim(), lat, lng },
          items: cart.items.map((entry) => ({
            item_id: entry.item.item_id,
            quantity: entry.quantity,
          })),
        },
        idempotencyKey,
      );
      clearCart();
      setIdempotencyKey(generateUuid());
      void refreshOrders();
      toast.success("Order placed!");
      setPlacedOrderId(result.order.order_id);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Failed to place order.";
      setError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const innerContent = (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
        <div>
          <h2 className="text-lg font-extrabold text-ink">
            {placedOrderId ? "Order Confirmed" : "Your Cart"}
          </h2>
          {!placedOrderId && cart.restaurant && (
            <p className="text-xs tabular-nums text-muted">
              {totalItems} {totalItems === 1 ? "item" : "items"} from {cart.restaurant.name}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close cart"
          className="rounded-pill p-1.5 text-muted transition hover:bg-hero hover:text-ink"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {placedOrderId ? (
        <div
          className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center"
          aria-live="polite"
        >
          <BrandArt
            slot="order-placed"
            alt="Order placed"
            className="animate-order-check h-24 w-24 rounded-pill"
            width={192}
            height={192}
          />
          <h3 className="mt-5 text-2xl font-extrabold text-ink">Order placed!</h3>
          <p className="mt-1.5 text-sm text-muted">
            Opening live tracker for{" "}
            <span className="font-mono font-semibold text-ink">{placedOrderId}</span>
          </p>
          <button
            type="button"
            onClick={() => {
              const target = placedOrderId;
              setPlacedOrderId(null);
              setOpen(false);
              navigate(`/orders?selected=${encodeURIComponent(target)}`);
            }}
            className="mt-6 inline-flex items-center gap-1.5 rounded-pill bg-brand-600 px-5 py-2.5 text-sm font-bold text-white shadow-card hover:bg-brand-700"
          >
            Track Order
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto px-5 py-4">
            {cart.items.length === 0 ? (
              <div className="flex h-64 flex-col items-center justify-center text-center text-muted">
                <BrandArt
                  slot="empty-cart"
                  alt="Empty cart"
                  className="h-28 w-28 rounded-pill"
                  width={224}
                  height={224}
                />
                <p className="mt-4 text-sm font-bold text-ink">Your cart is empty.</p>
                <p className="mt-1 text-xs">Add dishes from any open kitchen to check out.</p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Free item progress bar (only when configured by restaurant API) */}
                <FreebieProgressBar
                  subtotal={subtotal}
                  threshold={freeItemThreshold}
                  freeItemName={freeItemName}
                />

                <ul className="divide-y divide-subtle">
                  {cart.items.map(({ item, quantity }) => (
                    <li key={item.item_id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-ink">{item.name}</p>
                        <p className="text-xs tabular-nums text-muted">
                          &#8377;{item.price} &times; {quantity} = &#8377;
                          {(Number(item.price) * quantity).toFixed(2).replace(/\.00$/, "")}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 rounded-pill border border-subtle bg-canvas p-1">
                        <button
                          type="button"
                          onClick={() => updateQuantity(item.item_id, quantity - 1)}
                          aria-label={
                            quantity === 1
                              ? `Remove ${item.name}`
                              : `Decrease quantity of ${item.name}`
                          }
                          className="rounded-pill p-1 text-ink transition hover:bg-surface"
                        >
                          {quantity === 1 ? (
                            <Trash2 className="h-3.5 w-3.5 text-nonveg" aria-hidden="true" />
                          ) : (
                            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                        <span className="w-6 text-center text-xs font-bold tabular-nums text-ink">
                          {quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateQuantity(item.item_id, quantity + 1)}
                          aria-label={`Increase quantity of ${item.name}`}
                          className="rounded-pill p-1 text-ink transition hover:bg-surface"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Delivery Address Confirmation */}
                <div className="space-y-3 rounded-lg border border-subtle bg-canvas p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted">
                      <MapPin className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                      Delivery Address
                    </span>
                    <div className="flex gap-1">
                      {CITY_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            setStreet(preset.street);
                            setLat(preset.lat);
                            setLng(preset.lng);
                          }}
                          className="rounded-pill border border-subtle bg-surface px-2 py-0.5 text-[11px] font-medium text-ink transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <input
                    type="text"
                    value={street}
                    onChange={(e) => setStreet(e.target.value)}
                    placeholder="Street address"
                    aria-label="Delivery street address"
                    className="w-full rounded-md border border-subtle bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-50"
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      step="0.0001"
                      value={lat}
                      onChange={(e) => setLat(Number(e.target.value))}
                      aria-label="Latitude"
                      className="rounded-md border border-subtle bg-surface px-2.5 py-1.5 text-xs tabular-nums text-ink"
                    />
                    <input
                      type="number"
                      step="0.0001"
                      value={lng}
                      onChange={(e) => setLng(Number(e.target.value))}
                      aria-label="Longitude"
                      className="rounded-md border border-subtle bg-surface px-2.5 py-1.5 text-xs tabular-nums text-ink"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        disabled={locating}
                        onClick={handleUseMyLocation}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline disabled:opacity-60"
                      >
                        <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
                        {locating ? "Locating..." : "Use my location"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowMap((v) => !v)}
                        className="text-xs font-semibold text-ink hover:underline"
                      >
                        {showMap ? "Hide map" : "Pick on map"}
                      </button>
                    </div>
                    {distanceKm !== null && (
                      <span
                        className={`text-[11px] font-bold tabular-nums ${
                          outOfRadius ? "text-nonveg" : "text-muted"
                        }`}
                      >
                        {distanceKm.toFixed(1)} km / {radiusKm} km max
                      </span>
                    )}
                  </div>

                  {geoNotice && (
                    <p className="text-[11px] font-medium text-muted" aria-live="polite">
                      {geoNotice}
                    </p>
                  )}

                  {outOfRadius && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-md border border-nonveg/30 bg-surface p-2.5 text-xs font-semibold text-nonveg"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        Outside this kitchen&apos;s {radiusKm} km delivery radius (server enforces
                        422). Move your pin closer to order.
                      </span>
                    </div>
                  )}

                  {showMap && (
                    <LiveMap
                      fitKey={`checkout-${cart.restaurant?.restaurant_id || ""}`}
                      restaurant={
                        rstMeta?.location || cart.restaurant?.location
                          ? {
                              lat: (rstMeta?.location || cart.restaurant!.location!).lat,
                              lng: (rstMeta?.location || cart.restaurant!.location!).lng,
                              label: cart.restaurant?.name,
                            }
                          : null
                      }
                      destination={{ lat, lng, label: "Drop-off" }}
                      onSelectLocation={(newLat, newLng) => {
                        setLat(newLat);
                        setLng(newLng);
                      }}
                      className="h-44 w-full"
                    />
                  )}
                </div>

                {/* COD Notice */}
                <div className="flex items-center justify-between rounded-lg border border-veg/25 bg-brand-50 px-3.5 py-2.5 text-xs font-semibold text-ink">
                  <span className="inline-flex items-center gap-1.5">
                    <Banknote className="h-4 w-4 text-veg" aria-hidden="true" />
                    Payment Method
                  </span>
                  <span className="font-bold text-veg">Cash on Delivery (COD)</span>
                </div>
              </div>
            )}
          </div>

          {cart.items.length > 0 && (
            <div className="space-y-3 border-t border-subtle bg-surface px-5 py-4">
              <div className="space-y-1 text-sm tabular-nums">
                <div className="flex justify-between text-muted">
                  <span>Subtotal</span>
                  <span>&#8377;{subtotal.toFixed(2).replace(/\.00$/, "")}</span>
                </div>
                {packingFee > 0 && (
                  <div className="flex justify-between text-muted">
                    <span>Packing fee</span>
                    <span>&#8377;{packingFee}</span>
                  </div>
                )}
                <div className="flex justify-between text-muted">
                  <span>Delivery fee</span>
                  <span>
                    {deliveryFee === 0 ? (
                      <span className="font-bold text-veg">Free</span>
                    ) : (
                      `₹${deliveryFee}`
                    )}
                  </span>
                </div>
                <div className="flex justify-between border-t border-subtle pt-2 text-base font-extrabold text-ink">
                  <span>Total (server-verified)</span>
                  <span>&#8377;{total.toFixed(2).replace(/\.00$/, "")}</span>
                </div>
              </div>

              {metaWarning && (
                <p className="rounded-md border border-subtle bg-hero px-3 py-2 text-[11px] font-medium text-muted">
                  {metaWarning}
                </p>
              )}

              {error && (
                <p
                  role="alert"
                  aria-live="polite"
                  className="rounded-md border border-nonveg/25 bg-hero px-3 py-2 text-xs font-semibold text-nonveg"
                >
                  {error}
                </p>
              )}

              <button
                type="button"
                disabled={submitting}
                onClick={handleCheckout}
                className="w-full rounded-pill bg-brand-600 py-3 text-sm font-bold text-white shadow-card transition hover:bg-brand-700 disabled:opacity-60"
              >
                {submitting
                  ? "Placing Order..."
                  : user
                    ? "Place COD Order"
                    : "Sign in to Checkout"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );

  // Use Radix Dialog on desktop (right slide-over) and Vaul Drawer on mobile (bottom sheet).
  if (isDesktop) {
    return (
      <Dialog.Root open={isOpen} onOpenChange={(open) => !open && handleClose()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-ink/45 backdrop-blur-[2px]" />
          <Dialog.Content
            aria-label="Shopping cart and checkout"
            className="animate-sheet-up fixed bottom-0 right-0 top-0 z-50 w-full max-w-md overflow-hidden border-l border-subtle bg-surface shadow-float outline-none"
          >
            {innerContent}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  return (
    <Drawer.Root open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-ink/45 backdrop-blur-[2px]" />
        <Drawer.Content
          aria-label="Shopping cart and checkout"
          className="fixed bottom-0 left-0 right-0 z-50 flex max-h-[92vh] flex-col overflow-hidden rounded-t-xl border-t border-subtle bg-surface shadow-float outline-none"
        >
          <div className="mx-auto mt-2.5 h-1.5 w-12 shrink-0 rounded-pill bg-subtle" />
          <div className="min-h-0 flex-1">{innerContent}</div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
