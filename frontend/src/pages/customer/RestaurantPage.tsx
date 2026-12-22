import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Clock, MapPin, Minus, Plus, Star } from "lucide-react";
import { restaurantApi } from "../../api/endpoints";
import { ImageWithFallback } from "../../components/ImageWithFallback";
import { useCart } from "../../stores/cartStore";
import type { MenuItem, Restaurant } from "../../types";

export function RestaurantPage() {
  const { restaurantId = "" } = useParams();
  const { cart, addItem, updateQuantity, setOpen } = useCart();

  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  const grouped = useMemo(() => {
    const map = new Map<string, MenuItem[]>();
    for (const item of menu) {
      const cat = item.category || "Menu";
      const list = map.get(cat) || [];
      list.push(item);
      map.set(cat, list);
    }
    return Array.from(map.entries());
  }, [menu]);

  const qtyForItem = (itemId: string) =>
    cart.restaurant?.restaurant_id === restaurant?.restaurant_id
      ? cart.items.find((e) => e.item.item_id === itemId)?.quantity || 0
      : 0;

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10">
        <div className="h-56 animate-pulse rounded-3xl bg-stone-200/70" />
      </div>
    );
  }

  if (error || !restaurant) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 text-center">
        <p className="text-sm text-stone-600">{error || "Restaurant unavailable."}</p>
        <Link to="/" className="mt-4 inline-block text-sm font-semibold text-brand-700 hover:underline">
          Back to restaurants
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <Link
        to="/"
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-stone-600 hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" />
        All restaurants
      </Link>

      <div className="overflow-hidden rounded-3xl border border-stone-200 bg-white shadow-card">
        <div className="grid grid-cols-1 md:grid-cols-3">
          <ImageWithFallback
            src={restaurant.cover_image_url}
            alt={restaurant.name}
            className="h-52 w-full md:h-full"
          />
          <div className="p-6 md:col-span-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                  restaurant.is_open === "OPEN"
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-red-50 text-red-700"
                }`}
              >
                {restaurant.is_open}
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
                <Star className="h-3.5 w-3.5 fill-star text-star" />
                {restaurant.rating ?? "New"}
              </span>
            </div>
            <h1 className="mt-2 text-2xl font-extrabold text-ink sm:text-3xl">{restaurant.name}</h1>
            <p className="mt-1 text-sm text-stone-500">{restaurant.cuisine}</p>
            <div className="mt-4 flex flex-wrap gap-4 text-xs text-stone-600">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-4 w-4 text-brand-600" />
                Prep: {restaurant.avg_prep_mins ?? 20} mins
              </span>
              {restaurant.location?.address && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-4 w-4 text-stone-400" />
                  {restaurant.location.address}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-8 space-y-8">
        {grouped.map(([category, items]) => (
          <section key={category}>
            <h2 className="mb-3 text-lg font-bold text-ink">{category}</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {items.map((item) => {
                const qty = qtyForItem(item.item_id);
                const disabled = !item.is_available || restaurant.is_open !== "OPEN";
                return (
                  <div
                    key={item.item_id}
                    className={`flex gap-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-card ${
                      disabled ? "opacity-70" : ""
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex h-4 w-4 items-center justify-center rounded-sm border ${
                            item.is_veg ? "border-veg" : "border-nonveg"
                          }`}
                          title={item.is_veg ? "Vegetarian" : "Non-vegetarian"}
                        >
                          <span
                            className={`h-2 w-2 rounded-full ${
                              item.is_veg ? "bg-veg" : "bg-nonveg"
                            }`}
                          />
                        </span>
                        {!item.is_available && (
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-stone-500">
                            Sold out
                          </span>
                        )}
                      </div>
                      <h3 className="mt-1.5 font-bold text-ink">{item.name}</h3>
                      <p className="mt-0.5 line-clamp-2 text-xs text-stone-500">
                        {item.description}
                      </p>
                      <div className="mt-3 flex items-center justify-between">
                        <span className="text-sm font-bold text-ink">&#8377;{item.price}</span>
                        {qty > 0 ? (
                          <div className="flex items-center gap-1 rounded-xl border border-brand-200 bg-brand-50 p-1">
                            <button
                              type="button"
                              onClick={() => updateQuantity(item.item_id, qty - 1)}
                              className="rounded-lg p-1 text-brand-700 hover:bg-white"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="w-6 text-center text-xs font-bold text-brand-800">
                              {qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => addItem(restaurant, item)}
                              className="rounded-lg p-1 text-brand-700 hover:bg-white"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => addItem(restaurant, item)}
                            className="rounded-xl bg-brand-600 px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-brand-700 disabled:bg-stone-300"
                          >
                            Add
                          </button>
                        )}
                      </div>
                    </div>
                    <ImageWithFallback
                      src={item.image_url}
                      alt={item.name}
                      className="h-24 w-24 shrink-0 rounded-xl"
                    />
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {cart.items.length > 0 && cart.restaurant?.restaurant_id === restaurant.restaurant_id && (
        <div className="sticky bottom-4 mt-8 flex justify-center">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="rounded-2xl bg-ink px-6 py-3 text-sm font-bold text-white shadow-lift hover:bg-stone-800"
          >
            View Cart ({cart.items.reduce((s, e) => s + e.quantity, 0)} items)
          </button>
        </div>
      )}
    </div>
  );
}
