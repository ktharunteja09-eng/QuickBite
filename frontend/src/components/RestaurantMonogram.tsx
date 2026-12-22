import { Fish, Flame, IceCream, Pizza, Soup, Utensils, UtensilsCrossed } from "lucide-react";
import type { FeaturedItem } from "../types";

interface RestaurantMonogramProps {
  name: string;
  cuisine?: string;
  featuredItems?: FeaturedItem[];
  className?: string;
}

function hashName(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function initialsFromName(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (words.length === 0) return "R";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

function CuisineGlyph({ cuisine }: { cuisine: string }) {
  const c = cuisine.toLowerCase();
  if (c.includes("ice cream") || c.includes("dessert")) {
    return <IceCream className="h-5 w-5" aria-hidden="true" />;
  }
  if (c.includes("biryani") || c.includes("mandi") || c.includes("kebab") || c.includes("arabian")) {
    return <Flame className="h-5 w-5" aria-hidden="true" />;
  }
  if (c.includes("seafood") || c.includes("fish")) {
    return <Fish className="h-5 w-5" aria-hidden="true" />;
  }
  if (c.includes("pizza") || c.includes("italian")) {
    return <Pizza className="h-5 w-5" aria-hidden="true" />;
  }
  if (c.includes("south") || c.includes("indian") || c.includes("tiffin")) {
    return <Soup className="h-5 w-5" aria-hidden="true" />;
  }
  if (c.includes("chinese") || c.includes("asian") || c.includes("noodle")) {
    return <Utensils className="h-5 w-5" aria-hidden="true" />;
  }
  return <UtensilsCrossed className="h-5 w-5" aria-hidden="true" />;
}

export function RestaurantMonogram({
  name,
  cuisine = "",
  featuredItems,
  className = "",
}: RestaurantMonogramProps) {
  const idx = hashName(name) % 5;
  const initials = initialsFromName(name);
  const highlights = (featuredItems || []).slice(0, 2);

  return (
    <div
      className={`monogram-grad-${idx} relative flex flex-col justify-between overflow-hidden p-3.5 text-white ${className}`}
      role="img"
      aria-label={name}
    >
      {/* Subtle geometric background rings */}
      <span
        className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-pill border border-white/15 bg-white/5"
        aria-hidden="true"
      />
      <span
        className="pointer-events-none absolute -bottom-12 -left-10 h-32 w-32 rounded-pill bg-white/10"
        aria-hidden="true"
      />

      {/* Top row: subtle cuisine glyph */}
      <div className="relative z-10 flex items-center justify-end">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-white/15 backdrop-blur-sm">
          <CuisineGlyph cuisine={cuisine} />
        </span>
      </div>

      {/* Large monogram watermark */}
      <span
        className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-[58%] text-center font-display text-6xl font-extrabold tracking-tight text-white/15 select-none sm:text-7xl"
        aria-hidden="true"
      >
        {initials}
      </span>

      {/* Subtle real signature dish pills above scrim area */}
      {highlights.length > 0 && (
        <div className="relative z-10 mb-7 flex flex-wrap gap-1">
          {highlights.map((dish) => (
            <span
              key={dish.item_id}
              className="max-w-[140px] truncate rounded-pill bg-white/15 px-2 py-0.5 text-[10px] font-medium text-white/95 backdrop-blur-sm"
            >
              {dish.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
