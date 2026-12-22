import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Bike,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  MapPin,
  Navigation,
  PackageCheck,
  Power,
  Square,
} from "lucide-react";
import { ApiError } from "../../api/client";
import { orderApi } from "../../api/endpoints";
import { BrandArt } from "../../components/BrandArt";
import { LiveMap } from "../../components/LiveMap";
import { SlideToClaim } from "../../components/SlideToClaim";
import { SlideToConfirm } from "../../components/SlideToConfirm";
import { statusBadgeClasses } from "../../components/StatusStepper";
import { useSocket, useSocketRoom } from "../../context/SocketContext";
import type { Order, RiderLocation } from "../../types";
import { haversineKm } from "../../utils/eta";
import {
  getRiderMissionStep,
  googleMapsDirectionsUrl,
  isSameLocalDay,
  shortOrderCode,
} from "../../utils/partner";
import { extractLocality } from "../../utils/timeOfDay";

const GPS_THROTTLE_MS = 3000;

export function RiderPortalPage() {
  const { socket, connected } = useSocket();

  const [onDuty, setOnDuty] = useState(true);
  const [available, setAvailable] = useState<Order[]>([]);
  const [exitingIds, setExitingIds] = useState<Set<string>>(() => new Set());
  const [focusedPickupId, setFocusedPickupId] = useState<string | null>(null);
  const [myDeliveries, setMyDeliveries] = useState<Order[]>([]);
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [currentLoc, setCurrentLoc] = useState<RiderLocation | null>(null);
  const [geoActive, setGeoActive] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [devPingStep, setDevPingStep] = useState(1);

  // Order Bag Checklist state
  const [bagOpen, setBagOpen] = useState(true);
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});

  const geoWatchRef = useRef<number | null>(null);
  const isLocalHost =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

  const notify = useCallback((type: "ok" | "err", text: string) => {
    if (type === "ok") toast.success(text);
    else toast.error(text);
  }, []);

  const animateRemoveAvailable = useCallback((orderId: string) => {
    setExitingIds((prev) => {
      const next = new Set(prev);
      next.add(orderId);
      return next;
    });
    window.setTimeout(() => {
      setAvailable((prev) => prev.filter((o) => o.order_id !== orderId));
      setExitingIds((prev) => {
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
    }, 260);
  }, []);

  const loadPools = useCallback(async () => {
    setLoadError(null);
    try {
      const [availRes, myRes] = await Promise.all([
        orderApi.listAvailable({ limit: 20 }),
        orderApi.listRiderMine({ limit: 30 }),
      ]);
      setAvailable(availRes.items);
      setMyDeliveries(myRes.items);
      const live = myRes.items.find((o) => ["RIDER_ASSIGNED", "PICKED_UP"].includes(o.status));
      if (live) {
        const detail = await orderApi.detail(live.order_id);
        setActiveOrder(detail.order);
        setCurrentLoc(detail.order.rider_location || null);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Failed to load rider queues.";
      setLoadError(msg);
      notify("err", msg);
    }
  }, [notify]);

  useEffect(() => {
    void loadPools();
  }, [loadPools]);

  useSocketRoom("join_riders_pool", "leave_riders_pool", {}, onDuty);

  useEffect(() => {
    if (!socket) return;

    const handleReady = (order: Order) => {
      if (!onDuty) return;
      setAvailable((prev) => [order, ...prev.filter((o) => o.order_id !== order.order_id)]);
      notify("ok", `New pickup ready at ${order.restaurant_name || "kitchen"}!`);
    };

    const handleClaimed = (payload: { order_id: string }) => {
      setAvailable((prev) => {
        if (!prev.some((o) => o.order_id === payload.order_id)) return prev;
        animateRemoveAvailable(payload.order_id);
        notify("err", `Order ${shortOrderCode(payload.order_id)} was claimed.`);
        return prev;
      });
    };

    socket.on("order:ready", handleReady);
    socket.on("order:claimed", handleClaimed);

    return () => {
      socket.off("order:ready", handleReady);
      socket.off("order:claimed", handleClaimed);
    };
  }, [socket, onDuty, animateRemoveAvailable, notify]);

  const stopTracking = useCallback(() => {
    if (geoWatchRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(geoWatchRef.current);
      geoWatchRef.current = null;
    }
    setGeoActive(false);
  }, []);

  useEffect(() => () => stopTracking(), [stopTracking]);

  const handleToggleDuty = () => {
    setOnDuty((prev) => {
      const next = !prev;
      if (!next) {
        stopTracking();
        notify("ok", "You are now Off Duty.");
      } else {
        notify("ok", "You are now On Duty.");
        void loadPools();
      }
      return next;
    });
  };

  const publishLocation = useCallback(
    async (orderId: string, lat: number, lng: number, speedKmh = 24) => {
      const payload = { order_id: orderId, lat, lng, speed_kmh: speedKmh };
      setCurrentLoc({ order_id: orderId, lat, lng, updated_at: new Date().toISOString() });
      if (socket && connected) {
        socket.emit("rider:location", payload);
      } else {
        try {
          await orderApi.postRiderLocation(orderId, { lat, lng, speed_kmh: speedKmh });
        } catch {
          // Ignore transient throttled pings.
        }
      }
    },
    [socket, connected],
  );

  const sendDevLocalGpsPing = () => {
    if (!activeOrder) return;
    const start = activeOrder.restaurant_location;
    const end = activeOrder.delivery_address;
    const ratio = (devPingStep % 5) / 4;
    const lat =
      start && end
        ? Number((start.lat + (end.lat - start.lat) * ratio).toFixed(6))
        : start?.lat ?? end?.lat ?? 13.6288;
    const lng =
      start && end
        ? Number((start.lng + (end.lng - start.lng) * ratio).toFixed(6))
        : start?.lng ?? end?.lng ?? 79.4192;
    setDevPingStep((s) => s + 1);
    void publishLocation(activeOrder.order_id, lat, lng, 26);
    notify("ok", "Sent live GPS coordinates.");
  };

  const toggleBrowserGeo = () => {
    if (!activeOrder) return;
    if (geoActive) {
      stopTracking();
      return;
    }
    if (!navigator.geolocation) {
      notify("err", "Geolocation is not supported in this browser.");
      return;
    }
    if (!window.isSecureContext && !isLocalHost) {
      notify("err", "Real GPS watchPosition requires an HTTPS context.");
      return;
    }

    let lastSent = 0;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastSent < GPS_THROTTLE_MS) return;
        lastSent = now;
        const speedKmh =
          typeof pos.coords.speed === "number" && pos.coords.speed >= 0
            ? Math.min(150, pos.coords.speed * 3.6)
            : 20;
        void publishLocation(
          activeOrder.order_id,
          Number(pos.coords.latitude.toFixed(6)),
          Number(pos.coords.longitude.toFixed(6)),
          Math.round(speedKmh),
        );
      },
      () => {
        notify("err", "GPS permission denied or signal unavailable.");
        stopTracking();
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 },
    );

    geoWatchRef.current = watchId;
    setGeoActive(true);
  };

  const handleClaim = async (orderId: string) => {
    if (!onDuty) {
      notify("err", "Switch On Duty to claim pickups.");
      return;
    }
    try {
      const res = await orderApi.claim(orderId);
      animateRemoveAvailable(orderId);
      setActiveOrder(res.order);
      setCheckedItems({});
      setMyDeliveries((prev) => [res.order, ...prev.filter((o) => o.order_id !== orderId)]);
      notify("ok", `Claimed order ${shortOrderCode(orderId)}.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        animateRemoveAvailable(orderId);
        notify("err", "Another rider already claimed this order.");
      } else {
        notify("err", err instanceof ApiError ? err.message : "Could not claim order.");
      }
    }
  };

  const handleAdvance = async (action: "pickup" | "complete") => {
    if (!activeOrder) return;
    try {
      const res =
        action === "pickup"
          ? await orderApi.pickup(activeOrder.order_id)
          : await orderApi.complete(activeOrder.order_id);

      setMyDeliveries((prev) =>
        prev.map((o) => (o.order_id === res.order.order_id ? res.order : o)),
      );
      if (action === "complete") {
        stopTracking();
        setActiveOrder(null);
        setCheckedItems({});
        notify("ok", "Delivery completed!");
      } else {
        setActiveOrder(res.order);
        notify("ok", "Pickup confirmed. Head to customer!");
      }
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Could not advance order.");
    }
  };

  const deliveredToday = useMemo(
    () =>
      myDeliveries.filter((d) => d.status === "DELIVERED" && isSameLocalDay(d.created_at)).length,
    [myDeliveries],
  );

  const focusedPickup =
    available.find((o) => o.order_id === focusedPickupId) || available[0] || null;
  const missionStep = activeOrder ? getRiderMissionStep(activeOrder) : null;
  const navCoords =
    activeOrder && missionStep
      ? missionStep.destinationType === "kitchen"
        ? activeOrder.restaurant_location
        : activeOrder.delivery_address
      : null;

  const gpsStatusLabel = geoActive
    ? isLocalHost
      ? "Dev Location"
      : "GPS Live"
    : "GPS Off";

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Duty Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-subtle bg-surface p-5 shadow-card">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-white shadow-card">
            <Bike className="h-6 w-6" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
              Rider Portal
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 font-bold ${
                  geoActive ? "bg-brand-50 text-veg" : "bg-hero text-muted"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-pill ${
                    geoActive ? "animate-pulse bg-veg" : "bg-muted"
                  }`}
                />
                {gpsStatusLabel}
              </span>
              <span className="tabular-nums text-muted">
                Delivered today: <strong className="text-ink">{deliveredToday}</strong>
              </span>
              <span className="tabular-nums text-muted">
                Active: <strong className="text-ink">{activeOrder ? 1 : 0}</strong>
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleToggleDuty}
          role="switch"
          aria-checked={onDuty}
          className={`inline-flex min-h-[48px] items-center gap-2 rounded-pill px-6 py-2.5 text-sm font-extrabold text-white shadow-card transition ${
            onDuty ? "bg-veg hover:opacity-90" : "bg-ink hover:opacity-90"
          }`}
        >
          <Power className="h-4 w-4" aria-hidden="true" />
          {onDuty ? "On Duty" : "Off Duty"}
        </button>
      </header>

      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-nonveg/30 bg-hero px-4 py-3 text-xs font-semibold text-nonveg"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadPools()}
            className="rounded-pill bg-nonveg px-3.5 py-1.5 text-white hover:opacity-90"
          >
            Retry
          </button>
        </div>
      )}

      {/* Active Mission Mode — Map-first split layout */}
      {activeOrder && missionStep ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <LiveMap
              fitKey={`mission-${activeOrder.order_id}-${missionStep.step}`}
              restaurant={
                activeOrder.restaurant_location
                  ? {
                      lat: activeOrder.restaurant_location.lat,
                      lng: activeOrder.restaurant_location.lng,
                      label: activeOrder.restaurant_name || "Pickup",
                    }
                  : null
              }
              destination={
                activeOrder.delivery_address
                  ? {
                      lat: activeOrder.delivery_address.lat,
                      lng: activeOrder.delivery_address.lng,
                      label: "Customer",
                    }
                  : null
              }
              rider={
                currentLoc
                  ? { lat: currentLoc.lat, lng: currentLoc.lng, label: "You" }
                  : null
              }
              className="h-[44vh] w-full rounded-xl lg:h-[540px]"
            />
          </div>

          <section className="flex flex-col justify-between space-y-4 rounded-xl border border-subtle bg-surface p-5 shadow-float lg:col-span-5">
            <div className="space-y-4">
              {/* 2-Step Mission Header */}
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 rounded-pill bg-brand-50 px-2.5 py-0.5 text-[11px] font-extrabold text-brand-700">
                    Active Mission &middot; {shortOrderCode(activeOrder.order_id)}
                  </span>
                  <h2 className="mt-2 font-display text-lg font-extrabold text-ink">
                    {missionStep.headline}
                  </h2>
                  <p className="mt-1 text-xs text-muted">
                    {missionStep.destinationType === "kitchen"
                      ? activeOrder.restaurant_location?.address || "Head to kitchen pickup pin"
                      : activeOrder.delivery_address?.street || "Head to customer drop-off pin"}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-pill px-2.5 py-0.5 text-[10px] font-bold ring-1 ${statusBadgeClasses(activeOrder.status)}`}
                >
                  {activeOrder.status}
                </span>
              </div>

              {/* Navigation & Live GPS Controls */}
              <div className="grid grid-cols-2 gap-2">
                {navCoords && (
                  <a
                    href={googleMapsDirectionsUrl(navCoords.lat, navCoords.lng)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-pill border border-subtle bg-canvas px-4 py-2 text-xs font-extrabold text-ink transition hover:bg-hero"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                    Navigate
                  </a>
                )}

                <button
                  type="button"
                  onClick={toggleBrowserGeo}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-pill px-4 py-2 text-xs font-extrabold transition ${
                    geoActive
                      ? "border border-veg bg-brand-50 text-veg"
                      : "bg-ink text-white hover:opacity-90"
                  }`}
                >
                  <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                  {geoActive ? "Stop GPS" : "Start Live GPS"}
                </button>
              </div>

              {isLocalHost && (
                <button
                  type="button"
                  onClick={sendDevLocalGpsPing}
                  className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-pill border border-dashed border-brand-200 bg-brand-50 px-4 py-1.5 text-xs font-bold text-brand-700 transition hover:bg-brand-600 hover:text-white"
                >
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  Send Localhost GPS Ping
                </button>
              )}

              {/* Collapsible Order Bag Checklist */}
              {activeOrder.items && activeOrder.items.length > 0 && (
                <div className="rounded-lg border border-subtle bg-canvas">
                  <button
                    type="button"
                    onClick={() => setBagOpen((v) => !v)}
                    aria-expanded={bagOpen}
                    className="flex w-full items-center justify-between px-4 py-3 text-xs font-extrabold text-ink"
                  >
                    <span>Order Bag Checklist ({activeOrder.items.length} items)</span>
                    {bagOpen ? (
                      <ChevronUp className="h-4 w-4 text-muted" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-muted" aria-hidden="true" />
                    )}
                  </button>
                  {bagOpen && (
                    <ul className="divide-y divide-subtle border-t border-subtle px-4">
                      {activeOrder.items.map((item) => {
                        const checked = Boolean(checkedItems[item.item_id]);
                        return (
                          <li key={item.item_id}>
                            <button
                              type="button"
                              onClick={() =>
                                setCheckedItems((prev) => ({
                                  ...prev,
                                  [item.item_id]: !prev[item.item_id],
                                }))
                              }
                              className="flex w-full items-center justify-between py-2.5 text-left text-xs"
                            >
                              <span
                                className={`flex items-center gap-2 font-semibold ${
                                  checked ? "text-muted line-through" : "text-ink"
                                }`}
                              >
                                {checked ? (
                                  <CheckSquare className="h-4 w-4 text-veg" aria-hidden="true" />
                                ) : (
                                  <Square className="h-4 w-4 text-muted" aria-hidden="true" />
                                )}
                                {item.name}
                              </span>
                              <span className="font-bold tabular-nums text-ink">
                                &times;{item.quantity}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* Slide to Confirm Pickup / Delivery */}
            <div className="border-t border-subtle pt-4">
              <SlideToConfirm
                label={missionStep.slideLabel}
                fallbackLabel={
                  missionStep.action === "pickup" ? "Or click to confirm pickup" : "Or click to mark delivered"
                }
                variant={missionStep.action === "complete" ? "veg" : "brand"}
                onConfirm={() => void handleAdvance(missionStep.action)}
              />
            </div>
          </section>
        </div>
      ) : (
        /* Idle State: Available Pickups Radar + Preview Map */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <h2 className="text-lg font-extrabold text-ink">
              Available Pickups <span className="tabular-nums text-muted">({available.length})</span>
            </h2>
            {!onDuty ? (
              <div className="rounded-xl border border-dashed border-subtle bg-surface p-10 text-center shadow-card">
                <p className="text-sm font-bold text-ink">You are Off Duty</p>
                <p className="mt-1 text-xs text-muted">
                  Toggle On Duty above to receive live pickup requests.
                </p>
              </div>
            ) : available.length === 0 ? (
              <div className="rounded-xl border border-dashed border-subtle bg-surface p-10 text-center shadow-card">
                <BrandArt
                  slot="rider"
                  alt="No ready pickups right now"
                  className="mx-auto h-24 w-24 rounded-pill"
                  width={192}
                  height={192}
                />
                <p className="mt-3 text-sm font-bold text-ink">No ready pickups right now</p>
                <p className="mt-1 text-xs text-muted">
                  Stay online — new orders marked Ready for Pickup appear instantly.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {available.map((order) => {
                  const isFocused = focusedPickup?.order_id === order.order_id;
                  const isExiting = exitingIds.has(order.order_id);
                  const locality = extractLocality(order.restaurant_location?.address);
                  const distKm =
                    order.restaurant_location && order.delivery_address
                      ? haversineKm(
                          order.restaurant_location.lat,
                          order.restaurant_location.lng,
                          order.delivery_address.lat,
                          order.delivery_address.lng,
                        )
                      : null;

                  return (
                    <article
                      key={order.order_id}
                      onClick={() => setFocusedPickupId(order.order_id)}
                      className={`space-y-3 rounded-xl border p-4 shadow-card transition ${
                        isExiting ? "animate-card-exit" : ""
                      } ${
                        isFocused
                          ? "border-brand-600 bg-brand-50/50 ring-2 ring-brand-50"
                          : "border-subtle bg-surface hover:bg-hero/50"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate font-display text-base font-extrabold text-ink">
                            {order.restaurant_name}
                          </p>
                          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-brand-600" aria-hidden="true" />
                            {locality || order.restaurant_location?.address || "Pickup pin"}
                          </p>
                          {order.delivery_address?.street && (
                            <p className="mt-0.5 truncate text-[11px] text-muted">
                              Drop: {order.delivery_address.street}
                            </p>
                          )}
                        </div>
                        <div className="shrink-0 text-right text-xs tabular-nums">
                          <p className="font-extrabold text-veg">
                            &#8377;{order.delivery_fee ?? 40} fee
                          </p>
                          <p className="text-muted">
                            {distKm !== null ? `${distKm.toFixed(1)} km · ` : ""}
                            {order.eta_minutes ?? "--"} min
                          </p>
                          {order.items && (
                            <p className="text-[11px] text-muted">{order.items.length} items</p>
                          )}
                        </div>
                      </div>

                      <SlideToClaim
                        disabled={isExiting}
                        onClaim={() => void handleClaim(order.order_id)}
                      />
                    </article>
                  );
                })}
              </div>
            )}

            <div className="pt-2">
              <h2 className="text-lg font-extrabold text-ink">My Recent Deliveries</h2>
              {myDeliveries.length === 0 ? (
                <div className="mt-3 flex items-center gap-3 rounded-xl border border-subtle bg-surface p-5 text-xs text-muted shadow-card">
                  <PackageCheck className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                  Completed deliveries will appear here.
                </div>
              ) : (
                <ul className="mt-3 space-y-2">
                  {myDeliveries.map((d) => (
                    <li
                      key={d.order_id}
                      className="flex items-center justify-between rounded-lg border border-subtle bg-surface px-4 py-3 text-xs shadow-card"
                    >
                      <span className="font-bold text-ink">
                        {d.restaurant_name || shortOrderCode(d.order_id)}
                      </span>
                      <span
                        className={`rounded-pill px-2.5 py-0.5 font-bold ring-1 ${statusBadgeClasses(d.status)}`}
                      >
                        {d.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Idle Map Preview */}
          <div className="space-y-4">
            <h2 className="text-lg font-extrabold text-ink">Pickup Preview Map</h2>
            {!focusedPickup ? (
              <div className="rounded-xl border border-dashed border-subtle bg-surface p-12 text-center shadow-card">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-pill bg-hero text-muted">
                  <Navigation className="h-6 w-6" aria-hidden="true" />
                </span>
                <p className="mt-3 text-sm font-bold text-ink">Map standing by</p>
                <p className="mt-1 text-xs text-muted">
                  Claim an available pickup to start live navigation and GPS streaming.
                </p>
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-subtle bg-surface p-4 shadow-card">
                <p className="font-display text-sm font-bold text-ink">
                  {focusedPickup.restaurant_name}
                </p>
                <LiveMap
                  fitKey={`idle-${focusedPickup.order_id}`}
                  restaurant={
                    focusedPickup.restaurant_location
                      ? {
                          lat: focusedPickup.restaurant_location.lat,
                          lng: focusedPickup.restaurant_location.lng,
                          label: focusedPickup.restaurant_name || "Pickup",
                        }
                      : null
                  }
                  className="h-80 w-full"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
