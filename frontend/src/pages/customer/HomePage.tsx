import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown,
  Banknote,
  Clock,
  Fish,
  Flame,
  MapPin,
  Navigation,
  Pizza,
  Search,
  ShieldCheck,
  Soup,
  Star,
  Utensils,
  UtensilsCrossed,
  Zap,
} from "lucide-react";
import { restaurantApi } from "../../api/endpoints";
import { ImageWithFallback } from "../../components/ImageWithFallback";
import { APP_NAME } from "../../config";
import type { Restaurant } from "../../types";

const CUISINE_CATEGORIES = [
  { key: "ALL", label: "All", keywords: [], icon: UtensilsCrossed },
  { key: "Biryani", label: "Biryani", keywords: ["biryani", "hyderabadi", "north indian"], icon: Flame },
  { key: "South Indian", label: "South Indian", keywords: ["south indian", "dosa", "tiffin", "breakfast"], icon: Soup },
  { key: "Seafood", label: "Seafood", keywords: ["seafood", "coastal", "andhra"], icon: Fish },
  { key: "Pizza", label: "Pizza", keywords: ["pizza", "italian", "wood-fired"], icon: Pizza },
  { key: "Pan-Asian", label: "Pan-Asian", keywords: ["pan-asian", "indo-chinese", "chinese", "wok"], icon: Utensils },
] as const;

const TRUST_ITEMS = [
  { title: "Fast Delivery", desc: "Hot meals dispatched right from local kitchens.", icon: Zap },
  { title: "Live GPS Tracking", desc: "Watch your rider move in real time on the map.", icon: Navigation },
  { title: "Verified Kitchens", desc: "Curated partner restaurants with live availability.", icon: ShieldCheck },
  { title: "COD Available", desc: "Pay conveniently with cash when your order arrives.", icon: Banknote },
] as const;

export function HomePage() {
  const gridRef = useRef<HTMLElement | null>(null);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [cuisineFilter, setCuisineFilter] = useState<string>("ALL");

  const loadRestaurants = async (nextCursor?: string | null) => {
    const isMore = Boolean(nextCursor);
    if (isMore) setLoadingMore(true);
    else setLoading(true);
    setError(null);

    try {
      const res = await restaurantApi.list({ limit: 12, cursor: nextCursor, is_open: "OPEN" });
      setRestaurants((prev) => (isMore ? [...prev, ...res.items] : res.items));
      setCursor(res.next_cursor);
    } catch {
      setError("Could not load restaurants right now.");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    void loadRestaurants(null);
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const activeCat = CUISINE_CATEGORIES.find((c) => c.key === cuisineFilter);
    return restaurants.filter((r) => {
      const haystack = `${r.name} ${r.cuisine}`.toLowerCase();
      const matchSearch = !q || haystack.includes(q);
      const matchCuisine =
        !activeCat ||
        activeCat.key === "ALL" ||
        activeCat.keywords.some((kw) => haystack.includes(kw));
      return matchSearch && matchCuisine;
    });
  }, [restaurants, search, cuisineFilter]);

  const scrollToGrid = () => {
    gridRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Warm sand hero banner */}
      <section className="mb-8 rounded-3xl border border-subtle bg-hero px-6 py-10 shadow-card sm:px-10 sm:py-14">
        <p className="text-xs font-bold uppercase tracking-widest text-brand-600">
          {APP_NAME} · Warm Fresh Market
        </p>
        <h1 className="mt-2 max-w-2xl text-3xl font-extrabold leading-tight tracking-tight text-ink sm:text-5xl">
          Local kitchens, <span className="text-brand-600">freshly prepared</span> & tracked live.
        </h1>
        <p className="mt-3 max-w-xl text-sm text-muted sm:text-base">
          Discover neighborhood favorites, place cash-on-delivery orders with server-verified
          pricing, and follow every turn on your live map.
        </p>

        <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 max-w-lg items-center gap-2 rounded-full border border-subtle bg-surface px-3 py-1.5 shadow-card">
            <Search className="ml-1 h-4 w-4 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search restaurants or cuisines..."
              className="w-full bg-transparent py-1.5 text-sm text-ink placeholder:text-muted focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={scrollToGrid}
            className="inline-flex items-center justify-center gap-1.5 rounded-full bg-brand-600 px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-brand-700"
          >
            Explore Kitchens
            <ArrowDown className="h-4 w-4" />
          </button>
        </div>
      </section>

      {/* Circular cuisine category filter strip */}
      <section aria-label="Cuisine categories" className="mb-8">
        <div className="flex gap-4 overflow-x-auto pb-2 sm:gap-6">
          {CUISINE_CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const active = cuisineFilter === cat.key;
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => setCuisineFilter(cat.key)}
                className="group flex shrink-0 flex-col items-center gap-2 text-center focus:outline-none"
              >
                <span
                  className={`flex h-16 w-16 items-center justify-center rounded-full border transition ${
                    active
                      ? "border-brand-600 bg-brand-600 text-white shadow-sm ring-4 ring-brand-50"
                      : "border-subtle bg-brand-50 text-brand-600 group-hover:border-brand-600/50"
                  }`}
                >
                  <Icon className="h-6 w-6" />
                </span>
                <span
                  className={`text-xs font-semibold ${
                    active ? "text-brand-700" : "text-ink group-hover:text-brand-600"
                  }`}
                >
                  {cat.label}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4-item trust strip */}
      <section className="mb-10 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TRUST_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.title}
              className="flex items-start gap-3 rounded-2xl border border-subtle bg-surface p-4 shadow-card"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                <Icon className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-ink">{item.title}</h2>
                <p className="mt-0.5 text-xs text-muted">{item.desc}</p>
              </div>
            </div>
          );
        })}
      </section>

      {/* Restaurants Grid */}
      <section ref={gridRef} id="restaurants-grid" className="scroll-mt-28">
        <div className="mb-5 flex items-end justify-between">
          <div>
            <h2 className="text-2xl font-extrabold tracking-tight text-ink">
              {cuisineFilter === "ALL" ? "Open Kitchens Near You" : `${cuisineFilter} Kitchens`}
            </h2>
            <p className="text-xs text-muted">
              Sorted by guest rating · {filtered.length} open now
            </p>
          </div>
          {cuisineFilter !== "ALL" && (
            <button
              type="button"
              onClick={() => setCuisineFilter("ALL")}
              className="text-xs font-semibold text-brand-600 hover:text-brand-700 hover:underline"
            >
              Clear filter
            </button>
          )}
        </div>

        {error && (
          <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-72 animate-pulse rounded-2xl bg-hero" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-subtle bg-surface p-12 text-center text-muted">
            No open restaurants match your filters.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((restaurant) => (
              <Link
                key={restaurant.restaurant_id}
                to={`/restaurants/${encodeURIComponent(restaurant.restaurant_id)}`}
                className="group overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card transition hover:-translate-y-0.5 hover:shadow-lift"
              >
                <div className="relative h-44 w-full overflow-hidden">
                  <ImageWithFallback
                    src={restaurant.cover_image_url}
                    alt={restaurant.name}
                    className="h-full w-full transition duration-300 group-hover:scale-105"
                  />
                  <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-surface/95 px-2.5 py-1 text-xs font-bold text-ink shadow-sm">
                    <Star className="h-3.5 w-3.5 fill-star text-star" />
                    {restaurant.rating ?? "New"}
                  </span>
                </div>
                <div className="p-4">
                  <h3 className="truncate text-lg font-bold text-ink group-hover:text-brand-600">
                    {restaurant.name}
                  </h3>
                  <p className="mt-0.5 truncate text-xs text-muted">{restaurant.cuisine}</p>
                  <div className="mt-3 flex items-center justify-between text-xs text-muted">
                    <span className="inline-flex items-center gap-1 font-medium text-ink">
                      <Clock className="h-3.5 w-3.5 text-brand-600" />
                      {restaurant.avg_prep_mins ?? 20} mins
                    </span>
                    {restaurant.location?.address && (
                      <span className="inline-flex max-w-[180px] items-center gap-1 truncate">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-muted" />
                        {restaurant.location.address}
                      </span>
                    )}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}

        {cursor && (
          <div className="mt-8 flex justify-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadRestaurants(cursor)}
              className="rounded-full border border-subtle bg-surface px-6 py-2.5 text-sm font-semibold text-ink shadow-card hover:bg-hero disabled:opacity-60"
            >
              {loadingMore ? "Loading..." : "Load more restaurants"}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
