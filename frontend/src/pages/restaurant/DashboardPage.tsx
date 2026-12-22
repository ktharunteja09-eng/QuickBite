import { useCallback, useEffect, useState } from "react";
import { Plus, Store, Trash2, Upload } from "lucide-react";
import { ApiError } from "../../api/client";
import { orderApi, restaurantApi, uploadFileToPresignedPost } from "../../api/endpoints";
import { statusBadgeClasses } from "../../components/StatusStepper";
import { CITY_PRESETS } from "../../config";
import { useSocket, useSocketRoom } from "../../context/SocketContext";
import type { MenuItem, Order, OrderStatus, Restaurant } from "../../types";

const NEXT_RESTAURANT_ACTIONS: Partial<Record<OrderStatus, Array<{ next: OrderStatus; label: string; style: string }>>> = {
  PLACED: [
    { next: "CONFIRMED", label: "Confirm", style: "bg-emerald-600 text-white hover:bg-emerald-700" },
    { next: "REJECTED", label: "Reject", style: "bg-red-50 text-red-700 ring-1 ring-red-200 hover:bg-red-100" },
  ],
  CONFIRMED: [
    { next: "PREPARING", label: "Start Preparing", style: "bg-brand-600 text-white hover:bg-brand-700" },
  ],
  PREPARING: [
    { next: "READY_FOR_PICKUP", label: "Mark Ready", style: "bg-blue-600 text-white hover:bg-blue-700" },
  ],
};

export function DashboardPage() {
  const { socket } = useSocket();

  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [showCreateRst, setShowCreateRst] = useState(false);

  // Create restaurant form
  const [rstName, setRstName] = useState("");
  const [rstCuisine, setRstCuisine] = useState("");
  const [rstPrep, setRstPrep] = useState(20);
  const [rstAddr, setRstAddr] = useState<string>(CITY_PRESETS[0].street);

  // Add menu item form
  const [itemName, setItemName] = useState("");
  const [itemDesc, setItemDesc] = useState("");
  const [itemPrice, setItemPrice] = useState("199");
  const [itemCategory, setItemCategory] = useState("Main Course");
  const [itemVeg, setItemVeg] = useState(true);
  const [uploadingCover, setUploadingCover] = useState(false);

  const selected = restaurants.find((r) => r.restaurant_id === selectedId) || null;

  const notify = (type: "ok" | "err", text: string) => {
    setToast({ type, text });
    window.setTimeout(() => setToast(null), 4000);
  };

  const loadMine = useCallback(async () => {
    try {
      const res = await restaurantApi.listMine();
      setRestaurants(res.items);
      if (!selectedId && res.items.length > 0) {
        setSelectedId(res.items[0].restaurant_id);
      }
    } catch {
      notify("err", "Failed to load your restaurants.");
    }
  }, [selectedId]);

  const loadSelectedData = useCallback(async (rid: string) => {
    try {
      const [detail, ordRes] = await Promise.all([
        restaurantApi.detail(rid),
        orderApi.listByRestaurant(rid, { limit: 30 }),
      ]);
      setMenu(detail.menu);
      setOrders(ordRes.items);
    } catch {
      notify("err", "Failed to load restaurant menu or orders.");
    }
  }, []);

  useEffect(() => {
    void loadMine();
  }, [loadMine]);

  useEffect(() => {
    if (selectedId) void loadSelectedData(selectedId);
  }, [selectedId, loadSelectedData]);

  useSocketRoom(
    "join_restaurant",
    "leave_restaurant",
    selectedId ? { restaurant_id: selectedId } : null,
    Boolean(selectedId),
  );

  useEffect(() => {
    if (!socket || !selectedId) return;

    const handleCreated = (order: Order) => {
      if (order.restaurant_id !== selectedId) return;
      setOrders((prev) => [order, ...prev.filter((o) => o.order_id !== order.order_id)]);
      notify("ok", `New incoming order ${order.order_id}`);
    };

    const handleUpdated = (payload: {
      order_id: string;
      status: OrderStatus;
      rider_name?: string;
    }) => {
      setOrders((prev) =>
        prev.map((o) =>
          o.order_id === payload.order_id
            ? { ...o, status: payload.status, rider_name: payload.rider_name ?? o.rider_name }
            : o,
        ),
      );
    };

    socket.on("order:created", handleCreated);
    socket.on("order:updated", handleUpdated);
    socket.on("order:cancelled", handleUpdated);

    return () => {
      socket.off("order:created", handleCreated);
      socket.off("order:updated", handleUpdated);
      socket.off("order:cancelled", handleUpdated);
    };
  }, [socket, selectedId]);

  const handleCreateRestaurant = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await restaurantApi.create({
        name: rstName.trim(),
        cuisine: rstCuisine.trim(),
        avg_prep_mins: Number(rstPrep),
        location: { address: rstAddr.trim(), lat: CITY_PRESETS[0].lat, lng: CITY_PRESETS[0].lng },
        is_open: "OPEN",
      });
      setRestaurants((prev) => [res.restaurant, ...prev]);
      setSelectedId(res.restaurant.restaurant_id);
      setRstName("");
      setRstCuisine("");
      setShowCreateRst(false);
      notify("ok", "Restaurant created.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Could not create restaurant.");
    }
  };

  const handleToggleOpen = async () => {
    if (!selected) return;
    const nextOpen = selected.is_open === "OPEN" ? "CLOSED" : "OPEN";
    try {
      const res = await restaurantApi.update(selected.restaurant_id, { is_open: nextOpen });
      setRestaurants((prev) =>
        prev.map((r) => (r.restaurant_id === selected.restaurant_id ? res.restaurant : r)),
      );
      notify("ok", `${selected.name} is now ${nextOpen}.`);
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Could not update status.");
    }
  };

  const handleCoverUpload = async (file: File | undefined) => {
    if (!file || !selected) return;
    setUploadingCover(true);
    try {
      const presigned = await restaurantApi.requestUploadUrl(selected.restaurant_id, {
        content_type: file.type,
        file_size: file.size,
      });
      const objectKey = await uploadFileToPresignedPost(presigned, file);
      const updated = await restaurantApi.update(selected.restaurant_id, {
        cover_image_key: objectKey,
      });
      setRestaurants((prev) =>
        prev.map((r) => (r.restaurant_id === selected.restaurant_id ? updated.restaurant : r)),
      );
      notify("ok", "Cover image uploaded.");
    } catch (err) {
      notify(
        "err",
        err instanceof Error
          ? `${err.message} (S3 upload requires a configured bucket.)`
          : "Image upload unavailable offline.",
      );
    } finally {
      setUploadingCover(false);
    }
  };

  const handleAddMenuItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    try {
      const res = await restaurantApi.addMenuItem(selected.restaurant_id, {
        name: itemName.trim(),
        description: itemDesc.trim(),
        price: Number(itemPrice),
        category: itemCategory.trim(),
        is_veg: itemVeg,
        is_available: true,
      });
      setMenu((prev) => [...prev, res.item]);
      setItemName("");
      setItemDesc("");
      notify("ok", "Menu item added.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Could not add menu item.");
    }
  };

  const handleToggleItemAvailability = async (item: MenuItem) => {
    if (!selected) return;
    try {
      const res = await restaurantApi.updateMenuItem(selected.restaurant_id, item.item_id, {
        is_available: !item.is_available,
      });
      setMenu((prev) => prev.map((m) => (m.item_id === item.item_id ? res.item : m)));
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Could not update item.");
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    if (!selected) return;
    try {
      await restaurantApi.deleteMenuItem(selected.restaurant_id, itemId);
      setMenu((prev) => prev.filter((m) => m.item_id !== itemId));
      notify("ok", "Menu item deleted.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Could not delete item.");
    }
  };

  const handleOrderAction = async (orderId: string, nextStatus: OrderStatus) => {
    try {
      const res = await orderApi.updateStatus(orderId, nextStatus);
      setOrders((prev) => prev.map((o) => (o.order_id === orderId ? res.order : o)));
      notify("ok", `Order moved to ${nextStatus}.`);
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Transition failed.");
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">Restaurant Dashboard</h1>
          <p className="text-sm text-stone-500">Manage live incoming orders, profiles, and menus</p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateRst((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white hover:bg-brand-700"
        >
          <Plus className="h-4 w-4" />
          New Restaurant
        </button>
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

      {showCreateRst && (
        <form
          onSubmit={handleCreateRestaurant}
          className="mt-5 grid grid-cols-1 gap-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-card sm:grid-cols-2 lg:grid-cols-4"
        >
          <input
            required
            placeholder="Restaurant name"
            value={rstName}
            onChange={(e) => setRstName(e.target.value)}
            className="rounded-xl border border-stone-200 px-3 py-2 text-sm"
          />
          <input
            required
            placeholder="Cuisine (e.g. South Indian)"
            value={rstCuisine}
            onChange={(e) => setRstCuisine(e.target.value)}
            className="rounded-xl border border-stone-200 px-3 py-2 text-sm"
          />
          <input
            required
            placeholder="Address"
            value={rstAddr}
            onChange={(e) => setRstAddr(e.target.value)}
            className="rounded-xl border border-stone-200 px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
            <input
              type="number"
              min={5}
              max={180}
              value={rstPrep}
              onChange={(e) => setRstPrep(Number(e.target.value))}
              className="w-20 rounded-xl border border-stone-200 px-2.5 py-2 text-sm"
              title="Average prep mins"
            />
            <button
              type="submit"
              className="flex-1 rounded-xl bg-ink px-4 py-2 text-sm font-bold text-white hover:bg-stone-800"
            >
              Create
            </button>
          </div>
        </form>
      )}

      {restaurants.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-stone-200 bg-white p-12 text-center text-stone-500">
          No restaurants owned by this account yet. Create one above.
        </div>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-2">
            {restaurants.map((r) => (
              <button
                key={r.restaurant_id}
                type="button"
                onClick={() => setSelectedId(r.restaurant_id)}
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition ${
                  selectedId === r.restaurant_id
                    ? "border-brand-600 bg-brand-50 text-brand-700"
                    : "border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
                }`}
              >
                <Store className="h-4 w-4" />
                {r.name}
                <span
                  className={`h-2 w-2 rounded-full ${
                    r.is_open === "OPEN" ? "bg-emerald-500" : "bg-red-500"
                  }`}
                />
              </button>
            ))}
          </div>

          {selected && (
            <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="space-y-4 lg:col-span-2">
                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-card">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold text-ink">{selected.name}</h2>
                      <p className="text-xs text-stone-500">{selected.cuisine}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-stone-200 bg-canvas px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-100">
                        <Upload className="h-3.5 w-3.5" />
                        {uploadingCover ? "Uploading..." : "Upload Cover"}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={(e) => void handleCoverUpload(e.target.files?.[0])}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={handleToggleOpen}
                        className={`rounded-xl px-3.5 py-1.5 text-xs font-bold ${
                          selected.is_open === "OPEN"
                            ? "bg-emerald-600 text-white"
                            : "bg-red-600 text-white"
                        }`}
                      >
                        {selected.is_open} (Toggle)
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-card">
                  <h3 className="text-base font-bold text-ink">Live Incoming Orders</h3>
                  {orders.length === 0 ? (
                    <p className="mt-3 text-sm text-stone-500">No orders yet.</p>
                  ) : (
                    <div className="mt-4 space-y-3">
                      {orders.map((order) => (
                        <div
                          key={order.order_id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-canvas p-4"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-bold text-ink">
                                {order.order_id}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${statusBadgeClasses(order.status)}`}
                              >
                                {order.status}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-stone-600">
                              {order.customer_name || "Customer"} · &#8377;{order.total_amount}
                              {order.rider_name ? ` · Rider: ${order.rider_name}` : ""}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {(NEXT_RESTAURANT_ACTIONS[order.status] || []).map((action) => (
                              <button
                                key={action.next}
                                type="button"
                                onClick={() => void handleOrderAction(order.order_id, action.next)}
                                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${action.style}`}
                              >
                                {action.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-4">
                <form
                  onSubmit={handleAddMenuItem}
                  className="space-y-2.5 rounded-2xl border border-stone-200 bg-white p-5 shadow-card"
                >
                  <h3 className="text-base font-bold text-ink">Add Menu Item</h3>
                  <input
                    required
                    placeholder="Dish name"
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                  />
                  <input
                    placeholder="Description"
                    value={itemDesc}
                    onChange={(e) => setItemDesc(e.target.value)}
                    className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      type="number"
                      step="0.5"
                      min="1"
                      placeholder="Price"
                      value={itemPrice}
                      onChange={(e) => setItemPrice(e.target.value)}
                      className="rounded-xl border border-stone-200 px-3 py-2 text-sm"
                    />
                    <input
                      required
                      placeholder="Category"
                      value={itemCategory}
                      onChange={(e) => setItemCategory(e.target.value)}
                      className="rounded-xl border border-stone-200 px-3 py-2 text-sm"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs font-medium text-stone-700">
                    <input
                      type="checkbox"
                      checked={itemVeg}
                      onChange={(e) => setItemVeg(e.target.checked)}
                    />
                    Vegetarian
                  </label>
                  <button
                    type="submit"
                    className="w-full rounded-xl bg-brand-600 py-2 text-sm font-bold text-white hover:bg-brand-700"
                  >
                    Add Dish
                  </button>
                </form>

                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-card">
                  <h3 className="text-base font-bold text-ink">Menu ({menu.length})</h3>
                  <ul className="mt-3 divide-y divide-stone-100">
                    {menu.map((item) => (
                      <li key={item.item_id} className="flex items-center justify-between gap-2 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-ink">{item.name}</p>
                          <p className="text-xs text-stone-500">
                            &#8377;{item.price} · {item.is_veg ? "Veg" : "Non-veg"}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleItemAvailability(item)}
                            className={`rounded-md px-2 py-1 text-[10px] font-bold ${
                              item.is_available
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-stone-100 text-stone-500"
                            }`}
                          >
                            {item.is_available ? "In stock" : "Sold out"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteItem(item.item_id)}
                            className="rounded-md p-1 text-red-500 hover:bg-red-50"
                            title="Delete dish"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
