import { useCallback, useEffect, useState } from "react";
import { Shield, Store } from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "../../api/client";
import { orderApi, restaurantApi } from "../../api/endpoints";
import { statusBadgeClasses } from "../../components/StatusStepper";
import type { Order, Restaurant } from "../../types";

export function AdminDashboardPage() {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedRstId, setSelectedRstId] = useState("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [readyPool, setReadyPool] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [openRes, closedRes, poolRes] = await Promise.all([
        restaurantApi.list({ limit: 50, is_open: "OPEN" }),
        restaurantApi.list({ limit: 50, is_open: "CLOSED" }),
        orderApi.listAvailable({ limit: 50 }),
      ]);
      const seen = new Set<string>();
      const merged: Restaurant[] = [];
      for (const rst of [...openRes.items, ...closedRes.items]) {
        if (!seen.has(rst.restaurant_id)) {
          seen.add(rst.restaurant_id);
          merged.push(rst);
        }
      }
      setRestaurants(merged);
      setReadyPool(poolRes.items);
      if (!selectedRstId && merged.length > 0) {
        setSelectedRstId(merged[0].restaurant_id);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Failed to load admin overview.";
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [selectedRstId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!selectedRstId) return;
    orderApi
      .listByRestaurant(selectedRstId, { limit: 50 })
      .then((res) => setOrders(res.items))
      .catch((err) => {
        const msg =
          err instanceof ApiError ? err.message : "Failed to load restaurant orders.";
        setError(msg);
        toast.error(msg);
      });
  }, [selectedRstId]);

  const openCount = restaurants.filter((r) => r.is_open === "OPEN").length;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink text-white">
            <Shield className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-ink">Admin Overview</h1>
            <p className="text-sm text-muted">Cross-platform restaurant and order inspection</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="rounded-pill border border-subtle bg-surface px-4 py-2 text-xs font-bold text-ink shadow-card hover:bg-hero disabled:opacity-60"
        >
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-nonveg/30 bg-hero px-4 py-3 text-xs font-semibold text-nonveg"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="rounded-pill bg-nonveg px-3 py-1 text-white"
          >
            Retry
          </button>
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-subtle bg-surface p-5 shadow-card">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            Kitchens (Open / Total)
          </p>
          <p className="mt-1 text-3xl font-extrabold tabular-nums text-ink">
            {openCount} / {restaurants.length}
          </p>
        </div>
        <div className="rounded-xl border border-subtle bg-surface p-5 shadow-card">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            Ready For Pickup
          </p>
          <p className="mt-1 text-3xl font-extrabold tabular-nums text-brand-600">
            {readyPool.length}
          </p>
        </div>
        <div className="rounded-xl border border-subtle bg-surface p-5 shadow-card">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            Orders (Selected)
          </p>
          <p className="mt-1 text-3xl font-extrabold tabular-nums text-ink">{orders.length}</p>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        {restaurants.map((r) => (
          <button
            key={r.restaurant_id}
            type="button"
            onClick={() => setSelectedRstId(r.restaurant_id)}
            className={`inline-flex items-center gap-1.5 rounded-pill border px-3.5 py-2 text-xs font-semibold transition ${
              selectedRstId === r.restaurant_id
                ? "border-ink bg-ink text-white"
                : "border-subtle bg-surface text-ink hover:bg-hero"
            }`}
          >
            <Store className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{r.name}</span>
            <span
              className={`h-2 w-2 rounded-pill ${
                r.is_open === "OPEN" ? "bg-veg" : "bg-nonveg"
              }`}
            />
          </button>
        ))}
      </div>

      <div className="mt-6 overflow-x-auto rounded-xl border border-subtle bg-surface shadow-card">
        <table className="min-w-full divide-y divide-subtle text-sm">
          <thead className="bg-canvas text-left text-xs font-semibold uppercase text-muted">
            <tr>
              <th className="px-4 py-3">Order ID</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Rider</th>
              <th className="px-4 py-3">Total</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-subtle/60">
            {orders.map((order) => (
              <tr key={order.order_id}>
                <td className="px-4 py-3 font-mono text-xs text-ink">{order.order_id}</td>
                <td className="px-4 py-3 text-ink">{order.customer_name || "-"}</td>
                <td className="px-4 py-3 text-muted">{order.rider_name || "Unassigned"}</td>
                <td className="px-4 py-3 font-semibold tabular-nums text-ink">
                  &#8377;{order.total_amount ?? "--"}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-pill px-2 py-0.5 text-[10px] font-bold ring-1 ${statusBadgeClasses(order.status)}`}
                  >
                    {order.status}
                  </span>
                </td>
              </tr>
            ))}
            {orders.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted">
                  No orders found for the selected restaurant.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
