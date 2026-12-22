import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import * as Tabs from "@radix-ui/react-tabs";
import { ArrowLeft, ArrowRight, Clock, Gift, MapPin, Minus, Package, Plus, Search, Star, Truck, X } from "lucide-react";
import { restaurantApi } from "../../api/endpoints";
import { FreebieProgressBar } from "../../components/FreebieProgressBar";
import { ImageWithFallback } from "../../components/ImageWithFallback";
import { RestaurantMonogram } from "../../components/RestaurantMonogram";
import { DEFAULT_DELIVERY_FEE } from "../../config";
import { useStorefront } from "../../context/StorefrontContext";
import { useCart } from "../../stores/cartStore";
import type { MenuItem, Restaurant } from "../../types";
import { deriveEtaMinutes, estimateOrderTotals } from "../../utils/eta";

type DietFilter = "ALL" | "VEG" | "NON_VEG";

function DietMark({ isVeg, label }: { isVeg: boolean; label?: string }) {
  return (
    <span
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border ${
        isVeg ? "border-veg" : "border-nonveg"
      }`}
      title={label || (isVeg ? "Vegetarian" : "Non-vegetarian")}
      aria-label={label || (isVeg ? "Vegetarian" : "Non-vegetarian")}
    >
      <span className={`h-2 w-2 rounded-pill ${isVeg ? "bg-veg" : "bg-nonveg"}`} />
    </span>
  );
}

function sectionId(category: string): string {
  return `menu-cat-${category.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

export function RestaurantPage() {
  const { restaurantId = "" } = useParams();
  const { selectedCity } = useStorefront();
  const { cart, totalItems, subtotal, addItem, updateQuantity, setOpen } = useCart();

  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dishSearch, setDishSearch] = useState("");
  const [dietFilter, setDietFilter] = useState<DietFilter>("ALL");
  const [activeCategory, setActiveCategory] = useState<string>("");
  const [cartNotice, setCartNotice] = useState<string>("");

  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    setLoading(true);
    setError(null);
    restaurantApi
      .detail(restaurantId)
      .then((res) => {
        setRestaurant(res.restaurant);
        setMenu(res.menu);
      })
      .catch(() => setError("Restaurant not found or unavailable."))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  const filteredMenu = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    return menu.filter((item) => {
      if (dietFilter === "VEG" && !item.is_veg) return false;
      if (dietFilter === "NON_VEG" && item.is_veg) return false;
      if (q) {
        const haystack = `${item.name} ${item.description || ""} ${item.category || ""}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [menu, dishSearch, dietFilter]);

  const grouped = useMemo(() => {
    const map = new Map<string, MenuItem[]>();
    for (const item of filteredMenu) {
      const cat = item.category || "Menu";
      const list = map.get(cat) || [];
      list.push(item);
      map.set(cat, list);
    }
    return Array.from(map.entries());
  }, [filteredMenu]);

  useEffect(() => {
    if (grouped.length > 0 && !grouped.some(([cat]) => cat === activeCategory)) {
      setActiveCategory(grouped[0][0]);
    }
  }, [grouped, activeCategory]);

  // Scroll-spy updating active category jump pill cleanly
  useEffect(() => {
    if (grouped.length === 0 || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const matchedCat = visible[0].target.getAttribute("data-category");
          if (matchedCat) setActiveCategory(matchedCat);
        }
      },
      { rootMargin: "-140px 0px -60% 0px", threshold: 0.01 },
    );

    for (const [cat] of grouped) {
      const el = sectionRefs.current[cat];
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [grouped]);

  const jumpToCategory = (category: string) => {
    setActiveCategory(category);
    const el = sectionRefs.current[category];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const qtyForItem = (itemId: string) =>
    cart.restaurant?.restaurant_id === restaurant?.restaurant_id
      ? cart.items.find((e) => e.item.item_id === itemId)?.quantity || 0
      : 0;

  const handleAdd = (item: MenuItem) => {
    if (!restaurant) return;
    addItem(restaurant, item);
    setCartNotice(`Added ${item.name} to cart.`);
  };

  const handleUpdateQty = (item: MenuItem, nextQty: number) => {
    updateQuantity(item.item_id, nextQty);
    setCartNotice(
      nextQty <= 0 ? `Removed ${item.name} from cart.` : `${item.name} quantity set to ${nextQty}.`,
    );
  };

  const eta = restaurant
    ? deriveEtaMinutes(restaurant.avg_prep_mins, restaurant.location, selectedCity)
    : null;
  const estimatedTotals = useMemo(() => {
    const activeKitchen =
      cart.restaurant?.restaurant_id === restaurant?.restaurant_id
        ? restaurant || cart.restaurant
        : cart.restaurant;
    return estimateOrderTotals(
      activeKitchen,
      totalItems > 0 ? subtotal : 0,
      selectedCity.lat,
      selectedCity.lng,
    );
  }, [cart.restaurant, restaurant, totalItems, subtotal, selectedCity.lat, selectedCity.lng]);
  const floatingTotal = estimatedTotals.total.toFixed(2).replace(/\.00$/, "");

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
        <div className="skeleton-shimmer h-48 w-full rounded-xl" />
        <div className="skeleton-shimmer h-12 w-full rounded-lg" />
        <div className="space-y-4">
          {[1, 2, 3].map((n) => (
            <div key={n} className="skeleton-shimmer h-32 w-full rounded-lg" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !restaurant) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 text-center">
        <p className="text-sm text-muted">{error || "Restaurant unavailable."}</p>
        <Link to="/" className="mt-4 inline-block text-sm font-semibold text-brand-600 hover:underline">
          Back to kitchens
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <div className="sr-only" aria-live="polite">
        {cartNotice}
      </div>

      <Link
        to="/"
        className="mb-4 inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-muted transition hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        All kitchens
      </Link>

      {/* Clean Horizontal Restaurant Header Card */}
      <section className="overflow-hidden rounded-xl border border-subtle bg-surface shadow-card">
        <div className="flex flex-col md:flex-row">
          <div className="aspect-[16/10] w-full shrink-0 overflow-hidden bg-hero md:aspect-auto md:w-80">
            {restaurant.cover_image_url ? (
              <ImageWithFallback
                src={restaurant.cover_image_url}
                alt={restaurant.name}
                width={320}
                height={200}
                fetchPriority="high"
                className="h-full w-full"
              />
            ) : (
              <RestaurantMonogram
                name={restaurant.name}
                cuisine={restaurant.cuisine}
                className="h-full w-full"
              />
            )}
          </div>

          <div className="flex flex-1 flex-col justify-between p-5 sm:p-6">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-pill border border-subtle bg-canvas px-2.5 py-0.5 text-xs font-semibold text-ink">
                  <span
                    className={`h-2 w-2 rounded-pill ${
                      restaurant.is_open === "OPEN" ? "bg-veg" : "bg-nonveg"
                    }`}
                  />
                  {restaurant.is_open === "OPEN" ? "Open now" : "Closed"}
                </span>

                {(restaurant.rating_count ?? 0) > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-pill bg-brand-50 px-2.5 py-0.5 text-xs font-bold tabular-nums text-ink">
                    <Star className="h-3.5 w-3.5 fill-star text-star" aria-hidden="true" />
                    {(restaurant.rating ?? 0).toFixed(1)} ({restaurant.rating_count})
                  </span>
                ) : (
                  <span className="rounded-pill bg-brand-50 px-2.5 py-0.5 text-xs font-bold text-ink">
                    New
                  </span>
                )}
              </div>

              <h1 className="mt-2.5 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
                {restaurant.name}
              </h1>
              <p className="mt-1 text-sm text-muted">{restaurant.cuisine}</p>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-subtle/70 pt-3.5 text-xs text-muted">
              {eta !== null && (
                <span className="inline-flex items-center gap-1.5 font-semibold tabular-nums text-ink">
                  <Clock className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  {eta} min ETA
                </span>
              )}
              <span className="font-semibold tabular-nums text-ink">
                &#8377;{DEFAULT_DELIVERY_FEE} delivery
              </span>
              {typeof restaurant.packing_fee === "number" && restaurant.packing_fee > 0 && (
                <span className="font-semibold tabular-nums text-ink">
                  &#8377;{restaurant.packing_fee} packing
                </span>
              )}
              {restaurant.opens_at && restaurant.closes_at && (
                <span className="tabular-nums">
                  {restaurant.opens_at}&ndash;{restaurant.closes_at}
                </span>
              )}
              {restaurant.location?.address && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                  {restaurant.location.address}
                </span>
              )}
            </div>
            {/* Rule chips derived strictly from API metadata */}
            <div className="mt-3 flex flex-wrap gap-2">
              {typeof restaurant.delivery_radius_km === "number" &&
                restaurant.delivery_radius_km > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-pill border border-subtle bg-canvas px-2.5 py-1 text-[11px] font-semibold tabular-nums text-ink">
                    <MapPin className="h-3 w-3 text-brand-600" aria-hidden="true" />
                    Delivers up to {restaurant.delivery_radius_km} km
                  </span>
                )}
              {typeof restaurant.free_delivery_within_km === "number" &&
                restaurant.free_delivery_within_km > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-pill border border-brand-200 bg-brand-50 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-brand-700">
                    <Truck className="h-3 w-3" aria-hidden="true" />
                    Free delivery within {restaurant.free_delivery_within_km} km
                  </span>
                )}
              {typeof restaurant.packing_fee === "number" && restaurant.packing_fee > 0 && (
                <span className="inline-flex items-center gap-1 rounded-pill border border-subtle bg-canvas px-2.5 py-1 text-[11px] font-semibold tabular-nums text-ink">
                  <Package className="h-3 w-3 text-muted" aria-hidden="true" />
                  &#8377;{restaurant.packing_fee} packing
                </span>
              )}
              {restaurant.free_item_name && (restaurant.free_item_threshold ?? 0) > 0 && (
                <span className="inline-flex items-center gap-1 rounded-pill border border-brand-200 bg-brand-50 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-brand-700">
                  <Gift className="h-3 w-3" aria-hidden="true" />
                  Free {restaurant.free_item_name} above &#8377;{restaurant.free_item_threshold}
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Live freebie progress bar on menu when restaurant configures one */}
      {restaurant.free_item_name && (restaurant.free_item_threshold ?? 0) > 0 && (
        <FreebieProgressBar
          subtotal={cart.restaurant?.restaurant_id === restaurant.restaurant_id ? subtotal : 0}
          threshold={restaurant.free_item_threshold}
          freeItemName={restaurant.free_item_name}
          className="mt-4"
        />
      )}

      {/* Sticky Filter & Category Jump Bar */}
      <div className="sticky top-16 z-20 -mx-4 mt-6 border-b border-subtle bg-canvas/95 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {/* In-menu search */}
          <div className="flex max-w-sm flex-1 items-center gap-2 rounded-pill border border-subtle bg-surface px-3 py-1.5 shadow-card focus-within:border-brand-600">
            <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            <input
              type="search"
              value={dishSearch}
              onChange={(e) => setDishSearch(e.target.value)}
              placeholder="Search dishes..."
              aria-label="Search dishes in menu"
              className="w-full bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
            />
            {dishSearch && (
              <button
                type="button"
                onClick={() => setDishSearch("")}
                aria-label="Clear dish search"
                className="rounded-pill p-0.5 text-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Segmented All / Veg / Non-Veg toggle using Radix Tabs */}
          <Tabs.Root
            value={dietFilter}
            onValueChange={(value) => setDietFilter(value as DietFilter)}
          >
            <Tabs.List
              aria-label="Dietary filter"
              className="inline-flex rounded-pill border border-subtle bg-surface p-1 shadow-card"
            >
              <Tabs.Trigger
                value="ALL"
                className="rounded-pill px-3 py-1 text-xs font-semibold text-muted transition data-[state=active]:bg-ink data-[state=active]:text-white hover:text-ink"
              >
                All
              </Tabs.Trigger>
              <Tabs.Trigger
                value="VEG"
                className="inline-flex items-center gap-1.5 rounded-pill px-3 py-1 text-xs font-semibold text-muted transition data-[state=active]:bg-brand-50 data-[state=active]:text-ink data-[state=active]:ring-1 data-[state=active]:ring-veg hover:text-ink"
              >
                <DietMark isVeg label="Vegetarian only" />
                Veg
              </Tabs.Trigger>
              <Tabs.Trigger
                value="NON_VEG"
                className="inline-flex items-center gap-1.5 rounded-pill px-3 py-1 text-xs font-semibold text-muted transition data-[state=active]:bg-brand-50 data-[state=active]:text-ink data-[state=active]:ring-1 data-[state=active]:ring-nonveg hover:text-ink"
              >
                <DietMark isVeg={false} label="Non-vegetarian only" />
                Non-Veg
              </Tabs.Trigger>
            </Tabs.List>
          </Tabs.Root>
        </div>

        {/* Category jump pills with scroll-spy */}
        {grouped.length > 1 && (
          <nav
            aria-label="Menu categories"
            className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-0.5"
          >
            {grouped.map(([category, items]) => {
              const active = activeCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => jumpToCategory(category)}
                  className={`shrink-0 rounded-pill border px-3 py-1 text-xs font-semibold transition ${
                    active
                      ? "border-brand-600 bg-brand-600 text-white"
                      : "border-subtle bg-surface text-ink hover:border-brand-200 hover:bg-brand-50"
                  }`}
                >
                  {category}{" "}
                  <span className="tabular-nums opacity-75">({items.length})</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/* Dish Rows */}
      <div className="mt-6 space-y-8 pb-24">
        {grouped.length === 0 ? (
          <div className="rounded-xl border border-subtle bg-surface p-10 text-center shadow-card">
            <p className="text-sm font-semibold text-ink">No dishes match your filter.</p>
            <button
              type="button"
              onClick={() => {
                setDishSearch("");
                setDietFilter("ALL");
              }}
              className="mt-3 rounded-pill bg-brand-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-brand-700"
            >
              Clear filters
            </button>
          </div>
        ) : (
          grouped.map(([category, items]) => (
            <section
              key={category}
              id={sectionId(category)}
              data-category={category}
              ref={(el) => {
                sectionRefs.current[category] = el;
              }}
              className="scroll-mt-44"
            >
              <div className="mb-3 flex items-baseline justify-between border-b border-subtle pb-2">
                <h2 className="text-lg font-extrabold text-ink">{category}</h2>
                <span className="text-xs font-medium tabular-nums text-muted">
                  {items.length} {items.length === 1 ? "dish" : "dishes"}
                </span>
              </div>

              <div className="divide-y divide-subtle rounded-xl border border-subtle bg-surface shadow-card">
                {items.map((item) => {
                  const qty = qtyForItem(item.item_id);
                  const disabled = !item.is_available || restaurant.is_open !== "OPEN";
                  return (
                    <article
                      key={item.item_id}
                      className={`flex items-start justify-between gap-4 p-4 sm:p-5 ${
                        disabled ? "opacity-65" : ""
                      }`}
                    >
                      {/* Left column: Veg mark, title, price, optional description */}
                      <div className="min-w-0 flex-1 pr-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <DietMark isVeg={item.is_veg} />
                          {(item.tags || []).map((tag) => (
                            <span
                              key={tag}
                              className="rounded-pill border border-brand-200 bg-brand-50 px-2 py-0.5 text-[10px] font-bold text-brand-700"
                            >
                              {tag}
                            </span>
                          ))}
                          {!item.is_available && (
                            <span className="rounded-pill bg-hero px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted">
                              Currently unavailable
                            </span>
                          )}
                        </div>
                        <h3 className="mt-1.5 text-base font-bold text-ink">{item.name}</h3>
                        <p className="mt-1 text-sm font-bold tabular-nums text-ink">
                          &#8377;{item.price}
                        </p>
                        {item.description?.trim() && (
                          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted sm:text-sm">
                            {item.description}
                          </p>
                        )}
                      </div>

                      {/* Right column: image + overlapping stepper, or text-only row control when no photo */}
                      {item.image_url ? (
                        <div className="relative shrink-0 pb-3">
                          <ImageWithFallback
                            src={item.image_url}
                            alt={item.name}
                            width={112}
                            height={112}
                            className="h-24 w-24 rounded-lg border border-subtle/70 sm:h-28 sm:w-28"
                          />

                          <div className="absolute bottom-0 left-1/2 -translate-x-1/2">
                            {qty > 0 ? (
                              <div
                                key="stepper"
                                className="animate-stepper-pop flex items-center gap-1 rounded-pill border border-brand-600 bg-brand-600 px-1.5 py-1 text-white shadow-card"
                              >
                                <button
                                  type="button"
                                  onClick={() => handleUpdateQty(item, qty - 1)}
                                  aria-label={`Decrease quantity of ${item.name}`}
                                  className="flex h-7 w-7 items-center justify-center rounded-pill transition hover:bg-brand-700"
                                >
                                  <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <span
                                  className="min-w-[20px] text-center text-xs font-extrabold tabular-nums"
                                  aria-live="polite"
                                >
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleAdd(item)}
                                  aria-label={`Increase quantity of ${item.name}`}
                                  className="flex h-7 w-7 items-center justify-center rounded-pill transition hover:bg-brand-700"
                                >
                                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() => handleAdd(item)}
                                aria-label={`Add ${item.name} to cart`}
                                className="animate-stepper-pop min-h-[36px] rounded-pill border border-brand-200 bg-surface px-5 py-1.5 text-xs font-extrabold tracking-wide text-brand-600 shadow-card transition hover:bg-brand-600 hover:text-white disabled:border-subtle disabled:bg-hero disabled:text-muted"
                              >
                                ADD
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="flex shrink-0 items-center self-center">
                          {qty > 0 ? (
                            <div
                              key="stepper"
                              className="animate-stepper-pop flex min-h-[44px] items-center gap-1 rounded-pill border border-brand-600 bg-brand-600 px-1.5 py-1 text-white shadow-card"
                            >
                              <button
                                type="button"
                                onClick={() => handleUpdateQty(item, qty - 1)}
                                aria-label={`Decrease quantity of ${item.name}`}
                                className="flex h-8 w-8 items-center justify-center rounded-pill transition hover:bg-brand-700"
                              >
                                <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <span
                                className="min-w-[20px] text-center text-xs font-extrabold tabular-nums"
                                aria-live="polite"
                              >
                                {qty}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleAdd(item)}
                                aria-label={`Increase quantity of ${item.name}`}
                                className="flex h-8 w-8 items-center justify-center rounded-pill transition hover:bg-brand-700"
                              >
                                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() => handleAdd(item)}
                              aria-label={`Add ${item.name} to cart`}
                              className="animate-stepper-pop min-h-[44px] rounded-pill border border-brand-200 bg-surface px-6 py-2 text-xs font-extrabold tracking-wide text-brand-600 shadow-card transition hover:bg-brand-600 hover:text-white disabled:border-subtle disabled:bg-hero disabled:text-muted"
                            >
                              ADD
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </div>

      {/* Floating Bottom Cart Bar */}
      {totalItems > 0 && (
        <div className="fixed bottom-20 left-4 right-4 z-30 mx-auto max-w-xl md:bottom-6">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="animate-sheet-up flex w-full items-center justify-between rounded-pill bg-ink px-5 py-3.5 text-white shadow-float transition hover:opacity-95"
          >
            <span className="text-sm font-bold tabular-nums">
              {totalItems} {totalItems === 1 ? "item" : "items"} &bull; &#8377;{floatingTotal}
            </span>
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-brand-200">
              View Cart
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
