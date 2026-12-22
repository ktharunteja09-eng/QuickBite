import { useEffect, useState } from "react";
import { Shield, Store } from "lucide-react";
import { orderApi, restaurantApi } from "../../api/endpoints";
import { statusBadgeClasses } from "../../components/StatusStepper";
import type { Order, Restaurant } from "../../types";

export function AdminDashboardPage() {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedRstId, setSelectedRstId] = useState("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [readyPool, setReadyPool] = useState<Order[]>([]);

  useEffect(() => {
    void Promise.all([
      restaurantApi.list({ limit: 50, is_open: "OPEN" }),
      orderApi.listAvailable({ limit: 20 }),
    ]).then(([rstRes, poolRes]) => {
      setRestaurants(rstRes.items);
      setReadyPool(poolRes.items);
      if (rstRes.items.length > 0) setSelectedRstId(rstRes.items[0].restaurant_id);
    });
  }, []);

  useEffect(() => {
    if (!selectedRstId) return;
    void orderApi.listByRestaurant(selectedRstId, { limit: 30 }).then((res) => setOrders(res.items));
  }, [selectedRstId]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink text-white">
          <Shield className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">Admin Overview</h1>
          <p className="text-sm text-stone-500">Cross-platform restaurant and order inspection</p>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-card">
          <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            Open Restaurants
          </p>
          <p className="mt-1 text-3xl font-extrabold text-ink">{restaurants.length}</p>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-card">
          <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            Ready For Pickup
          </p>
          <p className="mt-1 text-3xl font-extrabold text-brand-600">{readyPool.length}</p>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-card">
          <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            Orders (Selected)
          </p>
          <p className="mt-1 text-3xl font-extrabold text-ink">{orders.length}</p>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        {restaurants.map((r) => (
          <button
            key={r.restaurant_id}
            type="button"
            onClick={() => setSelectedRstId(r.restaurant_id)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold ${
              selectedRstId === r.restaurant_id
                ? "border-ink bg-ink text-white"
                : "border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
            }`}
          >
            <Store className="h-3.5 w-3.5" />
            {r.name}
          </button>
        ))}
      </div>

      <div className="mt-6 overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-card">
        <table className="min-w-full divide-y divide-stone-200 text-sm">
          <thead className="bg-canvas text-left text-xs font-semibold uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">Order ID</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Rider</th>
              <th className="px-4 py-3">Total</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {orders.map((order) => (
              <tr key={order.order_id}>
                <td className="px-4 py-3 font-mono text-xs">{order.order_id}</td>
                <td className="px-4 py-3">{order.customer_name || "-"}</td>
                <td className="px-4 py-3">{order.rider_name || "Unassigned"}</td>
                <td className="px-4 py-3 font-semibold">&#8377;{order.total_amount}</td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${statusBadgeClasses(order.status)}`}
                  >
                    {order.status}
                  </span>
                </td>
              </tr>
            ))}
            {orders.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-stone-500">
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
