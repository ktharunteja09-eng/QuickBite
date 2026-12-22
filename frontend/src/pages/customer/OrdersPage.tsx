import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Clock, MapPin, Navigation, XCircle } from "lucide-react";
import { ApiError } from "../../api/client";
import { orderApi } from "../../api/endpoints";
import { LiveMap } from "../../components/LiveMap";
import { StatusStepper, statusBadgeClasses } from "../../components/StatusStepper";
import { useSocket, useSocketRoom } from "../../context/SocketContext";
import type { Order, OrderStatus, RiderLocation } from "../../types";

const TERMINAL_STATUSES = new Set<OrderStatus>(["DELIVERED", "CANCELLED", "REJECTED"]);

export function OrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { socket } = useSocket();

  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get("selected"));
  const [detail, setDetail] = useState<Order | null>(null);
  const [liveLoc, setLiveLoc] = useState<RiderLocation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const loadList = useCallback(async () => {
    try {
      const res = await orderApi.listMine({ limit: 30 });
      setOrders(res.items);
      if (!selectedId && res.items.length > 0) {
        setSelectedId(res.items[0].order_id);
      }
    } catch {
      setError("Failed to load orders.");
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  const loadDetail = useCallback(async (orderId: string) => {
    try {
      const res = await orderApi.detail(orderId);
      setDetail(res.order);
      setLiveLoc(res.order.rider_location || null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load order details.");
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedId) {
      setSearchParams({ selected: selectedId }, { replace: true });
      void loadDetail(selectedId);
    }
  }, [selectedId, loadDetail, setSearchParams]);

  useSocketRoom(
    "join_order",
    "leave_order",
    selectedId ? { order_id: selectedId } : null,
    Boolean(selectedId),
  );

  useEffect(() => {
    if (!socket || !selectedId) return;

    const handleUpdated = (payload: {
      order_id: string;
      status: OrderStatus;
      updated_at?: string;
      rider_name?: string;
    }) => {
      if (payload.order_id !== selectedId) return;
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              status: payload.status,
              updated_at: payload.updated_at ?? prev.updated_at,
              rider_name: payload.rider_name ?? prev.rider_name,
            }
          : prev,
      );
      setOrders((prev) =>
        prev.map((o) =>
          o.order_id === payload.order_id ? { ...o, status: payload.status } : o,
        ),
      );
    };

    const handleLocation = (snapshot: RiderLocation) => {
      if (snapshot.order_id === selectedId) {
        setLiveLoc(snapshot);
      }
    };

    socket.on("order:updated", handleUpdated);
    socket.on("order:cancelled", handleUpdated);
    socket.on("rider:location", handleLocation);

    return () => {
      socket.off("order:updated", handleUpdated);
      socket.off("order:cancelled", handleUpdated);
      socket.off("rider:location", handleLocation);
    };
  }, [socket, selectedId]);

  const handleCancel = async () => {
    if (!detail) return;
    setCancelling(true);
    setError(null);
    try {
      const res = await orderApi.cancel(detail.order_id);
      setDetail(res.order);
      setOrders((prev) =>
        prev.map((o) => (o.order_id === detail.order_id ? { ...o, status: res.order.status } : o)),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not cancel order.");
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-extrabold tracking-tight text-ink">My Orders & Live Tracker</h1>

      {error && (
        <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="mt-6 h-64 animate-pulse rounded-2xl bg-stone-200/70" />
      ) : orders.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-stone-200 bg-white p-12 text-center text-stone-500">
          You have not placed any orders yet.
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-3">
            {orders.map((order) => (
              <button
                key={order.order_id}
                type="button"
                onClick={() => setSelectedId(order.order_id)}
                className={`w-full rounded-2xl border p-4 text-left transition ${
                  selectedId === order.order_id
                    ? "border-brand-600 bg-brand-50/60 shadow-card"
                    : "border-stone-200 bg-white hover:bg-stone-50"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-bold text-ink">{order.restaurant_name || order.restaurant_id}</p>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${statusBadgeClasses(order.status)}`}
                  >
                    {order.status}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between text-xs text-stone-500">
                  <span className="font-mono">{order.order_id}</span>
                  <span className="font-bold text-ink">&#8377;{order.total_amount}</span>
                </div>
              </button>
            ))}
          </div>

          <div className="lg:col-span-2">
            {detail && (
              <div className="space-y-5 rounded-2xl border border-stone-200 bg-white p-6 shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-xs text-stone-400">{detail.order_id}</p>
                    <h2 className="text-xl font-bold text-ink">{detail.restaurant_name}</h2>
                    {detail.rider_name && (
                      <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-blue-700">
                        <Navigation className="h-3.5 w-3.5" />
                        Rider: {detail.rider_name}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {!TERMINAL_STATUSES.has(detail.status) && (
                      <span className="inline-flex items-center gap-1 rounded-xl bg-hero px-3 py-1.5 text-xs font-bold text-ink">
                        <Clock className="h-3.5 w-3.5 text-brand-600" />
                        ETA {liveLoc?.eta_minutes ?? detail.eta_minutes ?? "--"} min
                      </span>
                    )}
                    {detail.status === "PLACED" && (
                      <button
                        type="button"
                        disabled={cancelling}
                        onClick={handleCancel}
                        className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-60"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Cancel
                      </button>
                    )}
                  </div>
                </div>

                <StatusStepper status={detail.status} />

                <LiveMap
                  fitKey={detail.order_id}
                  restaurant={
                    detail.restaurant_location
                      ? {
                          lat: detail.restaurant_location.lat,
                          lng: detail.restaurant_location.lng,
                          label: detail.restaurant_name || "Restaurant",
                        }
                      : null
                  }
                  destination={
                    detail.delivery_address
                      ? {
                          lat: detail.delivery_address.lat,
                          lng: detail.delivery_address.lng,
                          label: detail.delivery_address.street,
                        }
                      : null
                  }
                  rider={
                    liveLoc && !TERMINAL_STATUSES.has(detail.status)
                      ? {
                          lat: liveLoc.lat,
                          lng: liveLoc.lng,
                          label: detail.rider_name || "Rider",
                        }
                      : null
                  }
                  className="h-72 w-full"
                />

                {detail.delivery_address && (
                  <p className="flex items-center gap-1.5 text-xs text-stone-600">
                    <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                    Delivering to: {detail.delivery_address.street}
                  </p>
                )}

                <div className="rounded-xl border border-stone-100 bg-canvas p-4">
                  <ul className="space-y-1.5 text-sm">
                    {(detail.items || []).map((item) => (
                      <li key={item.item_id} className="flex justify-between">
                        <span>
                          {item.quantity}x {item.name}
                        </span>
                        <span className="font-medium">
                          &#8377;{(item.unit_price * item.quantity).toFixed(2).replace(/\.00$/, "")}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3 flex justify-between border-t border-stone-200 pt-2 text-sm font-bold text-ink">
                    <span>Total (incl. &#8377;{detail.delivery_fee ?? 40} delivery)</span>
                    <span>&#8377;{detail.total_amount}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
