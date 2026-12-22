import {
  Bike,
  CheckCircle2,
  ChefHat,
  Compass,
  Fish,
  Flame,
  Package,
  Pizza,
  ShoppingBag,
  Soup,
  Utensils,
  UtensilsCrossed,
} from "lucide-react";

export type BrandArtSlot =
  | "hero"
  | "cuisine"
  | "empty-cart"
  | "empty-orders"
  | "order-placed"
  | "rider"
  | "kitchen"
  | "auth-side"
  | "holiday-banner"
  | "404";

export function slugifyCuisine(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function brandImagePath(slot: BrandArtSlot, slug?: string): string {
  if (slot === "holiday-banner") return "/images/ui/hero-christmas.webp";
  if (slot === "hero") return "/images/ui/hero-feast.webp";
  if (slot === "auth-side") return "/images/ui/auth-feast.webp";
  if (slot === "cuisine") {
    const safeSlug = slugifyCuisine(slug || "all") || "all";
    return `/images/ui/cat-${safeSlug}.webp`;
  }
  return `/images/brand/${slot}.webp`;
}

function CuisineIconSvg({ slug }: { slug?: string }) {
  const s = (slug || "").toLowerCase();
  if (s.includes("biryani") || s.includes("mandi") || s.includes("kebab") || s.includes("tandoori")) {
    return <Flame className="h-7 w-7" aria-hidden="true" />;
  }
  if (s.includes("seafood") || s.includes("fish")) {
    return <Fish className="h-7 w-7" aria-hidden="true" />;
  }
  if (s.includes("pizza") || s.includes("italian")) {
    return <Pizza className="h-7 w-7" aria-hidden="true" />;
  }
  if (s.includes("south") || s.includes("soup") || s.includes("indian") || s.includes("tiffin")) {
    return <Soup className="h-7 w-7" aria-hidden="true" />;
  }
  if (s.includes("chinese") || s.includes("asian") || s.includes("noodle")) {
    return <Utensils className="h-7 w-7" aria-hidden="true" />;
  }
  return <UtensilsCrossed className="h-7 w-7" aria-hidden="true" />;
}

interface BrandArtProps {
  slot: BrandArtSlot;
  slug?: string;
  alt: string;
  className?: string;
  imgClassName?: string;
  width?: number;
  height?: number;
  fetchPriority?: "high" | "low" | "auto";
}

/**
 * Clean minimal icon/gradient badges for empty states and secondary UI surfaces.
 * Photographic slots (hero, auth-side, holiday-banner) use `/images/ui/*.webp` directly.
 */
export function BrandArt({ slot, slug, alt, className = "" }: BrandArtProps) {
  switch (slot) {
    case "hero":
    case "holiday-banner":
    case "auth-side":
      return <div className={`brand-hero-gradient ${className}`} aria-label={alt} />;
    case "cuisine":
      return (
        <div
          className={`flex items-center justify-center rounded-pill bg-brand-50 text-brand-600 ${className}`}
          aria-label={alt}
        >
          <CuisineIconSvg slug={slug} />
        </div>
      );
    case "empty-cart":
      return (
        <div
          className={`flex items-center justify-center rounded-pill border border-brand-200 bg-brand-50 text-brand-600 ${className}`}
          aria-label={alt}
        >
          <ShoppingBag className="h-10 w-10" aria-hidden="true" />
        </div>
      );
    case "empty-orders":
      return (
        <div
          className={`flex items-center justify-center rounded-pill border border-brand-200 bg-brand-50 text-brand-600 ${className}`}
          aria-label={alt}
        >
          <Package className="h-10 w-10" aria-hidden="true" />
        </div>
      );
    case "order-placed":
      return (
        <div
          className={`flex items-center justify-center rounded-pill bg-brand-50 text-veg ring-8 ring-brand-50/60 ${className}`}
          aria-label={alt}
        >
          <CheckCircle2 className="h-1/2 w-1/2" aria-hidden="true" />
        </div>
      );
    case "rider":
      return (
        <div
          className={`flex items-center justify-center rounded-pill border border-brand-200 bg-brand-50 text-brand-600 ${className}`}
          aria-label={alt}
        >
          <Bike className="h-1/2 w-1/2" aria-hidden="true" />
        </div>
      );
    case "kitchen":
      return (
        <div
          className={`flex items-center justify-center rounded-pill border border-brand-200 bg-brand-50 text-brand-600 ${className}`}
          aria-label={alt}
        >
          <ChefHat className="h-1/2 w-1/2" aria-hidden="true" />
        </div>
      );
    case "404":
      return (
        <div
          className={`flex items-center justify-center rounded-pill border border-brand-200 bg-brand-50 text-brand-600 ${className}`}
          aria-label={alt}
        >
          <Compass className="h-12 w-12" aria-hidden="true" />
        </div>
      );
  }
}
