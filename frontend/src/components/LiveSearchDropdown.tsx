import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import * as Tabs from "@radix-ui/react-tabs";
import { Clock, Minus, Plus, Star, Store, UtensilsCrossed } from "lucide-react";
import { ApiError } from "../api/client";
import { searchApi } from "../api/endpoints";
import { useCart } from "../stores/cartStore";
import type { Restaurant, SearchDishResult, SearchResponse } from "../types";

interface LiveSearchDropdownProps {
  query: string;
  open: boolean;
  onClose: () => void;
  knownRestaurants?: Restaurant[];
  className?: string;
}

export function LiveSearchDropdown({
  query,
  open,
  onClose,
  knownRestaurants = [],
  className = "",
}: LiveSearchDropdownProps) {
  const { cart, addItem, updateQuantity } = useCart();
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [tab, setTab] = useState<"dishes" | "kitchens">("dishes");

  const trimmed = query.trim();

  useEffect(() => {
    if (!open || trimmed.length < 2) {
      setResults(null);
      setSearchError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setSearchError(null);
    const timer = window.setTimeout(() => {
      searchApi
        .query(trimmed, 16)
        .then((res) => {
          if (!cancelled) {
            setResults(res);
            setSearchError(null);
            if (res.dishes.length === 0 && res.restaurants.length > 0) {
              setTab("kitchens");
            } else {
              setTab("dishes");
            }
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setResults(null);
            setSearchError(
              err instanceof ApiError ? err.message : "Search is temporarily unavailable.",
            );
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, open]);

  if (!open || trimmed.length < 2) return null;

  const qtyForDish = (dish: SearchDishResult) =>
    cart.restaurant?.restaurant_id === dish.restaurant_id
      ? cart.items.find((e) => e.item.item_id === dish.item_id)?.quantity || 0
      : 0;

  const handleAddDish = (dish: SearchDishResult) => {
    const existingRst =
      knownRestaurants.find((r) => r.restaurant_id === dish.restaurant_id) ||
      results?.restaurants.find((r) => r.restaurant_id === dish.restaurant_id) ||
      ({
        restaurant_id: dish.restaurant_id,
        name: dish.restaurant_name,
        cuisine: "",
        is_open: "OPEN",
        avg_prep_mins: dish.avg_prep_mins,
      } satisfies Restaurant);

    addItem(existingRst, {
      restaurant_id: dish.restaurant_id,
      item_id: dish.item_id,
      name: dish.name,
      description: "",
      price: dish.price,
      category: dish.category,
      is_veg: dish.is_veg,
      is_available: dish.is_available,
      tags: dish.tags,
      image_key: dish.image_key,
      image_url: dish.image_url,
    });
  };

  return (
    <div
      className={`z-50 max-h-[420px] w-full overflow-hidden rounded-xl border border-subtle bg-surface shadow-float ${className}`}
      role="region"
      aria-label="Search results"
    >
      <Tabs.Root value={tab} onValueChange={(v) => setTab(v as "dishes" | "kitchens")}>
        <div className="flex items-center justify-between border-b border-subtle bg-canvas/80 px-3 py-2">
          <Tabs.List className="inline-flex gap-1 rounded-pill border border-subtle bg-surface p-0.5">
            <Tabs.Trigger
              value="dishes"
              className="inline-flex items-center gap-1 rounded-pill px-3 py-1 text-xs font-bold text-muted transition data-[state=active]:bg-brand-600 data-[state=active]:text-white"
            >
              <UtensilsCrossed className="h-3 w-3" aria-hidden="true" />
              Dishes{" "}
              <span className="tabular-nums opacity-80">
                ({results?.dishes.length ?? 0})
              </span>
            </Tabs.Trigger>
            <Tabs.Trigger
              value="kitchens"
              className="inline-flex items-center gap-1 rounded-pill px-3 py-1 text-xs font-bold text-muted transition data-[state=active]:bg-brand-600 data-[state=active]:text-white"
            >
              <Store className="h-3 w-3" aria-hidden="true" />
              Kitchens{" "}
              <span className="tabular-nums opacity-80">
                ({results?.restaurants.length ?? 0})
              </span>
            </Tabs.Trigger>
          </Tabs.List>
          <button
            type="button"
            onClick={onClose}
            className="text-[11px] font-semibold text-muted hover:text-ink"
          >
            Close
          </button>
        </div>

        <div className="max-h-[360px] overflow-y-auto p-2">
          {loading ? (
            <div className="space-y-2 p-2">
              {[1, 2, 3].map((n) => (
                <div key={n} className="skeleton-shimmer h-14 w-full rounded-lg" />
              ))}
            </div>
          ) : searchError ? (
            <p role="alert" className="p-6 text-center text-xs font-semibold text-nonveg">
              {searchError}
            </p>
          ) : !results ? null : (
            <>
              <Tabs.Content value="dishes" className="outline-none">
                {results.dishes.length === 0 ? (
                  <p className="p-6 text-center text-xs text-muted">
                    No dishes matching &ldquo;{trimmed}&rdquo;.
                  </p>
                ) : (
                  <ul className="divide-y divide-subtle">
                    {results.dishes.map((dish) => {
                      const qty = qtyForDish(dish);
                      return (
                        <li
                          key={`${dish.restaurant_id}:${dish.item_id}`}
                          className="flex items-center justify-between gap-3 rounded-lg p-2.5 transition hover:bg-hero/60"
                        >
                          <Link
                            to={`/restaurants/${encodeURIComponent(dish.restaurant_id)}`}
                            onClick={onClose}
                            className="min-w-0 flex-1"
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[2px] border ${
                                  dish.is_veg ? "border-veg" : "border-nonveg"
                                }`}
                                aria-label={dish.is_veg ? "Vegetarian" : "Non-vegetarian"}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-pill ${
                                    dish.is_veg ? "bg-veg" : "bg-nonveg"
                                  }`}
                                />
                              </span>
                              <p className="truncate text-sm font-bold text-ink">{dish.name}</p>
                            </div>
                            <p className="mt-0.5 truncate text-[11px] text-muted">
                              <span className="font-bold tabular-nums text-ink">
                                &#8377;{dish.price}
                              </span>{" "}
                              &middot; {dish.restaurant_name}
                              {dish.avg_prep_mins ? ` · ${dish.avg_prep_mins} min` : ""}
                            </p>
                          </Link>

                          {!dish.is_available ? (
                            <span className="shrink-0 rounded-pill bg-hero px-2.5 py-1 text-[10px] font-bold text-muted">
                              Unavailable
                            </span>
                          ) : qty > 0 ? (
                            <div className="flex shrink-0 items-center gap-1 rounded-pill bg-brand-600 px-1 py-0.5 text-white shadow-card">
                              <button
                                type="button"
                                onClick={() => updateQuantity(dish.item_id, qty - 1)}
                                aria-label={`Decrease quantity of ${dish.name}`}
                                className="flex h-6 w-6 items-center justify-center rounded-pill hover:bg-brand-700"
                              >
                                <Minus className="h-3 w-3" aria-hidden="true" />
                              </button>
                              <span className="min-w-[16px] text-center text-xs font-extrabold tabular-nums">
                                {qty}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleAddDish(dish)}
                                aria-label={`Increase quantity of ${dish.name}`}
                                className="flex h-6 w-6 items-center justify-center rounded-pill hover:bg-brand-700"
                              >
                                <Plus className="h-3 w-3" aria-hidden="true" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleAddDish(dish)}
                              aria-label={`Add ${dish.name} from ${dish.restaurant_name}`}
                              className="shrink-0 rounded-pill border border-brand-200 bg-brand-50 px-3 py-1 text-[11px] font-extrabold text-brand-700 transition hover:bg-brand-600 hover:text-white"
                            >
                              + ADD
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Tabs.Content>

              <Tabs.Content value="kitchens" className="outline-none">
                {results.restaurants.length === 0 ? (
                  <p className="p-6 text-center text-xs text-muted">
                    No kitchens matching &ldquo;{trimmed}&rdquo;.
                  </p>
                ) : (
                  <ul className="divide-y divide-subtle">
                    {results.restaurants.map((rst) => (
                      <li key={rst.restaurant_id}>
                        <Link
                          to={`/restaurants/${encodeURIComponent(rst.restaurant_id)}`}
                          onClick={onClose}
                          className="flex items-center justify-between gap-3 rounded-lg p-2.5 transition hover:bg-hero/60"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-display text-sm font-bold text-ink">
                              {rst.name}
                            </p>
                            <p className="truncate text-[11px] text-muted">{rst.cuisine}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2 text-[11px] font-semibold tabular-nums text-muted">
                            {rst.avg_prep_mins && (
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="h-3 w-3 text-brand-600" aria-hidden="true" />
                                {rst.avg_prep_mins}m
                              </span>
                            )}
                            {(rst.rating_count ?? 0) > 0 ? (
                              <span className="inline-flex items-center gap-0.5 rounded-pill bg-brand-50 px-2 py-0.5 text-ink">
                                <Star className="h-3 w-3 fill-star text-star" aria-hidden="true" />
                                {(rst.rating ?? 0).toFixed(1)}
                              </span>
                            ) : (
                              <span className="rounded-pill bg-brand-50 px-2 py-0.5 text-ink">
                                New
                              </span>
                            )}
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Tabs.Content>
            </>
          )}
        </div>
      </Tabs.Root>
    </div>
  );
}
