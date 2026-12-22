import { useCallback, useEffect, useRef, useState } from "react";
import { Bike, MapPin, Navigation, Play, Square } from "lucide-react";
import { ApiError } from "../../api/client";
import { orderApi } from "../../api/endpoints";
import { LiveMap } from "../../components/LiveMap";
import { statusBadgeClasses } from "../../components/StatusStepper";
import { useSocket, useSocketRoom } from "../../context/SocketContext";
import type { Order, RiderLocation } from "../../types";

export function RiderPortalPage() {
  const { socket, connected } = useSocket();

  const [available, setAvailable] = useState<Order[]>([]);
  const [focusedPickupId, setFocusedPickupId] = useState<string | null>(null);
  const [myDeliveries, setMyDeliveries] = useState<Order[]>([]);
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [currentLoc, setCurrentLoc] = useState<RiderLocation | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [geoActive, setGeoActive] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const simTimerRef = useRef<number | null>(null);
  const geoWatchRef = useRef<number | null>(null);

  const notify = (type: "ok" | "err", text: string) => {
    setToast({ type, text });
    window.setTimeout(() => setToast(null), 4000);
  };

  const loadPools = useCallback(async () => {
    try {
      const [availRes, myRes] = await Promise.all([
        orderApi.listAvailable({ limit: 20 }),
        orderApi.listRiderMine({ limit: 20 }),
      ]);
      setAvailable(availRes.items);
      setMyDeliveries(myRes.items);
      const live = myRes.items.find((o) =>
        ["RIDER_ASSIGNED", "PICKED_UP"].includes(o.status),
      );
      if (live) {
        const detail = await orderApi.detail(live.order_id);
        setActiveOrder(detail.order);
        setCurrentLoc(detail.order.rider_location || null);
      }
    } catch {
      notify("err", "Failed to load rider queues.");
    }
  }, []);

  useEffect(() => {
    void loadPools();
  }, [loadPools]);

  useSocketRoom("join_riders_pool", "leave_riders_pool", {}, true);

  useEffect(() => {
    if (!socket) return;

    const handleReady = (order: Order) => {
      setAvailable((prev) => [order, ...prev.filter((o) => o.order_id !== order.order_id)]);
    };

    const handleClaimed = (payload: { order_id: string }) => {
      setAvailable((prev) => prev.filter((o) => o.order_id !== payload.order_id));
    };

    socket.on("order:ready", handleReady);
    socket.on("order:claimed", handleClaimed);

    return () => {
      socket.off("order:ready", handleReady);
      socket.off("order:claimed", handleClaimed);
    };
  }, [socket]);

  const stopTracking = useCallback(() => {
    if (simTimerRef.current !== null) {
      window.clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    if (geoWatchRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(geoWatchRef.current);
      geoWatchRef.current = null;
    }
    setSimulating(false);
    setGeoActive(false);
  }, []);

  useEffect(() => () => stopTracking(), [stopTracking]);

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

  const handleClaim = async (orderId: string) => {
    try {
      const res = await orderApi.claim(orderId);
      setAvailable((prev) => prev.filter((o) => o.order_id !== orderId));
      setActiveOrder(res.order);
      setMyDeliveries((prev) => [res.order, ...prev.filter((o) => o.order_id !== orderId)]);
      notify("ok", `Claimed order ${orderId}.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setAvailable((prev) => prev.filter((o) => o.order_id !== orderId));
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
        setCurrentLoc(null);
        notify("ok", "Delivery marked as completed!");
      } else {
        setActiveOrder(res.order);
        notify("ok", "Order marked as picked up.");
      }
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Action failed.");
    }
  };

  const toggleSimulateRoute = () => {
    if (!activeOrder?.delivery_address) return;
    if (simulating) {
      stopTracking();
      return;
    }
    stopTracking();
    const startLat = currentLoc?.lat ?? activeOrder.restaurant_location?.lat ?? 13.6355;
    const startLng = currentLoc?.lng ?? activeOrder.restaurant_location?.lng ?? 79.425;
    const targetLat = activeOrder.delivery_address.lat;
    const targetLng = activeOrder.delivery_address.lng;
    const totalSteps = 12;
    let step = 0;

    setSimulating(true);
    void publishLocation(activeOrder.order_id, startLat, startLng, 26);

    // Emit smoothly every 2s (>= 1.5s backend throttle safe).
    simTimerRef.current = window.setInterval(() => {
      step += 1;
      const ratio = Math.min(step / totalSteps, 1);
      const lat = Number((startLat + (targetLat - startLat) * ratio).toFixed(6));
      const lng = Number((startLng + (targetLng - startLng) * ratio).toFixed(6));
      void publishLocation(activeOrder.order_id, lat, lng, 26);
      if (step >= totalSteps) {
        stopTracking();
        notify("ok", "Simulated route reached destination.");
      }
    }, 2000);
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
    stopTracking();
    setGeoActive(true);
    let lastEmit = 0;
    geoWatchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastEmit < 2000) return;
        lastEmit = now;
        void publishLocation(activeOrder.order_id, pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        notify("err", "Unable to read browser location permission.");
        stopTracking();
      },
      { enableHighAccuracy: true },
    );
  };

  const focusedPickup =
    available.find((o) => o.order_id === focusedPickupId) || available[0] || null;
  const mapOrder = activeOrder || focusedPickup;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white">
          <Bike className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">Rider Portal</h1>
          <p className="text-sm text-stone-500">Claim ready pickups and stream live GPS</p>
        </div>
      </div>

      {toast && (
        <div
          className={`mt-4 rounded-xl border px-4 py-2.5 text-sm font-medium ${
            toast.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {toast.text}
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <h2 className="text-lg font-bold text-ink">Available Pickups ({available.length})</h2>
          {available.length === 0 ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center text-sm text-stone-500">
              No ready orders right now. Stay online for live alerts!
            </div>
          ) : (
            <div className="space-y-3">
              {available.map((order) => {
                const isFocused = !activeOrder && focusedPickup?.order_id === order.order_id;
                return (
                  <div
                    key={order.order_id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setFocusedPickupId(order.order_id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") setFocusedPickupId(order.order_id);
                    }}
                    className={`flex cursor-pointer items-center justify-between gap-4 rounded-2xl border p-4 shadow-card transition ${
                      isFocused
                        ? "border-brand-600 bg-brand-50/70 ring-2 ring-brand-50"
                        : "border-subtle bg-surface hover:bg-hero/40"
                    }`}
                  >
                    <div>
                      <p className="font-bold text-ink">{order.restaurant_name}</p>
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-muted">
                        <MapPin className="h-3.5 w-3.5 text-brand-600" />
                        {order.restaurant_location?.address || "Pickup location"}
                      </p>
                      <p className="mt-1 text-xs font-semibold text-veg">
                        Fee: &#8377;{order.delivery_fee ?? 40} · ETA {order.eta_minutes ?? "--"} min
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleClaim(order.order_id);
                      }}
                      className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white hover:bg-brand-700"
                    >
                      Claim
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-4">
            <h2 className="text-lg font-bold text-ink">My Recent Deliveries</h2>
            <ul className="mt-3 space-y-2">
              {myDeliveries.map((d) => (
                <li
                  key={d.order_id}
                  className="flex items-center justify-between rounded-xl border border-stone-200 bg-white px-4 py-3 text-xs"
                >
                  <span className="font-semibold text-ink">
                    {d.restaurant_name || d.order_id}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-bold ring-1 ${statusBadgeClasses(d.status)}`}
                  >
                    {d.status}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="space-y-4">
          <h2 className="text-lg font-bold text-ink">
            {activeOrder ? "Active Delivery" : "Live Route & Pickup Map"}
          </h2>
          {!mapOrder ? (
            <div className="rounded-2xl border border-subtle bg-surface p-10 text-center text-sm text-muted">
              No active deliveries or open pickups to show on the map yet.
            </div>
          ) : (
            <div className="space-y-4 rounded-2xl border border-subtle bg-surface p-5 shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-xs text-muted">{mapOrder.order_id}</p>
                  <h3 className="text-lg font-bold text-ink">{mapOrder.restaurant_name}</h3>
                  {activeOrder?.delivery_address ? (
                    <p className="text-xs text-muted">
                      Drop-off: {activeOrder.delivery_address.street}
                    </p>
                  ) : (
                    <p className="text-xs text-muted">
                      Pickup preview: {mapOrder.restaurant_location?.address || "Restaurant pin"}
                    </p>
                  )}
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${statusBadgeClasses(mapOrder.status)}`}
                >
                  {mapOrder.status}
                </span>
              </div>

              <LiveMap
                fitKey={`${activeOrder ? "active" : "idle"}-${mapOrder.order_id}`}
                restaurant={
                  mapOrder.restaurant_location
                    ? {
                        lat: mapOrder.restaurant_location.lat,
                        lng: mapOrder.restaurant_location.lng,
                        label: mapOrder.restaurant_name || "Pickup",
                      }
                    : null
                }
                destination={
                  activeOrder?.delivery_address
                    ? {
                        lat: activeOrder.delivery_address.lat,
                        lng: activeOrder.delivery_address.lng,
                        label: "Customer",
                      }
                    : null
                }
                rider={
                  activeOrder && currentLoc
                    ? { lat: currentLoc.lat, lng: currentLoc.lng, label: "You" }
                    : null
                }
                className="h-72 w-full"
              />

              {activeOrder ? (
                <>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={toggleSimulateRoute}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold ${
                        simulating
                          ? "bg-red-600 text-white"
                          : "bg-blue-600 text-white hover:bg-blue-700"
                      }`}
                    >
                      {simulating ? (
                        <Square className="h-3.5 w-3.5" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      {simulating ? "Stop Simulation" : "Simulate Live Route"}
                    </button>
                    <button
                      type="button"
                      onClick={toggleBrowserGeo}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold ${
                        geoActive
                          ? "border-emerald-600 bg-emerald-50 text-emerald-700"
                          : "border-subtle bg-surface text-ink hover:bg-hero"
                      }`}
                    >
                      <Navigation className="h-3.5 w-3.5" />
                      {geoActive ? "GPS Active" : "Use Browser GPS"}
                    </button>
                  </div>

                  <div className="flex gap-2 border-t border-subtle pt-3">
                    {activeOrder.status === "RIDER_ASSIGNED" && (
                      <button
                        type="button"
                        onClick={() => void handleAdvance("pickup")}
                        className="flex-1 rounded-xl bg-brand-600 py-2.5 text-sm font-bold text-white hover:bg-brand-700"
                      >
                        Pick Up Order
                      </button>
                    )}
                    {activeOrder.status === "PICKED_UP" && (
                      <button
                        type="button"
                        onClick={() => void handleAdvance("complete")}
                        className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
                      >
                        Mark Delivered
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleClaim(mapOrder.order_id)}
                  className="w-full rounded-xl bg-brand-600 py-2.5 text-sm font-bold text-white hover:bg-brand-700"
                >
                  Claim {mapOrder.restaurant_name} Pickup
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
