import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ChevronDown,
  ChevronUp,
  MapPin,
  Navigation,
  ReceiptText,
  RotateCcw,
  Star,
  WifiOff,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "../../api/client";
import { orderApi } from "../../api/endpoints";
import { BrandArt } from "../../components/BrandArt";
import { LiveMap } from "../../components/LiveMap";
import { statusBadgeClasses } from "../../components/StatusStepper";
import { useSocket, useSocketRoom } from "../../context/SocketContext";
import type { Order, OrderStatus, RiderLocation } from "../../types";
import {
  CUSTOMER_TRACKER_STAGES,
  customerStageIndex,
  shortOrderCode,
} from "../../utils/partner";

const TERMINAL_STATUSES = new Set<OrderStatus>(["DELIVERED", "CANCELLED", "REJECTED"]);

function EtaRing({ minutes, stageIdx }: { minutes: number | null; stageIdx: number }) {
  const progress = Math.max(0.15, (stageIdx + 1) / CUSTOMER_TRACKER_STAGES.length);
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  return (
    <div
      className="relative flex h-16 w-16 shrink-0 items-center justify-center"
      aria-label={`ETA ${minutes ?? "--"} minutes`}
    >
      <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r={radius} fill="none" stroke="var(--border-subtle)" strokeWidth="5" />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke="var(--brand-primary)"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-all duration-500"
        />
      </svg>
      <div className="absolute text-center leading-tight">
        <p className="font-display text-sm font-extrabold tabular-nums text-ink">
          {minutes ?? "--"}
        </p>
        <p className="text-[9px] font-bold uppercase text-muted">min</p>
      </div>
    </div>
  );
}

function FourStageStepper({ status }: { status: OrderStatus }) {
  if (status === "CANCELLED" || status === "REJECTED") {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-nonveg/30 bg-hero p-3 text-xs font-semibold text-nonveg">
        <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        Order was {status === "CANCELLED" ? "cancelled" : "rejected"}.
      </div>
    );
  }

  const activeIdx = customerStageIndex(status);
  return (
    <ol className="grid grid-cols-4 gap-2" aria-label="Order progress">
      {CUSTOMER_TRACKER_STAGES.map((label, idx) => {
        const done = idx <= activeIdx;
        const current = idx === activeIdx && status !== "DELIVERED";
        return (
          <li key={label} className="flex flex-col items-center text-center">
            <div className="flex w-full items-center">
              <span
                className={`h-1 flex-1 rounded-pill ${
                  idx === 0 ? "bg-transparent" : idx <= activeIdx ? "bg-brand-600" : "bg-subtle"
                }`}
              />
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-pill border text-[11px] font-extrabold transition ${
                  done
                    ? "border-brand-600 bg-brand-600 text-white"
                    : "border-subtle bg-canvas text-muted"
                } ${current ? "ring-4 ring-brand-50" : ""}`}
              >
                {idx + 1}
              </span>
              <span
                className={`h-1 flex-1 rounded-pill ${
                  idx === CUSTOMER_TRACKER_STAGES.length - 1
                    ? "bg-transparent"
                    : idx < activeIdx
                      ? "bg-brand-600"
                      : "bg-subtle"
                }`}
              />
            </div>
            <span
              className={`mt-1.5 text-[10px] leading-tight sm:text-xs ${
                current
                  ? "font-extrabold text-brand-700"
                  : done
                    ? "font-bold text-ink"
                    : "font-medium text-muted"
              }`}
            >
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function OrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { socket, connected } = useSocket();

  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get("selected"));
  const [detail, setDetail] = useState<Order | null>(null);
  const [liveLoc, setLiveLoc] = useState<RiderLocation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(true);

  // Review form state
  const [reviewStars, setReviewStars] = useState<number>(5);
  const [reviewComment, setReviewComment] = useState("");
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    try {
      const res = await orderApi.listMine({ limit: 40 });
      setOrders(res.items);
      if (!selectedId && res.items.length > 0) {
        const firstActive = res.items.find((o) => !TERMINAL_STATUSES.has(o.status));
        setSelectedId((firstActive || res.items[0]).order_id);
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
      if (payload.status === "RIDER_ASSIGNED" || payload.status === "DELIVERED") {
        void loadDetail(payload.order_id);
      }
    };

    const handleLocation = (snapshot: RiderLocation) => {
      if (snapshot.order_id === selectedId) setLiveLoc(snapshot);
    };

    socket.on("order:updated", handleUpdated);
    socket.on("order:cancelled", handleUpdated);
    socket.on("rider:location", handleLocation);

    return () => {
      socket.off("order:updated", handleUpdated);
      socket.off("order:cancelled", handleUpdated);
      socket.off("rider:location", handleLocation);
    };
  }, [socket, selectedId, loadDetail]);

  const handleCancel = async () => {
    if (!detail) return;
    setCancelling(true);
    setError(null);
    try {
      const res = await orderApi.cancel(detail.order_id);
      setDetail(res.order);
      setOrders((prev) => prev.map((o) => (o.order_id === res.order.order_id ? res.order : o)));
      toast.success("Order cancelled.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not cancel order.");
    } finally {
      setCancelling(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSubmittingReview(true);
    setReviewError(null);
    try {
      const res = await orderApi.review(detail.order_id, {
        rating: reviewStars,
        comment: reviewComment.trim() || undefined,
      });
      setDetail(res.order);
      setReviewComment("");
      toast.success("Thanks for rating your order!");
    } catch (err) {
      setReviewError(err instanceof ApiError ? err.message : "Could not submit review.");
    } finally {
      setSubmittingReview(false);
    }
  };

  const activeOrders = useMemo(
    () => orders.filter((o) => !TERMINAL_STATUSES.has(o.status)),
    [orders],
  );
  const pastOrders = useMemo(
    () => orders.filter((o) => TERMINAL_STATUSES.has(o.status)),
    [orders],
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-8">
        <div className="skeleton-shimmer h-10 w-64 rounded-lg" />
        <div className="skeleton-shimmer h-72 w-full rounded-xl" />
      </div>
    );
  }

  if (orders.length === 0) {
    if (error) {
      return (
        <div className="mx-auto max-w-lg px-4 py-16 text-center">
          <div className="rounded-xl border border-nonveg/30 bg-surface p-10 shadow-card">
            <p className="text-base font-bold text-nonveg">{error}</p>
            <button
              type="button"
              onClick={() => void loadList()}
              className="mt-4 rounded-pill bg-brand-600 px-5 py-2 text-xs font-bold text-white hover:bg-brand-700"
            >
              Retry
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="rounded-xl border border-subtle bg-surface p-10 shadow-card">
          <BrandArt
            slot="empty-orders"
            alt="No orders yet"
            className="mx-auto h-28 w-28 rounded-pill"
            width={224}
            height={224}
          />
          <h1 className="mt-4 text-xl font-extrabold text-ink">No orders yet</h1>
          <p className="mt-1.5 text-sm text-muted">
            When you place an order, live status updates and rider GPS will appear here.
          </p>
          <Link
            to="/"
            className="mt-5 inline-flex items-center justify-center rounded-pill bg-brand-600 px-5 py-2.5 text-sm font-bold text-white shadow-card hover:bg-brand-700"
          >
            Browse kitchens
          </Link>
        </div>
      </div>
    );
  }

  const isTerminal = detail ? TERMINAL_STATUSES.has(detail.status) : false;
  const stageIdx = detail ? customerStageIndex(detail.status) : 0;
  const showLiveMap = Boolean(
    detail &&
      !isTerminal &&
      (detail.status === "RIDER_ASSIGNED" ||
        detail.status === "PICKED_UP" ||
        liveLoc !== null),
  );

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-6 sm:px-6 lg:px-8">
      {!connected && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-lg border border-star/40 bg-brand-50 px-3.5 py-2 text-xs font-semibold text-ink"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-star" aria-hidden="true" />
          Reconnecting to live order updates&hellip;
        </div>
      )}

      {error && (
        <div
          role="alert"
          aria-live="polite"
          className="rounded-lg border border-nonveg/30 bg-hero px-4 py-2.5 text-xs font-semibold text-nonveg"
        >
          {error}
        </div>
      )}

      {/* Active Orders Section (Expanded Swiggy-style Tracker) */}
      {activeOrders.length > 0 && (
        <section aria-label="Active orders" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
              Active Orders ({activeOrders.length})
            </h1>
            {activeOrders.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {activeOrders.map((o) => (
                  <button
                    key={o.order_id}
                    type="button"
                    onClick={() => setSelectedId(o.order_id)}
                    className={`rounded-pill border px-3 py-1 text-xs font-bold transition ${
                      selectedId === o.order_id
                        ? "border-brand-600 bg-brand-600 text-white"
                        : "border-subtle bg-surface text-ink hover:bg-hero"
                    }`}
                  >
                    {o.restaurant_name || shortOrderCode(o.order_id)}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Selected Order Live Tracker Card */}
      {detail && (
        <section
          aria-label="Order tracking details"
          className="overflow-hidden rounded-xl border border-subtle bg-surface shadow-float"
        >
          <div className="space-y-5 p-5 sm:p-6" aria-live="polite">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="truncate text-xl font-extrabold text-ink sm:text-2xl">
                  {detail.restaurant_name || "Restaurant Order"}
                </h2>
                <p className="mt-0.5 font-mono text-[11px] text-muted">
                  {shortOrderCode(detail.order_id)} &middot; {detail.order_id}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-pill px-2.5 py-0.5 text-[11px] font-bold ring-1 ${statusBadgeClasses(detail.status)}`}
                  >
                    {detail.status}
                  </span>
                  {detail.rider_name && (
                    <span className="inline-flex items-center gap-1.5 rounded-pill bg-hero px-2.5 py-0.5 text-xs font-semibold text-ink">
                      <BrandArt
                        slot="rider"
                        alt="Assigned rider"
                        className="h-5 w-5 rounded-pill"
                        width={40}
                        height={40}
                      />
                      <Navigation className="h-3 w-3 text-brand-600" aria-hidden="true" />
                      {detail.rider_name}
                    </span>
                  )}
                </div>
              </div>

              {!isTerminal && (
                <EtaRing
                  minutes={liveLoc?.eta_minutes ?? detail.eta_minutes ?? null}
                  stageIdx={stageIdx}
                />
              )}
            </div>

            {/* 4-Stage Visual Progress Stepper */}
            <FourStageStepper status={detail.status} />

            {/* Live Map Embed (Out for Delivery / Active Rider) */}
            {showLiveMap && (
              <LiveMap
                fitKey={`tracker-${detail.order_id}`}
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
                  liveLoc
                    ? {
                        lat: liveLoc.lat,
                        lng: liveLoc.lng,
                        label: detail.rider_name || "Rider",
                      }
                    : null
                }
                className="h-72 w-full sm:h-80"
              />
            )}

            {detail.status === "PLACED" && (
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancel}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-pill border border-nonveg/30 bg-hero px-4 py-2 text-xs font-bold text-nonveg transition hover:bg-brand-50 disabled:opacity-60"
              >
                <XCircle className="h-4 w-4" aria-hidden="true" />
                {cancelling ? "Cancelling..." : "Cancel Order"}
              </button>
            )}

            {detail.delivery_address && (
              <div className="flex items-start gap-2 rounded-lg border border-subtle bg-canvas p-3 text-xs text-ink">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-veg" aria-hidden="true" />
                <span>{detail.delivery_address.street}</span>
              </div>
            )}

            {/* Expandable Itemized Receipt */}
            <div className="rounded-lg border border-dashed border-subtle bg-canvas">
              <button
                type="button"
                onClick={() => setReceiptOpen((v) => !v)}
                aria-expanded={receiptOpen}
                className="flex w-full items-center justify-between px-4 py-3 text-xs font-bold uppercase tracking-wider text-muted"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ReceiptText className="h-3.5 w-3.5" aria-hidden="true" />
                  Itemized Receipt &middot; &#8377;{detail.total_amount ?? "--"}
                </span>
                {receiptOpen ? (
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              {receiptOpen && (
                <div className="border-t border-subtle px-4 pb-4 pt-3">
                  <ul className="space-y-1.5 text-xs tabular-nums">
                    {(detail.items || []).map((item) => (
                      <li key={item.item_id} className="flex justify-between text-ink">
                        <span>
                          {item.quantity}&times; {item.name}
                        </span>
                        <span className="font-semibold">
                          &#8377;{(item.unit_price * item.quantity).toFixed(2).replace(/\.00$/, "")}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3 space-y-1 border-t border-subtle pt-2.5 text-xs tabular-nums text-muted">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span>&#8377;{detail.subtotal ?? "--"}</span>
                    </div>
                    {(detail.packing_fee ?? 0) > 0 && (
                      <div className="flex justify-between">
                        <span>Packing fee</span>
                        <span>&#8377;{detail.packing_fee}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span>Delivery fee</span>
                      <span>&#8377;{detail.delivery_fee ?? 0}</span>
                    </div>
                    {detail.free_item && (
                      <div className="flex justify-between font-bold text-veg">
                        <span>Complimentary item</span>
                        <span>{detail.free_item}</span>
                      </div>
                    )}
                    <div className="flex justify-between pt-1 text-sm font-extrabold text-ink">
                      <span>Total (COD)</span>
                      <span>&#8377;{detail.total_amount ?? "--"}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Post-delivery Review Form */}
            {detail.status === "DELIVERED" && !detail.reviewed_at && (
              <form
                onSubmit={handleSubmitReview}
                className="space-y-3 rounded-lg border border-brand-200 bg-brand-50/50 p-4"
              >
                <h3 className="text-sm font-extrabold text-ink">Rate your order</h3>
                <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Star rating">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      aria-label={`${star} star${star === 1 ? "" : "s"}`}
                      aria-checked={reviewStars === star}
                      role="radio"
                      onClick={() => setReviewStars(star)}
                      className="rounded-md p-1 transition hover:bg-surface"
                    >
                      <Star
                        className={`h-6 w-6 ${
                          star <= reviewStars ? "fill-star text-star" : "text-subtle"
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder="Optional comment about your meal..."
                  className="w-full rounded-md border border-subtle bg-surface px-3 py-2 text-xs text-ink placeholder:text-muted"
                />
                {reviewError && (
                  <p role="alert" className="text-xs font-semibold text-nonveg">
                    {reviewError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={submittingReview}
                  className="w-full rounded-pill bg-brand-600 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-60"
                >
                  {submittingReview ? "Submitting..." : "Submit Review"}
                </button>
              </form>
            )}

            {detail.reviewed_at && (
              <div className="rounded-lg border border-veg/30 bg-brand-50 p-3 text-xs text-ink">
                <p className="inline-flex items-center gap-1.5 font-bold">
                  <Star className="h-4 w-4 fill-star text-star" aria-hidden="true" />
                  Your rating: {detail.review_rating}/5
                </p>
                {detail.review_comment && (
                  <p className="mt-1 text-muted">{detail.review_comment}</p>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Past Orders Section with 1-click Reorder */}
      {pastOrders.length > 0 && (
        <section aria-label="Past orders" className="space-y-3">
          <h2 className="text-lg font-extrabold tracking-tight text-ink">
            Past Orders ({pastOrders.length})
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {pastOrders.map((order) => (
              <article
                key={order.order_id}
                className={`flex flex-col justify-between rounded-xl border p-4 shadow-card transition hover:shadow-card-hover ${
                  selectedId === order.order_id
                    ? "border-brand-600 bg-brand-50/40"
                    : "border-subtle bg-surface"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(order.order_id)}
                  className="text-left"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="truncate font-display text-sm font-extrabold text-ink">
                      {order.restaurant_name || shortOrderCode(order.order_id)}
                    </p>
                    <span
                      className={`shrink-0 rounded-pill px-2 py-0.5 text-[10px] font-bold ring-1 ${statusBadgeClasses(order.status)}`}
                    >
                      {order.status}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[10px] text-muted">
                    {shortOrderCode(order.order_id)}
                  </p>
                  <p className="mt-1 truncate text-xs text-muted">
                    {(order.items || [])
                      .slice(0, 2)
                      .map((i) => `${i.quantity}x ${i.name}`)
                      .join(", ") || "View receipt"}
                  </p>
                </button>

                <div className="mt-3 flex items-center justify-between border-t border-subtle/60 pt-2.5 text-xs">
                  <span className="font-extrabold tabular-nums text-ink">
                    &#8377;{order.total_amount ?? "--"}
                  </span>
                  <Link
                    to={`/restaurants/${encodeURIComponent(order.restaurant_id)}`}
                    className="inline-flex items-center gap-1 rounded-pill border border-brand-200 bg-brand-50 px-3 py-1 font-bold text-brand-700 transition hover:bg-brand-600 hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    Reorder
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
