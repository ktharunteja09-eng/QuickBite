import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowDownUp,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Leaf,
  MapPin,
  Search,
  Snowflake,
  Star,
  Store,
  Truck,
  UtensilsCrossed,
  X,
  Zap,
} from "lucide-react";
import { restaurantApi } from "../../api/endpoints";
import { BrandArt } from "../../components/BrandArt";
import { ImageWithFallback } from "../../components/ImageWithFallback";
import { LiveSearchDropdown } from "../../components/LiveSearchDropdown";
import { MarketplaceStrip } from "../../components/MarketplaceStrip";
import { RestaurantMonogram } from "../../components/RestaurantMonogram";
import { APP_NAME, DEFAULT_DELIVERY_FEE } from "../../config";
import { useStorefront } from "../../context/StorefrontContext";
import { useTheme } from "../../context/ThemeContext";
import type { Restaurant } from "../../types";
import { deriveEtaMinutes, deriveEtaRange, haversineKm } from "../../utils/eta";
import { extractLocality, getTimeOfDayConfig, minutesUntilClose } from "../../utils/timeOfDay";

interface CravingTile {
  key: string;
  label: string;
  image: string;
  keywords: readonly string[];
}

const CRAVING_TILES: readonly CravingTile[] = [
  { key: "biryani", label: "Biryani", image: "/images/ui/cat-biryani.webp", keywords: ["biryani"] },
  { key: "dosa", label: "Dosa & Tiffins", image: "/images/ui/cat-dosa.webp", keywords: ["south indian", "breakfast", "tiffin"] },
  { key: "mandi", label: "Mandi", image: "/images/ui/cat-mandi.webp", keywords: ["mandi", "arabian"] },
  { key: "pizza", label: "Pizza", image: "/images/ui/cat-pizza.webp", keywords: ["pizza", "cafe"] },
  { key: "chinese", label: "Chinese", image: "/images/ui/cat-chinese.webp", keywords: ["chinese", "pan-asian"] },
  { key: "seafood", label: "Seafood", image: "/images/ui/cat-seafood.webp", keywords: ["seafood", "andhra"] },
  { key: "meals", label: "Meals & Combos", image: "/images/ui/cat-meals.webp", keywords: ["north indian", "combos", "indian"] },
  { key: "desserts", label: "Desserts", image: "/images/ui/cat-desserts.webp", keywords: ["desserts", "ice cream", "beverages"] },
];

interface CollectionDef {
  key: "biryani" | "tiffins" | "grills" | "desserts";
  title: string;
  subtitle: string;
  image: string;
  matches: (r: Restaurant) => boolean;
}

const COLLECTIONS: readonly CollectionDef[] = [
  {
    key: "biryani",
    title: "Biryani & Mandi Trail",
    subtitle: "Dum handis, potlam specials & royal platters",
    image: "/images/ui/col-biryani.webp",
    matches: (r) => /\b(biryani|mandi|andhra)\b/i.test(r.cuisine),
  },
  {
    key: "tiffins",
    title: "Pure Veg Tiffin Legends",
    subtitle: "Crispy ghee dosas, fluffy idlis & filter coffee",
    image: "/images/ui/col-tiffins.webp",
    matches: (r) =>
      r.is_pure_veg === true && /\b(south indian|breakfast|tiffin)\b/i.test(r.cuisine),
  },
  {
    key: "grills",
    title: "Charcoal Grills & Wok Nights",
    subtitle: "Smoky Al-Fahm, tandoori skewers & wok-tossed plates",
    image: "/images/ui/col-grills.webp",
    matches: (r) => /\b(arabian|tandoori|chinese|pan-asian|seafood)\b/i.test(r.cuisine),
  },
  {
    key: "desserts",
    title: "Sweet Tooth & Cafe Cravings",
    subtitle: "Stone-cold sundaes, waffles, shakes & artisan pizza",
    image: "/images/ui/col-desserts.webp",
    matches: (r) => /\b(desserts|ice cream|pizza|cafe|beverages)\b/i.test(r.cuisine),
  },
];

/** Real-data bold uppercase offer hook shown bottom-left over dark image scrim. */
function cardValueHook(restaurant: Restaurant): string | null {
  if (
    restaurant.free_item_name?.trim() &&
    typeof restaurant.free_item_threshold === "number" &&
    restaurant.free_item_threshold > 0
  ) {
    return `FREE ${restaurant.free_item_name.trim().toUpperCase()} ABOVE ₹${restaurant.free_item_threshold}`;
  }
  if (typeof restaurant.free_delivery_within_km === "number" && restaurant.free_delivery_within_km > 0) {
    return "FREE DELIVERY";
  }
  if (typeof restaurant.min_price === "number" && restaurant.min_price > 0) {
    return `ITEMS FROM ₹${restaurant.min_price}`;
  }
  return null;
}

function deliveryFeeLabel(restaurant: Restaurant, userCity: { lat: number; lng: number }): {
  label: string;
  isFree: boolean;
} {
  const freeWithin = restaurant.free_delivery_within_km ?? 0;
  if (freeWithin > 0) {
    if (!restaurant.location) return { label: "Free Delivery", isFree: true };
    const km = haversineKm(
      restaurant.location.lat,
      restaurant.location.lng,
      userCity.lat,
      userCity.lng,
    );
    if (km <= freeWithin || km > 0) {
      return { label: "Free Delivery", isFree: true };
    }
  }
  return { label: `₹${DEFAULT_DELIVERY_FEE} delivery`, isFree: false };
}

function hasFreeDelivery(restaurant: Restaurant): boolean {
  return (
    typeof restaurant.free_delivery_within_km === "number" &&
    restaurant.free_delivery_within_km > 0
  );
}

function UiPhoto({
  src,
  alt,
  className = "",
  fallbackClass = "brand-hero-gradient",
}: {
  src: string;
  alt: string;
  className?: string;
  fallbackClass?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div className={`flex items-center justify-center ${fallbackClass} ${className}`} aria-hidden="true">
        <UtensilsCrossed className="h-7 w-7 text-white/60" />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
}

function KitchenCard({
  restaurant,
  etaRange,
  selectedCity,
  priority = false,
}: {
  restaurant: Restaurant;
  etaRange: { min: number; max: number; label: string } | null;
  selectedCity: { lat: number; lng: number };
  priority?: boolean;
}) {
  const hasRating = (restaurant.rating_count ?? 0) > 0;
  const hook = cardValueHook(restaurant);
  const closesIn = minutesUntilClose(restaurant.closes_at, restaurant.is_open, new Date(), 45);
  const locality = extractLocality(restaurant.location?.address);
  const fee = deliveryFeeLabel(restaurant, selectedCity);

  return (
    <Link
      to={`/restaurants/${encodeURIComponent(restaurant.restaurant_id)}`}
      className={`group flex flex-col transition-transform duration-200 hover:-translate-y-1 ${
        restaurant.is_open !== "OPEN" ? "opacity-75" : ""
      }`}
    >
      {/* Frameless rounded-2xl 16:10 photo — STRICT MAX 2 overlays */}
      <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl bg-hero shadow-card">
        {restaurant.cover_image_url ? (
          <ImageWithFallback
            src={restaurant.cover_image_url}
            alt={restaurant.name}
            width={640}
            height={400}
            fetchPriority={priority ? "high" : undefined}
            className="h-full w-full transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <RestaurantMonogram
            name={restaurant.name}
            cuisine={restaurant.cuisine}
            featuredItems={restaurant.featured_items}
            className="h-full w-full transition-transform duration-300 group-hover:scale-[1.03]"
          />
        )}

        {/* Smooth bottom dark gradient scrim */}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-ink/90 via-ink/50 to-transparent"
          aria-hidden="true"
        />

        {/* Overlay 1 (bottom-left): single real uppercase value hook */}
        {hook && (
          <p className="absolute bottom-3 left-3.5 right-3.5 truncate font-display text-base font-extrabold uppercase tracking-tight text-white drop-shadow-sm">
            {hook}
          </p>
        )}

        {/* Overlay 2 (top-left, ONLY when closed or urgent <= 45 mins) */}
        {restaurant.is_open !== "OPEN" ? (
          <span className="absolute left-3 top-3 rounded-pill bg-ink/85 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white backdrop-blur-sm">
            Closed
          </span>
        ) : closesIn !== null ? (
          <span className="absolute left-3 top-3 rounded-pill bg-nonveg/90 px-2.5 py-1 text-[10px] font-bold tabular-nums text-white backdrop-blur-sm">
            Closes in {closesIn}m
          </span>
        ) : null}
      </div>

      {/* Frameless editorial typography block below photo */}
      <div className="px-1 pt-3">
        {/* Row 1: Restaurant Name + Zomato green rating badge / subtle New pill */}
        <div className="flex items-start justify-between gap-2.5">
          <h3 className="font-display text-lg font-extrabold leading-snug tracking-tight text-ink group-hover:text-brand-600">
            {restaurant.name}
          </h3>

          {hasRating ? (
            <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md bg-veg px-1.5 py-0.5 text-xs font-extrabold tabular-nums text-white">
              {(restaurant.rating ?? 0).toFixed(1)}
              <Star className="h-3 w-3 fill-white text-white" aria-hidden="true" />
            </span>
          ) : (
            <span className="mt-0.5 shrink-0 rounded-md border border-subtle bg-hero px-2 py-0.5 text-[11px] font-bold text-ink">
              New
            </span>
          )}
        </div>

        {/* Row 2: Prep/ETA range · Pure Veg dot · Free Delivery / ₹fee */}
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold tabular-nums text-ink">
          {etaRange && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
              {etaRange.label}
            </span>
          )}

          {restaurant.is_pure_veg && (
            <>
              <span className="text-muted" aria-hidden="true">
                &middot;
              </span>
              <span className="inline-flex items-center gap-1 text-veg">
                <Leaf className="h-3 w-3" aria-hidden="true" />
                Pure Veg
              </span>
            </>
          )}

          <span className="text-muted" aria-hidden="true">
            &middot;
          </span>
          <span className={fee.isFree ? "font-bold text-veg" : "text-muted"}>{fee.label}</span>
        </p>

        {/* Row 3: Cuisines + real extracted neighborhood */}
        <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted">
          <span className="truncate">{restaurant.cuisine}</span>
          {locality && <span className="shrink-0 font-medium">{locality}</span>}
        </div>
      </div>
    </Link>
  );
}

function RailScrollButtons({
  targetRef,
  label,
}: {
  targetRef: React.RefObject<HTMLDivElement | null>;
  label: string;
}) {
  const scrollBy = (delta: number) => {
    targetRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };
  return (
    <div className="hidden items-center gap-1.5 sm:flex">
      <button
        type="button"
        onClick={() => scrollBy(-320)}
        aria-label={`Scroll ${label} left`}
        className="flex h-9 w-9 items-center justify-center rounded-pill border border-subtle bg-surface text-ink shadow-card transition hover:bg-hero"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => scrollBy(320)}
        aria-label={`Scroll ${label} right`}
        className="flex h-9 w-9 items-center justify-center rounded-pill border border-subtle bg-surface text-ink shadow-card transition hover:bg-hero"
      >
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function HomePage() {
  const { isChristmas } = useTheme();
  const { selectedCity, searchQuery, setSearchQuery, searchFocusTick } = useStorefront();
  const [searchParams, setSearchParams] = useSearchParams();

  const heroSearchRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchRef = useRef<HTMLInputElement | null>(null);
  const cravingRailRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLElement | null>(null);

  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [heroSearchOpen, setHeroSearchOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [heroBgFailed, setHeroBgFailed] = useState(false);

  useEffect(() => {
    setHeroBgFailed(false);
  }, [isChristmas]);

  useEffect(() => {
    if (searchFocusTick === 0) return;
    const timer = window.setTimeout(() => {
      mobileSearchRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      mobileSearchRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [searchFocusTick]);

  // Cycling placeholder pulled strictly from real loaded featured dishes
  const [placeholderIdx, setPlaceholderIdx] = useState(0);

  // Filters
  const [cravingKey, setCravingKey] = useState<string>("ALL");
  const [collectionKey, setCollectionKey] = useState<CollectionDef["key"] | null>(() => {
    const col = searchParams.get("collection");
    return COLLECTIONS.some((c) => c.key === col) ? (col as CollectionDef["key"]) : null;
  });
  const [areaFilter, setAreaFilter] = useState<string | null>(() => searchParams.get("area"));
  const [sortBy, setSortBy] = useState<"rating" | "eta" | "price">("rating");
  const [fastOnly, setFastOnly] = useState(false);
  const [pureVegOnly, setPureVegOnly] = useState(false);
  const [freeDeliveryOnly, setFreeDeliveryOnly] = useState(false);
  const [under150Only, setUnder150Only] = useState(false);
  const [openNowOnly, setOpenNowOnly] = useState(true);

  // Sync URL query params (?collection=... / ?area=...) triggered from Footer links
  useEffect(() => {
    const col = searchParams.get("collection");
    const area = searchParams.get("area");
    if (col && COLLECTIONS.some((c) => c.key === col)) {
      setCollectionKey(col as CollectionDef["key"]);
      setCravingKey("ALL");
      window.setTimeout(() => gridRef.current?.scrollIntoView({ behavior: "smooth" }), 60);
    } else if (col === null) {
      setCollectionKey(null);
    }
    if (area) {
      setAreaFilter(area);
      window.setTimeout(() => gridRef.current?.scrollIntoView({ behavior: "smooth" }), 60);
    } else {
      setAreaFilter(null);
    }
  }, [searchParams]);

  const timeConfig = useMemo(
    () => getTimeOfDayConfig(selectedCity.label),
    [selectedCity.label],
  );

  const loadRestaurants = useCallback(
    async (nextCursor?: string | null) => {
      const isMore = Boolean(nextCursor);
      if (isMore) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        if (openNowOnly) {
          const res = await restaurantApi.list({
            limit: 24,
            cursor: nextCursor,
            is_open: "OPEN",
          });
          setRestaurants((prev) => (isMore ? [...prev, ...res.items] : res.items));
          setCursor(res.next_cursor);
        } else {
          const [openRes, closedRes] = await Promise.all([
            restaurantApi.list({ limit: 24, is_open: "OPEN" }),
            restaurantApi.list({ limit: 24, is_open: "CLOSED" }),
          ]);
          const seen = new Set<string>();
          const merged: Restaurant[] = [];
          for (const item of [...openRes.items, ...closedRes.items]) {
            if (!seen.has(item.restaurant_id)) {
              seen.add(item.restaurant_id);
              merged.push(item);
            }
          }
          setRestaurants(merged);
          setCursor(null);
        }
      } catch {
        setError("We could not reach the kitchens right now. Please try again.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [openNowOnly],
  );

  useEffect(() => {
    void loadRestaurants(null);
  }, [loadRestaurants]);

  const realDishNames = useMemo(() => {
    const names: string[] = [];
    for (const r of restaurants) {
      for (const dish of r.featured_items || []) {
        if (dish.name) names.push(dish.name);
      }
    }
    return names.slice(0, 18);
  }, [restaurants]);

  useEffect(() => {
    if (realDishNames.length <= 1) return;
    const timer = window.setInterval(() => {
      setPlaceholderIdx((prev) => (prev + 1) % realDishNames.length);
    }, 3200);
    return () => window.clearInterval(timer);
  }, [realDishNames.length]);

  const searchPlaceholder =
    realDishNames.length > 0
      ? `Search "${realDishNames[placeholderIdx % realDishNames.length]}"`
      : "Search dishes or kitchens";

  const enriched = useMemo(
    () =>
      restaurants.map((restaurant) => ({
        restaurant,
        etaMins: deriveEtaMinutes(restaurant.avg_prep_mins, restaurant.location, selectedCity),
        etaRange: deriveEtaRange(restaurant.avg_prep_mins, restaurant.location, selectedCity),
      })),
    [restaurants, selectedCity],
  );

  const activeCollection = useMemo(
    () => COLLECTIONS.find((c) => c.key === collectionKey) || null,
    [collectionKey],
  );

  const collectionCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const col of COLLECTIONS) {
      counts[col.key] = restaurants.filter((r) => col.matches(r)).length;
    }
    return counts;
  }, [restaurants]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const activeCraving = CRAVING_TILES.find((t) => t.key === cravingKey);

    const list = enriched.filter(({ restaurant }) => {
      const locality = extractLocality(restaurant.location?.address) || "";
      const haystack = `${restaurant.name} ${restaurant.cuisine} ${locality}`.toLowerCase();
      if (q && !haystack.includes(q)) return false;

      if (activeCraving) {
        const cuisineLower = restaurant.cuisine.toLowerCase();
        if (!activeCraving.keywords.some((kw) => cuisineLower.includes(kw))) return false;
      }
      if (activeCollection && !activeCollection.matches(restaurant)) return false;
      if (areaFilter && locality.toLowerCase() !== areaFilter.toLowerCase()) return false;
      if (openNowOnly && restaurant.is_open !== "OPEN") return false;
      if (fastOnly && (restaurant.avg_prep_mins ?? 999) > 25) return false;
      if (pureVegOnly && restaurant.is_pure_veg !== true) return false;
      if (freeDeliveryOnly && !hasFreeDelivery(restaurant)) return false;
      if (under150Only && (restaurant.min_price ?? 9999) > 150) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === "eta") return (a.etaMins ?? 999) - (b.etaMins ?? 999);
      if (sortBy === "price") {
        return (a.restaurant.min_price ?? 9999) - (b.restaurant.min_price ?? 9999);
      }
      return (b.restaurant.rating ?? 0) - (a.restaurant.rating ?? 0);
    });
    return list;
  }, [
    enriched,
    searchQuery,
    cravingKey,
    activeCollection,
    areaFilter,
    openNowOnly,
    fastOnly,
    pureVegOnly,
    freeDeliveryOnly,
    under150Only,
    sortBy,
  ]);

  const hasActiveFilter =
    cravingKey !== "ALL" ||
    collectionKey !== null ||
    areaFilter !== null ||
    Boolean(searchQuery.trim()) ||
    fastOnly ||
    pureVegOnly ||
    freeDeliveryOnly ||
    under150Only ||
    !openNowOnly;

  const handleClearFilters = () => {
    setCravingKey("ALL");
    setCollectionKey(null);
    setAreaFilter(null);
    setSearchQuery("");
    setFastOnly(false);
    setPureVegOnly(false);
    setFreeDeliveryOnly(false);
    setUnder150Only(false);
    setSortBy("rating");
    setOpenNowOnly(true);
    if (searchParams.has("collection") || searchParams.has("area")) {
      setSearchParams({}, { replace: true });
    }
  };

  const selectCraving = (key: string) => {
    const next = cravingKey === key ? "ALL" : key;
    setCravingKey(next);
    setCollectionKey(null);
    if (next !== "ALL") {
      gridRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  };

  const selectCollection = (key: CollectionDef["key"]) => {
    const next = collectionKey === key ? null : key;
    setCollectionKey(next);
    setCravingKey("ALL");
    if (next) {
      gridRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-4 sm:py-6 sm:px-6 md:space-y-12 lg:px-8">
      {/* 0. Mobile Dedicated Search Bar + 6 Quick Craving Chips (< md only) */}
      <section aria-label="Mobile quick search and cravings" className="space-y-2.5 md:hidden">
        <div className="relative">
          <div className="mobile-search-surface flex h-11 items-center gap-2.5 rounded-2xl border border-subtle px-3.5 text-ink shadow-card focus-within:border-brand-600 focus-within:ring-2 focus-within:ring-brand-50">
            <Search className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
            <input
              ref={mobileSearchRef}
              type="search"
              value={searchQuery}
              onFocus={() => setMobileSearchOpen(searchQuery.trim().length >= 2)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setMobileSearchOpen(e.target.value.trim().length >= 2);
              }}
              placeholder={searchPlaceholder}
              aria-label="Search dishes or kitchens"
              className="w-full bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setMobileSearchOpen(false);
                  mobileSearchRef.current?.focus();
                }}
                aria-label="Clear search"
                className="rounded-pill p-1 text-muted hover:bg-hero hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          <LiveSearchDropdown
            query={searchQuery}
            open={mobileSearchOpen}
            onClose={() => setMobileSearchOpen(false)}
            knownRestaurants={restaurants}
            className="absolute left-0 right-0 top-full mt-1.5"
          />
        </div>

        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5">
          {[
            { label: "Biryani", onClick: () => selectCraving("biryani"), active: cravingKey === "biryani" },
            {
              label: "Pure Veg",
              onClick: () => {
                setPureVegOnly((v) => !v);
                gridRef.current?.scrollIntoView({ behavior: "smooth" });
              },
              active: pureVegOnly,
            },
            { label: "Dosa", onClick: () => selectCraving("dosa"), active: cravingKey === "dosa" },
            { label: "Mandi", onClick: () => selectCraving("mandi"), active: cravingKey === "mandi" },
            { label: "Desserts", onClick: () => selectCraving("desserts"), active: cravingKey === "desserts" },
            { label: "Chinese", onClick: () => selectCraving("chinese"), active: cravingKey === "chinese" },
          ].map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={chip.onClick}
              className={`shrink-0 whitespace-nowrap rounded-pill border px-3 py-1 text-xs font-semibold transition ${
                chip.active
                  ? "border-brand-600 bg-brand-600 text-white shadow-card"
                  : "border-subtle bg-surface text-ink hover:bg-hero"
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </section>

      {/* 1. Photographic Editorial Hero (sleek compact mobile + full desktop) */}
      <section className="relative rounded-2xl shadow-float md:rounded-3xl">
        <div className="brand-hero-gradient pointer-events-none absolute inset-0 overflow-hidden rounded-2xl md:rounded-3xl">
          {!heroBgFailed && (
            <img
              src={isChristmas ? "/images/ui/hero-christmas.webp" : "/images/ui/hero-feast.webp"}
              alt={isChristmas ? `${APP_NAME} festive feast spread` : `${APP_NAME} local feast spread`}
              width={1600}
              height={900}
              loading="eager"
              decoding="async"
              fetchPriority="high"
              onError={() => setHeroBgFailed(true)}
              className="h-full w-full object-cover transition-opacity duration-300"
            />
          )}
          <div
            className={`mobile-hero-scrim absolute inset-0 ${
              isChristmas
                ? "md:christmas-hero-scrim"
                : "md:bg-gradient-to-r md:from-ink/95 md:via-ink/70 md:to-ink/20"
            }`}
            aria-hidden="true"
          />
        </div>

        <div className="relative z-10 flex min-h-[172px] flex-col justify-center p-4 text-white sm:min-h-[200px] md:min-h-[340px] md:p-10 lg:p-12">
          <div className="max-w-[66%] sm:max-w-[62%] md:max-w-2xl">
            <p className="inline-flex w-fit items-center gap-1.5 rounded-pill border border-white/20 bg-ink/80 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-widest backdrop-blur-sm md:px-3 md:py-1 md:text-[11px]">
              {isChristmas ? (
                <>
                  <Snowflake className="h-3 w-3 text-gold md:h-3.5 md:w-3.5" aria-hidden="true" />
                  Season&apos;s Greetings &middot; Tirupati
                </>
              ) : (
                <>
                  <MapPin className="h-3 w-3 text-gold md:h-3.5 md:w-3.5" aria-hidden="true" />
                  Tirupati &amp; Renigunta
                </>
              )}
            </p>

            <h1 className="mt-2 text-xl font-extrabold leading-tight tracking-tight md:mt-3 md:text-4xl lg:text-[42px]">
              {timeConfig.headline}
            </h1>

            <p className="mt-1 line-clamp-2 text-[11px] font-medium leading-snug text-white/90 tabular-nums md:mt-2 md:line-clamp-none md:max-w-xl md:text-sm">
              {restaurants.length > 0
                ? `Order directly from ${restaurants.length} active neighborhood kitchens on ${APP_NAME}.`
                : `Fresh local kitchens, tracked live to your door on ${APP_NAME}.`}
            </p>

            <p className="mt-2.5 inline-flex w-fit items-center gap-1.5 rounded-pill border border-gold/40 bg-ink/80 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-gold tabular-nums md:hidden">
              {restaurants.length || 12} Live Kitchens &middot; Tirupati &amp; Renigunta
            </p>
          </div>

          {/* Desktop Search bar + dropdown (hidden on mobile where dedicated bar sits above) */}
          <div className="relative mt-5 hidden max-w-xl md:block">
            <div className="flex h-12 items-center gap-2.5 rounded-pill bg-surface px-4 text-ink shadow-float focus-within:ring-2 focus-within:ring-brand-200">
              <Search className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
              <input
                ref={heroSearchRef}
                type="search"
                value={searchQuery}
                onFocus={() => setHeroSearchOpen(searchQuery.trim().length >= 2)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setHeroSearchOpen(e.target.value.trim().length >= 2);
                }}
                placeholder={searchPlaceholder}
                aria-label="Search dishes or kitchens"
                className="w-full bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setHeroSearchOpen(false);
                    heroSearchRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="rounded-pill p-1 text-muted hover:bg-hero hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            <LiveSearchDropdown
              query={searchQuery}
              open={heroSearchOpen}
              onClose={() => setHeroSearchOpen(false)}
              knownRestaurants={restaurants}
              className="absolute left-0 right-0 top-full mt-2"
            />
          </div>

          {/* Desktop 4 Quick-Craving Chips */}
          <div className="mt-4 hidden flex-wrap items-center gap-2 md:flex">
            {[
              { label: "Biryani", onClick: () => selectCraving("biryani"), active: cravingKey === "biryani" },
              {
                label: "Pure Veg",
                onClick: () => {
                  setPureVegOnly((v) => !v);
                  gridRef.current?.scrollIntoView({ behavior: "smooth" });
                },
                active: pureVegOnly,
              },
              { label: "Dosa", onClick: () => selectCraving("dosa"), active: cravingKey === "dosa" },
              { label: "Desserts", onClick: () => selectCraving("desserts"), active: cravingKey === "desserts" },
            ].map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={chip.onClick}
                className={`rounded-pill border px-3 py-1 text-xs font-semibold backdrop-blur-sm transition ${
                  chip.active
                    ? "border-brand-500 bg-brand-600 text-white"
                    : "border-white/30 bg-ink/75 text-white hover:bg-ink/90"
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 2. Swiggy-Style Photo "What's on your mind?" Rail */}
      <section aria-label="What's on your mind?" className="space-y-3 md:space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold tracking-tight text-ink sm:text-2xl">
            What&apos;s on your mind?
          </h2>
          <RailScrollButtons targetRef={cravingRailRef} label="cuisines" />
        </div>

        <div
          ref={cravingRailRef}
          className="no-scrollbar flex gap-3.5 overflow-x-auto pb-2 md:gap-6"
        >
          <button
            type="button"
            aria-pressed={cravingKey === "ALL"}
            onClick={() => setCravingKey("ALL")}
            className="group flex shrink-0 flex-col items-center gap-1.5 text-center md:gap-2"
          >
            <div
              className={`h-[68px] w-[68px] overflow-hidden rounded-pill border-2 bg-hero shadow-card transition md:h-28 md:w-28 ${
                cravingKey === "ALL"
                  ? "border-brand-600 ring-4 ring-brand-50"
                  : "border-subtle group-hover:border-brand-200"
              }`}
            >
              <UiPhoto
                src="/images/ui/cat-all.webp"
                alt="All cuisines"
                className="h-full w-full transition-transform duration-300 group-hover:scale-105"
              />
            </div>
            <span
              className={`text-xs font-medium md:text-sm md:font-bold ${
                cravingKey === "ALL" ? "text-brand-700" : "text-ink"
              }`}
            >
              All
            </span>
          </button>

          {CRAVING_TILES.map((tile) => {
            const active = cravingKey === tile.key;
            return (
              <button
                key={tile.key}
                type="button"
                aria-pressed={active}
                onClick={() => selectCraving(tile.key)}
                className="group flex shrink-0 flex-col items-center gap-1.5 text-center md:gap-2"
              >
                <div
                  className={`h-[68px] w-[68px] overflow-hidden rounded-pill border-2 bg-hero shadow-card transition md:h-28 md:w-28 ${
                    active
                      ? "border-brand-600 ring-4 ring-brand-50"
                      : "border-subtle group-hover:border-brand-200"
                  }`}
                >
                  <UiPhoto
                    src={tile.image}
                    alt={tile.label}
                    className="h-full w-full transition-transform duration-300 group-hover:scale-105"
                  />
                </div>
                <span
                  className={`text-xs font-medium md:text-sm md:font-bold ${
                    active ? "text-brand-700" : "text-ink group-hover:text-brand-600"
                  }`}
                >
                  {tile.label}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. Zomato-Style Editorial Collections */}
      <section aria-label="Curated Collections in Tirupati" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
              <Compass className="h-5 w-5 text-brand-600" aria-hidden="true" />
              Curated Collections in Tirupati
            </h2>
            <p className="text-xs text-muted sm:text-sm">
              Explore top local cuisines curated from live kitchen menus
            </p>
          </div>
          {activeCollection && (
            <button
              type="button"
              onClick={() => setCollectionKey(null)}
              className="inline-flex items-center gap-1 rounded-pill border border-brand-200 bg-brand-50 px-3 py-1 text-xs font-bold text-brand-700 hover:bg-brand-600 hover:text-white"
            >
              {activeCollection.title}
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {COLLECTIONS.map((col) => {
            const active = collectionKey === col.key;
            const count = collectionCounts[col.key] ?? 0;
            return (
              <button
                key={col.key}
                type="button"
                aria-pressed={active}
                onClick={() => selectCollection(col.key)}
                className={`group relative aspect-[3/4] w-full overflow-hidden rounded-2xl text-left shadow-card transition-all duration-200 hover:-translate-y-1 hover:shadow-card-hover ${
                  active ? "ring-4 ring-brand-600" : ""
                }`}
              >
                <UiPhoto
                  src={col.image}
                  alt={col.title}
                  className="h-full w-full transition-transform duration-300 group-hover:scale-105"
                />
                <div
                  className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink/95 via-ink/35 to-transparent"
                  aria-hidden="true"
                />
                <div className="absolute inset-x-0 bottom-0 p-4 text-white">
                  <h3 className="font-display text-base font-extrabold leading-snug sm:text-lg">
                    {col.title}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-[11px] text-white/80">{col.subtitle}</p>
                  <p className="mt-2 text-xs font-bold tabular-nums text-brand-200">
                    {count} {count === 1 ? "Place" : "Places"} &rarr;
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. Sticky Filter Bar + 3-Column Frameless Hybrid Restaurant Grid */}
      <section ref={gridRef} id="restaurants-grid" className="scroll-mt-24 space-y-6">
        <div className="sticky top-16 z-20 -mx-4 border-b border-subtle bg-canvas/95 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:mx-0 lg:rounded-xl lg:border lg:px-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div
              className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5"
              role="toolbar"
              aria-label="Kitchen filters"
            >
              <button
                type="button"
                aria-pressed={!hasActiveFilter}
                onClick={handleClearFilters}
                className={`shrink-0 rounded-pill border px-3 py-1.5 text-xs font-semibold transition ${
                  !hasActiveFilter
                    ? "border-ink bg-ink text-white"
                    : "border-subtle bg-surface text-ink hover:bg-hero"
                }`}
              >
                All
              </button>

              {activeCollection && (
                <button
                  type="button"
                  onClick={() => setCollectionKey(null)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-pill border border-brand-600 bg-brand-600 px-3 py-1.5 text-xs font-bold text-white"
                >
                  {activeCollection.title}
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}

              {areaFilter && (
                <button
                  type="button"
                  onClick={() => setAreaFilter(null)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-pill border border-brand-600 bg-brand-600 px-3 py-1.5 text-xs font-bold text-white"
                >
                  {areaFilter}
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                aria-pressed={fastOnly}
                onClick={() => setFastOnly((v) => !v)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-pill border px-3 py-1.5 text-xs font-semibold transition ${
                  fastOnly
                    ? "border-brand-600 bg-brand-600 text-white"
                    : "border-subtle bg-surface text-ink hover:bg-hero"
                }`}
              >
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                Fast &le; 25 min
              </button>

              <button
                type="button"
                aria-pressed={pureVegOnly}
                onClick={() => setPureVegOnly((v) => !v)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-pill border px-3 py-1.5 text-xs font-semibold transition ${
                  pureVegOnly
                    ? "border-veg bg-veg text-white"
                    : "border-subtle bg-surface text-ink hover:bg-hero"
                }`}
              >
                <Leaf className="h-3.5 w-3.5" aria-hidden="true" />
                Pure Veg
              </button>

              <button
                type="button"
                aria-pressed={freeDeliveryOnly}
                onClick={() => setFreeDeliveryOnly((v) => !v)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-pill border px-3 py-1.5 text-xs font-semibold transition ${
                  freeDeliveryOnly
                    ? "border-brand-600 bg-brand-600 text-white"
                    : "border-subtle bg-surface text-ink hover:bg-hero"
                }`}
              >
                <Truck className="h-3.5 w-3.5" aria-hidden="true" />
                Free Delivery
              </button>

              <button
                type="button"
                aria-pressed={under150Only}
                onClick={() => setUnder150Only((v) => !v)}
                className={`shrink-0 rounded-pill border px-3 py-1.5 text-xs font-semibold tabular-nums transition ${
                  under150Only
                    ? "border-brand-600 bg-brand-600 text-white"
                    : "border-subtle bg-surface text-ink hover:bg-hero"
                }`}
              >
                Under &#8377;150 starts
              </button>

              <button
                type="button"
                aria-pressed={openNowOnly}
                onClick={() => setOpenNowOnly((v) => !v)}
                className={`shrink-0 rounded-pill border px-3 py-1.5 text-xs font-semibold transition ${
                  openNowOnly
                    ? "border-brand-600 bg-brand-600 text-white"
                    : "border-subtle bg-surface text-ink hover:bg-hero"
                }`}
              >
                Open Now
              </button>
            </div>

            <div className="flex items-center gap-2">
              <ArrowDownUp className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
              <label htmlFor="sort-select" className="sr-only">
                Sort kitchens
              </label>
              <select
                id="sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as "rating" | "eta" | "price")}
                className="rounded-pill border border-subtle bg-surface px-3 py-1.5 text-xs font-semibold text-ink focus:border-brand-600 focus:outline-none"
              >
                <option value="rating">Sort: Rating</option>
                <option value="eta">Sort: Fastest</option>
                <option value="price">Sort: Lowest Price</option>
              </select>
            </div>
          </div>
        </div>

        <div className="flex items-baseline justify-between">
          <h2 className="text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
            {activeCollection
              ? activeCollection.title
              : areaFilter
                ? `Kitchens in ${areaFilter}`
                : "Restaurants delivering in Tirupati & Renigunta"}
          </h2>
          <p className="text-xs text-muted" aria-live="polite">
            {loading ? "Loading..." : `${filtered.length} kitchens`}
          </p>
        </div>

        {error ? (
          <div className="rounded-xl border border-subtle bg-surface p-10 text-center shadow-card">
            <BrandArt
              slot="404"
              alt="Error loading kitchens"
              className="mx-auto h-28 w-36 rounded-xl"
              imgClassName="h-full w-full object-contain"
              width={288}
              height={224}
            />
            <p className="mt-3 text-sm font-semibold text-ink">{error}</p>
            <button
              type="button"
              onClick={() => void loadRestaurants(null)}
              className="mt-4 rounded-pill bg-brand-600 px-5 py-2 text-xs font-bold text-white transition hover:bg-brand-700"
            >
              Try again
            </button>
          </div>
        ) : loading ? (
          <div className="grid grid-cols-1 gap-x-7 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="space-y-3">
                <div className="skeleton-shimmer aspect-[16/10] w-full rounded-2xl" />
                <div className="skeleton-shimmer h-5 w-3/4 rounded-sm" />
                <div className="skeleton-shimmer h-3.5 w-1/2 rounded-sm" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-xl border border-subtle bg-surface p-10 text-center shadow-card">
            <BrandArt
              slot="kitchen"
              alt="No kitchens found"
              className="mx-auto h-24 w-24 rounded-pill"
              width={192}
              height={192}
            />
            <p className="mt-4 text-base font-bold text-ink">
              {hasActiveFilter ? "No matching kitchens found" : "No kitchens open yet"}
            </p>
            <p className="mt-1 text-xs text-muted">
              {hasActiveFilter
                ? "Try resetting filters or searching directly for a dish."
                : "Local restaurants can onboard in minutes and start accepting orders."}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="rounded-pill border border-subtle bg-canvas px-5 py-2 text-xs font-bold text-ink hover:bg-hero"
                >
                  Show all kitchens
                </button>
              )}
              <Link
                to="/register"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-pill bg-brand-600 px-5 py-2 text-xs font-bold text-white shadow-card hover:bg-brand-700"
              >
                <Store className="h-3.5 w-3.5" aria-hidden="true" />
                Own a restaurant? Join
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-x-7 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map(({ restaurant, etaRange }, idx) => (
              <KitchenCard
                key={restaurant.restaurant_id}
                restaurant={restaurant}
                etaRange={etaRange}
                selectedCity={selectedCity}
                priority={idx === 0}
              />
            ))}
          </div>
        )}

        {cursor && openNowOnly && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadRestaurants(cursor)}
              className="rounded-pill border border-subtle bg-surface px-6 py-2.5 text-sm font-semibold text-ink shadow-card transition hover:bg-hero disabled:opacity-60"
            >
              {loadingMore ? "Loading..." : "Load more kitchens"}
            </button>
          </div>
        )}
      </section>

      {/* 5. Partner & Rider Marketplace Strip */}
      <MarketplaceStrip />
    </div>
  );
}
