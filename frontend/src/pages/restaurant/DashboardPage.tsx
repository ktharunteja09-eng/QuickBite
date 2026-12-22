import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { toast } from "sonner";
import {
  BellRing,
  CheckCircle2,
  ChefHat,
  Clock,
  Inbox,
  MapPin,
  Plus,
  Printer,
  Search,
  Store,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { ApiError } from "../../api/client";
import { orderApi, restaurantApi, uploadFileToPresignedPost } from "../../api/endpoints";
import { BrandArt } from "../../components/BrandArt";
import { statusBadgeClasses } from "../../components/StatusStepper";
import { DEFAULT_CITY } from "../../config";
import { useSocket, useSocketRoom } from "../../context/SocketContext";
import type { MenuItem, Order, OrderStatus, Restaurant } from "../../types";
import {
  formatElapsed,
  formatKotData,
  isSameLocalDay,
  prepProgressPct,
  shortOrderCode,
  type KotData,
} from "../../utils/partner";

const MUTE_STORAGE_KEY = "quickbite_partner_muted";

/** Synthesized pleasant two-tone bell via Web Audio API (zero external MP3s). */
function playOrderBell(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const ring = (freq: number, start: number, duration: number, peak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + start);
      gain.gain.setValueAtTime(0.001, now + start);
      gain.gain.exponentialRampToValueAtTime(peak, now + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + duration + 0.02);
    };

    ring(880, 0, 0.45, 0.1);
    ring(1318.5, 0.16, 0.55, 0.085);
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 900);
  } catch {
    // Browser autoplay policies may block audio prior to user gesture.
  }
}

function DietDot({ isVeg }: { isVeg?: boolean }) {
  if (typeof isVeg !== "boolean") return null;
  return (
    <span
      className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[2px] border ${
        isVeg ? "border-veg" : "border-nonveg"
      }`}
      aria-label={isVeg ? "Vegetarian" : "Non-vegetarian"}
    >
      <span className={`h-1.5 w-1.5 rounded-pill ${isVeg ? "bg-veg" : "bg-nonveg"}`} />
    </span>
  );
}

export function DashboardPage() {
  const { socket } = useSocket();

  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [workspaceTab, setWorkspaceTab] = useState<"live" | "menu">("live");
  const [mobileColumn, setMobileColumn] = useState<string>("new");
  const [showCreateRst, setShowCreateRst] = useState(false);
  const [pulsingOrderId, setPulsingOrderId] = useState<string | null>(null);
  const [confirmRejectId, setConfirmRejectId] = useState<string | null>(null);
  const [kotData, setKotData] = useState<KotData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [muted, setMuted] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(MUTE_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  // Menu & Stock filters
  const [menuSearch, setMenuSearch] = useState("");
  const [menuCategory, setMenuCategory] = useState("ALL");

  // Create restaurant form
  const [rstName, setRstName] = useState("");
  const [rstCuisine, setRstCuisine] = useState("");
  const [rstPrep, setRstPrep] = useState(20);
  const [rstAddr, setRstAddr] = useState<string>(DEFAULT_CITY.street);

  // Add menu item form
  const [itemName, setItemName] = useState("");
  const [itemDesc, setItemDesc] = useState("");
  const [itemPrice, setItemPrice] = useState("199");
  const [itemCategory, setItemCategory] = useState("Main Course");
  const [itemVeg, setItemVeg] = useState(true);
  const [uploadingCover, setUploadingCover] = useState(false);

  const selected = restaurants.find((r) => r.restaurant_id === selectedId) || null;

  // 1-second live elapsed ticker for SLA badges and prep progress bars
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const toggleMuted = () => {
    setMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MUTE_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      if (!next) playOrderBell();
      return next;
    });
  };

  const notify = (type: "ok" | "err", text: string) => {
    if (type === "ok") toast.success(text);
    else toast.error(text);
  };

  const loadMine = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await restaurantApi.listMine();
      setRestaurants(res.items);
      if (!selectedId && res.items.length > 0) {
        setSelectedId(res.items[0].restaurant_id);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Failed to load your restaurants.";
      setLoadError(msg);
      notify("err", msg);
    }
  }, [selectedId]);

  const loadSelectedData = useCallback(async (rid: string) => {
    setLoadError(null);
    const loadAllOrders = async (): Promise<Order[]> => {
      const all: Order[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 4; page += 1) {
        const res = await orderApi.listByRestaurant(rid, { limit: 50, cursor });
        all.push(...res.items);
        if (!res.next_cursor) break;
        cursor = res.next_cursor;
      }
      return all;
    };

    const [detailRes, ordersRes] = await Promise.allSettled([
      restaurantApi.detail(rid),
      loadAllOrders(),
    ]);

    const errors: string[] = [];
    if (detailRes.status === "fulfilled") {
      setMenu(detailRes.value.menu);
      setRestaurants((prev) =>
        prev.map((r) =>
          r.restaurant_id === detailRes.value.restaurant.restaurant_id
            ? { ...r, ...detailRes.value.restaurant }
            : r,
        ),
      );
    } else {
      const msg =
        detailRes.reason instanceof ApiError
          ? detailRes.reason.message
          : "Failed to load restaurant menu.";
      errors.push(msg);
    }

    if (ordersRes.status === "fulfilled") {
      setOrders(ordersRes.value);
    } else {
      const msg =
        ordersRes.reason instanceof ApiError
          ? ordersRes.reason.message
          : "Failed to load restaurant orders.";
      errors.push(msg);
    }

    if (errors.length > 0) {
      const combined = errors.join(" ");
      setLoadError(combined);
      notify("err", combined);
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
      setPulsingOrderId(order.order_id);
      if (!mutedRef.current) playOrderBell();
      notify("ok", `New incoming order ${shortOrderCode(order.order_id)}`);
      window.setTimeout(() => setPulsingOrderId(null), 2600);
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

  const menuById = useMemo(() => {
    const map = new Map<string, MenuItem>();
    for (const item of menu) map.set(item.item_id, item);
    return map;
  }, [menu]);

  const menuCategories = useMemo(() => {
    const set = new Set<string>();
    for (const item of menu) {
      if (item.category) set.add(item.category);
    }
    return ["ALL", ...Array.from(set)];
  }, [menu]);

  const filteredMenu = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    return menu.filter((item) => {
      if (menuCategory !== "ALL" && item.category !== menuCategory) return false;
      if (q && !`${item.name} ${item.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [menu, menuSearch, menuCategory]);

  // 4-stat KPI strip derived strictly from loaded real orders
  const kpis = useMemo(() => {
    const todays = orders.filter((o) => isSameLocalDay(o.created_at, nowMs));
    const revenue = todays
      .filter((o) => o.status !== "REJECTED" && o.status !== "CANCELLED")
      .reduce((sum, o) => sum + Number(o.total_amount ?? 0), 0);
    const inKitchen = orders.filter((o) =>
      ["PLACED", "CONFIRMED", "PREPARING"].includes(o.status),
    ).length;
    const completed = todays.filter((o) => o.status === "DELIVERED").length;
    return {
      todayOrders: todays.length,
      todayRevenue: revenue,
      inKitchen,
      completed,
    };
  }, [orders, nowMs]);

  const handleCreateRestaurant = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await restaurantApi.create({
        name: rstName.trim(),
        cuisine: rstCuisine.trim(),
        avg_prep_mins: Number(rstPrep),
        location: { address: rstAddr.trim(), lat: DEFAULT_CITY.lat, lng: DEFAULT_CITY.lng },
        is_open: "OPEN",
      });
      setRestaurants((prev) => [...prev, res.restaurant]);
      setSelectedId(res.restaurant.restaurant_id);
      setShowCreateRst(false);
      setRstName("");
      setRstCuisine("");
      notify("ok", "Restaurant created.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Could not create restaurant.");
    }
  };

  const handleToggleOpen = async () => {
    if (!selected) return;
    const next = selected.is_open === "OPEN" ? "CLOSED" : "OPEN";
    // Optimistic update with rollback on failure
    setRestaurants((prev) =>
      prev.map((r) => (r.restaurant_id === selected.restaurant_id ? { ...r, is_open: next } : r)),
    );
    try {
      const res = await restaurantApi.update(selected.restaurant_id, { is_open: next });
      setRestaurants((prev) =>
        prev.map((r) => (r.restaurant_id === res.restaurant.restaurant_id ? res.restaurant : r)),
      );
      notify("ok", `Kitchen is now ${next}.`);
    } catch (err) {
      setRestaurants((prev) =>
        prev.map((r) =>
          r.restaurant_id === selected.restaurant_id ? { ...r, is_open: selected.is_open } : r,
        ),
      );
      notify("err", err instanceof ApiError ? err.message : "Could not update status.");
    }
  };

  const handleCoverUpload = async (file?: File) => {
    if (!selected || !file) return;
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
        prev.map((r) =>
          r.restaurant_id === updated.restaurant.restaurant_id ? updated.restaurant : r,
        ),
      );
      notify("ok", "Cover image uploaded.");
    } catch (err) {
      notify(
        "err",
        err instanceof ApiError
          ? `${err.message} (S3 may be disabled locally)`
          : "Image upload failed (check S3 configuration).",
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
    const nextAvail = !item.is_available;
    // Optimistic toggle with rollback on error
    setMenu((prev) =>
      prev.map((m) => (m.item_id === item.item_id ? { ...m, is_available: nextAvail } : m)),
    );
    try {
      const res = await restaurantApi.updateMenuItem(selected.restaurant_id, item.item_id, {
        is_available: nextAvail,
      });
      setMenu((prev) => prev.map((m) => (m.item_id === item.item_id ? res.item : m)));
      notify("ok", `${item.name} marked ${nextAvail ? "Available" : "Sold Out"}.`);
    } catch (err) {
      setMenu((prev) =>
        prev.map((m) =>
          m.item_id === item.item_id ? { ...m, is_available: item.is_available } : m,
        ),
      );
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
      setConfirmRejectId(null);
      notify("ok", `Order ${shortOrderCode(orderId)} moved to ${nextStatus}.`);
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Transition failed.");
    }
  };

  const handlePrintKot = (order: Order) => {
    setKotData(formatKotData(order, selected?.name || order.restaurant_name || "Kitchen"));
    window.setTimeout(() => {
      window.print();
    }, 60);
  };

  const columns: Array<{
    key: string;
    title: string;
    icon: typeof Inbox;
    orders: Order[];
    emptyText: string;
  }> = [
    {
      key: "new",
      title: "New",
      icon: BellRing,
      orders: orders.filter((o) => o.status === "PLACED"),
      emptyText: "No new orders waiting.",
    },
    {
      key: "preparing",
      title: "Preparing",
      icon: ChefHat,
      orders: orders.filter((o) => o.status === "CONFIRMED" || o.status === "PREPARING"),
      emptyText: "Kitchen queue is clear.",
    },
    {
      key: "ready",
      title: "Ready & Dispatch",
      icon: CheckCircle2,
      orders: orders.filter((o) =>
        ["READY_FOR_PICKUP", "RIDER_ASSIGNED", "PICKED_UP"].includes(o.status),
      ),
      emptyText: "No orders waiting for pickup.",
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Hidden thermal KOT receipt container printed via @media print */}
      {kotData && (
        <div id="qb-kot-print" aria-hidden="true">
          <div className="border-b border-dashed border-ink pb-2 text-center">
            <p className="text-base font-bold">{kotData.restaurantName}</p>
            <p className="text-xs">KITCHEN ORDER TICKET</p>
          </div>
          <div className="space-y-0.5 border-b border-dashed border-ink py-2 text-xs">
            <p>
              <strong>ORDER:</strong> {kotData.shortCode} ({kotData.orderId})
            </p>
            <p>
              <strong>TIME:</strong> {kotData.timestamp}
            </p>
            <p>
              <strong>CUSTOMER:</strong> {kotData.customerName}
            </p>
          </div>
          <ul className="space-y-1 border-b border-dashed border-ink py-2 text-xs">
            {kotData.items.map((item, idx) => (
              <li key={idx} className="flex justify-between gap-2">
                <span>{item.name}</span>
                <strong>x{item.quantity}</strong>
              </li>
            ))}
          </ul>
          {kotData.notes && (
            <p className="pt-2 text-xs">
              <strong>NOTE:</strong> {kotData.notes}
            </p>
          )}
        </div>
      )}

      {/* Partner Command Header */}
      <header className="space-y-4 rounded-xl border border-subtle bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-ink">
              Partner Command Center
            </h1>
            <p className="text-xs text-muted sm:text-sm">
              Live order triage, KOT printing &amp; real-time stock control
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleMuted}
              aria-pressed={!muted}
              aria-label={muted ? "Unmute new order chime" : "Mute new order chime"}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-pill border px-3.5 py-1.5 text-xs font-bold transition ${
                muted
                  ? "border-subtle bg-hero text-muted"
                  : "border-brand-200 bg-brand-50 text-brand-700"
              }`}
            >
              {muted ? (
                <>
                  <VolumeX className="h-4 w-4" aria-hidden="true" />
                  Chime Muted
                </>
              ) : (
                <>
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                  Chime On
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowCreateRst((v) => !v)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-pill bg-brand-600 px-4 py-1.5 text-xs font-bold text-white shadow-card transition hover:bg-brand-700"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              New Restaurant
            </button>
          </div>
        </div>

        {/* 4-Stat Real KPI Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-subtle bg-canvas p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
              Today&apos;s Orders
            </p>
            <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-ink">
              {kpis.todayOrders}
            </p>
          </div>
          <div className="rounded-lg border border-subtle bg-canvas p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
              Today&apos;s Revenue
            </p>
            <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-ink">
              &#8377;{kpis.todayRevenue.toFixed(0)}
            </p>
          </div>
          <div className="rounded-lg border border-subtle bg-canvas p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
              In Kitchen
            </p>
            <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-brand-600">
              {kpis.inKitchen}
            </p>
          </div>
          <div className="rounded-lg border border-subtle bg-canvas p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
              Completed
            </p>
            <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-veg">
              {kpis.completed}
            </p>
          </div>
        </div>
      </header>

      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-nonveg/30 bg-hero px-4 py-3 text-xs font-semibold text-nonveg"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => {
              if (selectedId) void loadSelectedData(selectedId);
              else void loadMine();
            }}
            className="rounded-pill bg-nonveg px-3.5 py-1.5 text-white hover:opacity-90"
          >
            Retry
          </button>
        </div>
      )}

      {showCreateRst && (
        <form
          onSubmit={handleCreateRestaurant}
          className="grid grid-cols-1 gap-3 rounded-xl border border-subtle bg-surface p-5 shadow-card sm:grid-cols-2 lg:grid-cols-4"
        >
          <input
            required
            placeholder="Restaurant name"
            value={rstName}
            onChange={(e) => setRstName(e.target.value)}
            className="rounded-md border border-subtle bg-canvas px-3 py-2 text-sm text-ink"
          />
          <input
            required
            placeholder="Cuisine (e.g. South Indian)"
            value={rstCuisine}
            onChange={(e) => setRstCuisine(e.target.value)}
            className="rounded-md border border-subtle bg-canvas px-3 py-2 text-sm text-ink"
          />
          <input
            required
            placeholder="Address"
            value={rstAddr}
            onChange={(e) => setRstAddr(e.target.value)}
            className="rounded-md border border-subtle bg-canvas px-3 py-2 text-sm text-ink"
          />
          <div className="flex gap-2">
            <input
              type="number"
              min={5}
              max={180}
              value={rstPrep}
              onChange={(e) => setRstPrep(Number(e.target.value))}
              className="w-20 rounded-md border border-subtle bg-canvas px-2.5 py-2 text-sm tabular-nums text-ink"
              title="Average prep mins"
            />
            <button
              type="submit"
              className="flex-1 rounded-pill bg-ink px-4 py-2 text-sm font-bold text-white hover:opacity-90"
            >
              Create
            </button>
          </div>
        </form>
      )}

      {restaurants.length === 0 ? (
        <div className="rounded-xl border border-subtle bg-surface p-12 text-center shadow-card">
          <BrandArt
            slot="kitchen"
            alt="No kitchens linked yet"
            className="mx-auto h-24 w-24 rounded-pill"
            width={192}
            height={192}
          />
          <h2 className="mt-4 text-lg font-bold text-ink">No kitchens linked yet</h2>
          <p className="mt-1 text-sm text-muted">
            Create your first restaurant above to start receiving live orders.
          </p>
        </div>
      ) : (
        <>
          {/* Kitchen selector + Live status toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-subtle bg-surface p-4 shadow-card">
            <div className="flex flex-wrap items-center gap-2">
              {restaurants.map((r) => (
                <button
                  key={r.restaurant_id}
                  type="button"
                  onClick={() => setSelectedId(r.restaurant_id)}
                  className={`inline-flex items-center gap-2 rounded-pill border px-4 py-1.5 text-sm font-semibold transition ${
                    selectedId === r.restaurant_id
                      ? "border-brand-600 bg-brand-50 text-brand-700"
                      : "border-subtle bg-canvas text-ink hover:bg-hero"
                  }`}
                >
                  <Store className="h-4 w-4" aria-hidden="true" />
                  {r.name}
                  <span
                    className={`h-2 w-2 rounded-pill ${
                      r.is_open === "OPEN" ? "bg-veg" : "bg-nonveg"
                    }`}
                  />
                </button>
              ))}
            </div>

            {selected && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-pill border border-subtle bg-canvas px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hero">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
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
                  role="switch"
                  aria-checked={selected.is_open === "OPEN"}
                  className={`inline-flex min-h-[38px] items-center gap-2 rounded-pill px-4 py-1.5 text-xs font-extrabold text-white shadow-card transition ${
                    selected.is_open === "OPEN" ? "bg-veg" : "bg-nonveg"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-pill bg-white ${
                      selected.is_open === "OPEN" ? "animate-pulse" : ""
                    }`}
                  />
                  {selected.is_open === "OPEN" ? "Kitchen OPEN" : "Kitchen CLOSED"}
                </button>
              </div>
            )}
          </div>

          {/* 2-Tab Workspace: Live Orders | Menu & Stock */}
          <Tabs.Root
            value={workspaceTab}
            onValueChange={(v) => setWorkspaceTab(v as "live" | "menu")}
            className="space-y-5"
          >
            <Tabs.List className="inline-flex rounded-pill border border-subtle bg-surface p-1 shadow-card">
              <Tabs.Trigger
                value="live"
                className="rounded-pill px-5 py-2 text-xs font-extrabold text-muted transition data-[state=active]:bg-brand-600 data-[state=active]:text-white"
              >
                Live Orders ({kpis.inKitchen})
              </Tabs.Trigger>
              <Tabs.Trigger
                value="menu"
                className="rounded-pill px-5 py-2 text-xs font-extrabold text-muted transition data-[state=active]:bg-brand-600 data-[state=active]:text-white"
              >
                Menu &amp; Stock ({menu.length})
              </Tabs.Trigger>
            </Tabs.List>

            <Tabs.Content value="live" className="space-y-4 outline-none">
              {/* Mobile Kanban switcher */}
              <Tabs.Root
                value={mobileColumn}
                onValueChange={setMobileColumn}
                className="lg:hidden"
              >
                <Tabs.List className="grid grid-cols-3 gap-1 rounded-pill border border-subtle bg-surface p-1 shadow-card">
                  {columns.map((col) => (
                    <Tabs.Trigger
                      key={col.key}
                      value={col.key}
                      className="rounded-pill px-2 py-1.5 text-[11px] font-bold text-muted transition data-[state=active]:bg-ink data-[state=active]:text-white"
                    >
                      {col.title.split(" ")[0]} ({col.orders.length})
                    </Tabs.Trigger>
                  ))}
                </Tabs.List>
              </Tabs.Root>

              {/* 3-Column Kanban Board */}
              <section
                aria-label="Live order Kanban board"
                className="grid grid-cols-1 gap-4 lg:grid-cols-3"
              >
                {columns.map((col) => {
                  const Icon = col.icon;
                  return (
                    <div
                      key={col.key}
                      className={`${
                        mobileColumn === col.key ? "flex" : "hidden"
                      } min-h-[280px] flex-col rounded-xl border border-subtle bg-hero/60 p-4 lg:flex`}
                    >
                      <div className="mb-3 flex items-center justify-between">
                        <h2 className="flex items-center gap-2 text-sm font-extrabold text-ink">
                          <Icon className="h-4 w-4 text-brand-600" aria-hidden="true" />
                          {col.title}
                        </h2>
                        <span className="rounded-pill bg-surface px-2.5 py-0.5 text-xs font-bold tabular-nums text-ink shadow-card">
                          {col.orders.length}
                        </span>
                      </div>

                      {col.orders.length === 0 ? (
                        <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-subtle bg-surface/60 p-6 text-center text-muted">
                          <Inbox className="h-6 w-6 opacity-60" aria-hidden="true" />
                          <p className="mt-2 text-xs font-medium">{col.emptyText}</p>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {col.orders.map((order) => {
                            const elapsed = formatElapsed(order.created_at, nowMs);
                            const isPulsing = pulsingOrderId === order.order_id;
                            const prepPct = prepProgressPct(
                              order.created_at,
                              selected?.avg_prep_mins ?? 20,
                              nowMs,
                            );
                            const shortCode = shortOrderCode(order.order_id);
                            const slaBadge =
                              elapsed.sla === "danger"
                                ? "bg-nonveg text-white"
                                : elapsed.sla === "warn"
                                  ? "bg-star text-white"
                                  : "bg-hero text-ink";

                            return (
                              <article
                                key={order.order_id}
                                className={`space-y-3 rounded-xl border-2 bg-surface p-4 shadow-card transition ${
                                  order.status === "PLACED"
                                    ? "border-brand-600"
                                    : "border-subtle"
                                } ${isPulsing ? "animate-ticket-pulse" : ""}`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <p className="font-display text-lg font-extrabold tracking-tight text-ink">
                                      {shortCode}
                                    </p>
                                    <p className="text-xs font-semibold text-muted">
                                      {order.customer_name || "Customer"}
                                    </p>
                                  </div>
                                  <div className="flex flex-col items-end gap-1">
                                    <span
                                      className={`inline-flex items-center gap-1 rounded-pill px-2 py-0.5 text-[11px] font-extrabold tabular-nums ${slaBadge}`}
                                    >
                                      <Clock className="h-3 w-3" aria-hidden="true" />
                                      {elapsed.label}
                                    </span>
                                    <span
                                      className={`rounded-pill px-2 py-0.5 text-[10px] font-bold ring-1 ${statusBadgeClasses(order.status)}`}
                                    >
                                      {order.status}
                                    </span>
                                  </div>
                                </div>

                                {order.delivery_address?.street && (
                                  <p className="flex items-start gap-1 text-[11px] text-muted">
                                    <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-brand-600" aria-hidden="true" />
                                    <span className="line-clamp-2">
                                      {order.delivery_address.street}
                                    </span>
                                  </p>
                                )}

                                {order.items && order.items.length > 0 && (
                                  <ul className="space-y-1.5 border-y border-subtle/80 py-2.5 text-xs text-ink">
                                    {order.items.map((item) => (
                                      <li
                                        key={item.item_id}
                                        className="flex items-center justify-between gap-2"
                                      >
                                        <span className="flex min-w-0 items-center gap-1.5">
                                          <DietDot isVeg={menuById.get(item.item_id)?.is_veg} />
                                          <span className="truncate font-semibold">
                                            {item.quantity}&times; {item.name}
                                          </span>
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                )}

                                {/* Live prep progress bar for Preparing column */}
                                {order.status === "PREPARING" && (
                                  <div>
                                    <div className="mb-1 flex justify-between text-[10px] font-bold tabular-nums text-muted">
                                      <span>Prep progress</span>
                                      <span>
                                        target {selected?.avg_prep_mins ?? 20} min ({prepPct}%)
                                      </span>
                                    </div>
                                    <div className="h-2 w-full overflow-hidden rounded-pill bg-hero">
                                      <div
                                        className={`h-full rounded-pill transition-all duration-500 ${
                                          prepPct >= 90 ? "bg-nonveg" : "bg-brand-600"
                                        }`}
                                        style={{ width: `${prepPct}%` }}
                                      />
                                    </div>
                                  </div>
                                )}

                                {/* Rider handover pill in Ready & Dispatch column */}
                                {["READY_FOR_PICKUP", "RIDER_ASSIGNED", "PICKED_UP"].includes(
                                  order.status,
                                ) && (
                                  <div className="flex items-center justify-between rounded-lg bg-canvas px-3 py-2 text-xs">
                                    {order.rider_name ? (
                                      <span className="inline-flex items-center gap-1.5 font-bold text-veg">
                                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                        Rider Assigned: {order.rider_name}
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1.5 font-bold text-star">
                                        <span className="h-2 w-2 animate-pulse rounded-pill bg-star" />
                                        Finding Rider...
                                      </span>
                                    )}
                                  </div>
                                )}

                                <div className="flex items-center justify-between text-xs font-bold tabular-nums text-ink">
                                  <span>Total</span>
                                  <span>&#8377;{order.total_amount ?? "--"}</span>
                                </div>

                                {/* Action controls */}
                                {order.status === "PLACED" && (
                                  confirmRejectId === order.order_id ? (
                                    <div className="space-y-2 rounded-lg border border-nonveg/40 bg-hero p-2.5">
                                      <p className="text-[11px] font-bold text-nonveg">
                                        Reject order {shortCode}?
                                      </p>
                                      <div className="grid grid-cols-2 gap-2">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void handleOrderAction(order.order_id, "REJECTED")
                                          }
                                          className="rounded-md bg-nonveg py-1.5 text-xs font-extrabold text-white"
                                        >
                                          Confirm Reject
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmRejectId(null)}
                                          className="rounded-md border border-subtle bg-surface py-1.5 text-xs font-bold text-ink"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="grid grid-cols-2 gap-2">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleOrderAction(order.order_id, "CONFIRMED")
                                        }
                                        className="min-h-[42px] rounded-lg bg-veg py-2 text-xs font-extrabold text-white transition hover:opacity-90"
                                      >
                                        Accept Order
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmRejectId(order.order_id)}
                                        className="min-h-[42px] rounded-lg border border-nonveg/40 bg-surface py-2 text-xs font-extrabold text-nonveg transition hover:bg-hero"
                                      >
                                        Reject
                                      </button>
                                    </div>
                                  )
                                )}

                                {order.status === "CONFIRMED" && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleOrderAction(order.order_id, "PREPARING")
                                    }
                                    className="min-h-[42px] w-full rounded-lg bg-brand-600 py-2 text-xs font-extrabold text-white transition hover:bg-brand-700"
                                  >
                                    Start Preparing
                                  </button>
                                )}

                                {order.status === "PREPARING" && (
                                  <div className="grid grid-cols-3 gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleOrderAction(order.order_id, "READY_FOR_PICKUP")
                                      }
                                      className="col-span-2 min-h-[42px] rounded-lg bg-ink py-2 text-xs font-extrabold text-white transition hover:opacity-90"
                                    >
                                      Mark Ready
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handlePrintKot(order)}
                                      className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-lg border border-subtle bg-canvas py-2 text-xs font-bold text-ink hover:bg-hero"
                                      aria-label={`Print KOT for ${shortCode}`}
                                    >
                                      <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                                      KOT
                                    </button>
                                  </div>
                                )}
                              </article>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            </Tabs.Content>

            {/* Menu & Stock Tab */}
            <Tabs.Content value="menu" className="outline-none">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                <form
                  onSubmit={handleAddMenuItem}
                  className="h-fit space-y-3 rounded-xl border border-subtle bg-surface p-5 shadow-card"
                >
                  <h3 className="text-base font-extrabold text-ink">Add Menu Item</h3>
                  <input
                    required
                    placeholder="Dish name"
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    className="w-full rounded-md border border-subtle bg-canvas px-3 py-2 text-sm text-ink"
                  />
                  <input
                    placeholder="Description (optional)"
                    value={itemDesc}
                    onChange={(e) => setItemDesc(e.target.value)}
                    className="w-full rounded-md border border-subtle bg-canvas px-3 py-2 text-sm text-ink"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      type="number"
                      step="1"
                      min="1"
                      placeholder="Price"
                      value={itemPrice}
                      onChange={(e) => setItemPrice(e.target.value)}
                      className="rounded-md border border-subtle bg-canvas px-3 py-2 text-sm tabular-nums text-ink"
                    />
                    <input
                      required
                      placeholder="Category"
                      value={itemCategory}
                      onChange={(e) => setItemCategory(e.target.value)}
                      className="rounded-md border border-subtle bg-canvas px-3 py-2 text-sm text-ink"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs font-medium text-ink">
                    <input
                      type="checkbox"
                      checked={itemVeg}
                      onChange={(e) => setItemVeg(e.target.checked)}
                    />
                    Vegetarian
                  </label>
                  <button
                    type="submit"
                    className="min-h-[42px] w-full rounded-pill bg-brand-600 py-2 text-sm font-bold text-white hover:bg-brand-700"
                  >
                    Add Dish
                  </button>
                </form>

                <div className="space-y-4 rounded-xl border border-subtle bg-surface p-5 shadow-card lg:col-span-2">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <h3 className="text-base font-extrabold text-ink">
                      Stock Control ({filteredMenu.length}/{menu.length})
                    </h3>
                    <div className="flex items-center gap-2 rounded-pill border border-subtle bg-canvas px-3 py-1.5">
                      <Search className="h-4 w-4 text-muted" aria-hidden="true" />
                      <input
                        type="search"
                        value={menuSearch}
                        onChange={(e) => setMenuSearch(e.target.value)}
                        placeholder="Search menu..."
                        className="w-40 bg-transparent text-xs text-ink placeholder:text-muted focus:outline-none sm:w-52"
                      />
                      {menuSearch && (
                        <button
                          type="button"
                          onClick={() => setMenuSearch("")}
                          aria-label="Clear menu search"
                        >
                          <X className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Category filter pills */}
                  {menuCategories.length > 2 && (
                    <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1">
                      {menuCategories.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setMenuCategory(cat)}
                          className={`shrink-0 rounded-pill border px-3 py-1 text-[11px] font-semibold transition ${
                            menuCategory === cat
                              ? "border-brand-600 bg-brand-600 text-white"
                              : "border-subtle bg-canvas text-ink hover:bg-hero"
                          }`}
                        >
                          {cat === "ALL" ? "All Categories" : cat}
                        </button>
                      ))}
                    </div>
                  )}

                  {filteredMenu.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted">No matching dishes.</p>
                  ) : (
                    <ul className="divide-y divide-subtle">
                      {filteredMenu.map((item) => (
                        <li
                          key={item.item_id}
                          className={`flex items-center justify-between gap-3 py-2.5 ${
                            item.is_available ? "" : "opacity-65"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <DietDot isVeg={item.is_veg} />
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-ink">{item.name}</p>
                              <p className="text-[11px] tabular-nums text-muted">
                                &#8377;{item.price} &middot; {item.category}
                              </p>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={item.is_available}
                              onClick={() => void handleToggleItemAvailability(item)}
                              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-pill px-3 py-1 text-[11px] font-bold transition ${
                                item.is_available
                                  ? "bg-brand-50 text-veg ring-1 ring-veg/35"
                                  : "bg-hero text-muted ring-1 ring-subtle"
                              }`}
                            >
                              <span
                                className={`h-2 w-2 rounded-pill ${
                                  item.is_available ? "bg-veg" : "bg-muted"
                                }`}
                              />
                              {item.is_available ? "Available" : "Sold Out"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteItem(item.item_id)}
                              aria-label={`Delete ${item.name}`}
                              className="rounded-md p-1.5 text-nonveg hover:bg-hero"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </Tabs.Content>
          </Tabs.Root>
        </>
      )}
    </div>
  );
}
